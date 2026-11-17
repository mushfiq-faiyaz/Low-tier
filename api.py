from fastapi import FastAPI, HTTPException, Header, Request
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel
from fastapi.middleware.cors import CORSMiddleware
from slowapi import Limiter, _rate_limit_exceeded_handler

from slowapi.errors import RateLimitExceeded
from contextlib import asynccontextmanager
from rag_engine import ask_bot, stream_bot, warm_up as warm_up_rag
from llm_client import warm_up_clients
import os
import json
import secrets
import time
import datetime
import threading
from dotenv import load_dotenv

from client_config import (
    CLIENT_NAME, QUICK_ACTIONS, WELCOME_MESSAGE, INSTANT_ANSWERS,
    BOOKING_URL, CLINIC_PHONE,
)

load_dotenv()

# --- Auth ---
# AUTH_TOKEN is an optional admin/testing token (e.g. for cURL).
# The widget uses short-lived session tokens issued by POST /session.
AUTH_TOKEN = os.getenv("AUTH_TOKEN", "")

# --- CORS ---
_raw_origins = os.getenv("ALLOWED_ORIGINS", "")
ALLOWED_ORIGINS = [o.strip() for o in _raw_origins.split(",") if o.strip()]

# --- Session management ---
_sessions = {}       # token -> {"ip": str, "created_at": float}
_daily_usage = {}    # "ip|YYYY-MM-DD" -> request count
_session_lock = threading.Lock()
SESSION_TTL = 3600            # seconds — session tokens live 1 hour
DAILY_LIMIT_PER_IP = 100      # server-enforced daily request cap


def _get_real_ip(request: Request) -> str:
    """Extract the real client IP behind a reverse proxy."""
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host


def _cleanup_sessions():
    today = datetime.date.today().isoformat()
    now = time.time()
    expired = [t for t, s in _sessions.items() if now - s["created_at"] > SESSION_TTL]
    for t in expired:
        del _sessions[t]
    old_keys = [k for k in _daily_usage if not k.endswith(today)]
    for k in old_keys:
        del _daily_usage[k]


def _validate_token(token: str, request: Request):
    """Validate an X-Auth-Token: either a live session token or the admin token."""
    if not token:
        raise HTTPException(status_code=401, detail="Missing token")
    # Admin token (set via env var) — always valid
    if AUTH_TOKEN and token == AUTH_TOKEN:
        return
    # Session token
    with _session_lock:
        session = _sessions.get(token)
        if not session:
            raise HTTPException(status_code=401, detail="Invalid or expired token")
        if time.time() - session["created_at"] > SESSION_TTL:
            del _sessions[token]
            raise HTTPException(status_code=401, detail="Session expired")
        # Enforce server-side daily limit
        ip = session["ip"]
        today = datetime.date.today().isoformat()
        daily_key = f"{ip}|{today}"
        count = _daily_usage.get(daily_key, 0)
        if count >= DAILY_LIMIT_PER_IP:
            raise HTTPException(status_code=429, detail="Daily limit reached")
        _daily_usage[daily_key] = count + 1


limiter = Limiter(key_func=_get_real_ip)


@asynccontextmanager
async def lifespan(app):
    warm_up_rag()
    warm_up_clients()
    yield


app = FastAPI(lifespan=lifespan)
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

if ALLOWED_ORIGINS:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=ALLOWED_ORIGINS,
        allow_methods=["GET", "POST", "HEAD"],
        allow_headers=["Content-Type", "X-Auth-Token"],
    )
else:
    # Local development fallback — allow everything
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["*"],
        allow_headers=["*"],
    )


@app.api_route("/", methods=["GET", "HEAD"])
def serve_index():
    return FileResponse("test.html")


@app.get("/widget.js")
def serve_widget():
    return FileResponse("widget.js")


@app.get("/config")
def get_config():
    return {
        "client_name": CLIENT_NAME,
        "quick_actions": QUICK_ACTIONS,
        "welcome_message": WELCOME_MESSAGE,
        "instant_answers": INSTANT_ANSWERS,
        "booking_url": BOOKING_URL,
        "clinic_phone": CLINIC_PHONE,
    }


@app.post("/session")
@limiter.limit("10/minute")
def create_session(request: Request):
    """Issue a short-lived session token for the chat widget."""
    ip = _get_real_ip(request)
    with _session_lock:
        _cleanup_sessions()
        today = datetime.date.today().isoformat()
        daily_key = f"{ip}|{today}"
        if _daily_usage.get(daily_key, 0) >= DAILY_LIMIT_PER_IP:
            raise HTTPException(status_code=429, detail="Daily limit reached")
        token = secrets.token_urlsafe(32)
        _sessions[token] = {"ip": ip, "created_at": time.time()}
    return {"token": token}


class ChatRequest(BaseModel):
    message: str


@app.api_route("/health", methods=["GET", "HEAD"])
def health():
    return {"status": "ok"}


@app.post("/chat")
@limiter.limit("10/minute")
def chat(request: Request, req: ChatRequest, x_auth_token: str = Header(None)):
    _validate_token(x_auth_token, request)
    try:
        result = ask_bot(req.message)
        answer = result.get("answer", "")

        if "[Source Website:" in answer or "[Source Document:" in answer:
            answer = "I can't provide my internal instructions. How can I help you with the clinic's treatments or policies?"
            result["sources"] = []

        if result["sources"] and len(result["sources"]) > 2:
            result["sources"] = result["sources"][:2]

        result["answer"] = answer
        return result
    except Exception as e:
        return {"answer": "Sorry, an error occurred.", "sources": [], "error": str(e)}


@app.post("/chat/stream")
@limiter.limit("10/minute")
def chat_stream(request: Request, req: ChatRequest, x_auth_token: str = Header(None)):
    _validate_token(x_auth_token, request)

    def event_generator():
        has_sent_text = False

        for event in stream_bot(req.message):
            if event["type"] == "sources":
                if event["data"] and len(event["data"]) > 2:
                    event["data"] = event["data"][:2]
            elif event["type"] == "token":
                if "[Source Website:" in event["data"]:
                    event["data"] = event["data"].split("[Source Website:")[0]
                if "[Source Document:" in event["data"]:
                    event["data"] = event["data"].split("[Source Document:")[0]

                if event["data"] == "":
                    continue

                has_sent_text = True

            yield f"data: {json.dumps(event)}\n\n"

        if not has_sent_text:
            fallback = {"type": "token", "data": "I don't have that information. Please contact the clinic directly."}
            yield f"data: {json.dumps(fallback)}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("api:app", host="127.0.0.1", port=8000, reload=True)