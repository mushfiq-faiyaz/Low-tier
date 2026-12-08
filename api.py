from fastapi import FastAPI, HTTPException, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, StreamingResponse, HTMLResponse, JSONResponse
from pydantic import BaseModel
from fastapi.middleware.cors import CORSMiddleware
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from contextlib import asynccontextmanager
from urllib.parse import urlparse
from rag_engine import (
    ask_bot, stream_bot, warm_up as warm_up_rag,
    is_ready as is_rag_ready, wait_until_ready as wait_rag_ready,
)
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
    BOOKING_URL, CLINIC_PHONE, CLINIC_EMAIL, CLINIC_ADDRESS, PRIVACY_POLICY_URL,
    PRIMARY_COLOR, BORDER_COLOR, BOT_BG,
    MAX_DAILY_LIMIT, DAILY_LIMIT_PER_IP, SESSION_TTL, LIMIT_MESSAGE,
    EMERGENCY_NOTICE, FOOTER_NOTICE, FRIENDLY_ERROR_MSG,
)

load_dotenv()

# --- Auth ---
# AUTH_TOKEN is an optional admin/testing token (e.g. for cURL).
# The widget uses short-lived session tokens issued by POST /session.
AUTH_TOKEN = os.getenv("AUTH_TOKEN", "")

# --- CORS & Origin Allowlist ---
def _normalize_origin(origin: str) -> str:
    return origin.strip().rstrip("/").lower()


_raw_origins = os.getenv("ALLOWED_ORIGINS", "")
ALLOWED_ORIGINS = [_normalize_origin(o) for o in _raw_origins.split(",") if o.strip()]

# Never fall back to wildcard "*". If ALLOWED_ORIGINS is empty, only local dev origins are allowed.
_DEV_ORIGINS = ["http://127.0.0.1:8000", "http://localhost:8000"]
EFFECTIVE_ORIGINS = ALLOWED_ORIGINS if ALLOWED_ORIGINS else _DEV_ORIGINS


def _verify_origin(request: Request, token: str = ""):
    """Ensure browser requests come from an approved website or same-origin demo."""
    if AUTH_TOKEN and token == AUTH_TOKEN:
        return

    raw_origin = request.headers.get("origin")
    if not raw_origin:
        referer = request.headers.get("referer")
        if referer:
            parsed = urlparse(referer)
            if parsed.scheme and parsed.netloc:
                raw_origin = f"{parsed.scheme}://{parsed.netloc}"

    if not raw_origin:
        return

    origin = _normalize_origin(raw_origin)
    host = request.headers.get("host", "").strip().lower()
    same_origin = host and origin in (f"https://{host}", f"http://{host}")

    if not same_origin and origin not in EFFECTIVE_ORIGINS:
        raise HTTPException(status_code=403, detail="This website is not authorised to use this chat.")

# --- Session management ---
_sessions = {}       # token -> {"ip": str, "created_at": float}
_daily_usage = {}    # "ip|YYYY-MM-DD" -> request count
_session_lock = threading.Lock()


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

_startup_ready = threading.Event()


def is_app_ready() -> bool:
    return _startup_ready.is_set() and is_rag_ready()


def wait_until_ready(timeout: float = 60.0) -> bool:
    ready1 = _startup_ready.wait(timeout=timeout)
    ready2 = wait_rag_ready(timeout=timeout)
    return ready1 and ready2


def _background_startup():
    try:
        print("🚀 Starting background warm-up...")
        warm_up_rag()
        warm_up_clients()
        print("✅ Background warm-up finished: All systems ready!")
    except Exception as e:
        print(f"⚠️ Background startup error: {e}")
    finally:
        _startup_ready.set()


@asynccontextmanager
async def lifespan(app):
    # Launch warm-up immediately in background thread — port opens instantly!
    threading.Thread(target=_background_startup, daemon=True, name="BackgroundWarmup").start()
    yield


app = FastAPI(lifespan=lifespan)
app.state.limiter = limiter


@app.exception_handler(RateLimitExceeded)
async def rate_limit_handler(request: Request, exc: RateLimitExceeded):
    return JSONResponse(
        status_code=429,
        content={"detail": "You're sending messages a bit too fast. Please wait a moment and try again."},
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    return JSONResponse(
        status_code=400,
        content={"detail": "Please enter a valid message and try again."},
    )


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    print(f"⚠️ Unhandled server error: {exc}")
    return JSONResponse(
        status_code=500,
        content={"detail": FRIENDLY_ERROR_MSG},
    )


app.add_middleware(
    CORSMiddleware,
    allow_origins=EFFECTIVE_ORIGINS,
    allow_methods=["GET", "POST", "HEAD"],
    allow_headers=["Content-Type", "X-Auth-Token"],
)


@app.api_route("/", methods=["GET", "HEAD"])
def serve_index():
    return FileResponse("test.html")


@app.get("/widget.js")
def serve_widget():
    return FileResponse("widget.js")


@app.get("/config")
def get_config(request: Request):
    _verify_origin(request)
    return {
        "client_name": CLIENT_NAME,
        "quick_actions": QUICK_ACTIONS,
        "welcome_message": WELCOME_MESSAGE,
        "instant_answers": INSTANT_ANSWERS,
        "booking_url": BOOKING_URL,
        "clinic_phone": CLINIC_PHONE,
        "clinic_email": CLINIC_EMAIL,
        "clinic_address": CLINIC_ADDRESS,
        "privacy_policy_url": PRIVACY_POLICY_URL,
        "primary_color": PRIMARY_COLOR,
        "border_color": BORDER_COLOR,
        "bot_bg": BOT_BG,
        "max_daily_limit": MAX_DAILY_LIMIT,
        "limit_message": LIMIT_MESSAGE,
        "emergency_notice": EMERGENCY_NOTICE,
        "footer_notice": FOOTER_NOTICE,
    }


@app.post("/session")
@limiter.limit("10/minute")
def create_session(request: Request):
    """Issue a short-lived session token for the chat widget."""
    _verify_origin(request)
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
def health(request: Request):
    ready = is_app_ready()
    accept = request.headers.get("accept", "")
    if "text/html" in accept:
        status_text = "Ready" if ready else "Getting ready..."
        badge_bg = "#ecfdf5" if ready else "#fffbeb"
        badge_color = "#059669" if ready else "#d97706"
        html = f"""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Health Check - {CLIENT_NAME}</title>
    <style>
        body {{
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            background: #f9fafb;
            display: flex;
            align-items: center;
            justify-content: center;
            min-height: 100vh;
            margin: 0;
            color: #1f2937;
        }}
        .card {{
            background: #ffffff;
            border: 1px solid #e5e7eb;
            border-radius: 12px;
            padding: 32px;
            box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);
            text-align: center;
            max-width: 380px;
            width: 90%;
        }}
        .badge {{
            display: inline-block;
            padding: 4px 12px;
            border-radius: 20px;
            font-size: 13px;
            font-weight: 600;
            background: {badge_bg};
            color: {badge_color};
            margin-bottom: 12px;
        }}
        h1 {{ font-size: 20px; margin: 0 0 8px 0; color: #111827; }}
        p {{ font-size: 14px; color: #6b7280; margin: 0; line-height: 1.5; }}
    </style>
</head>
<body>
    <div class="card">
        <div class="badge">{status_text}</div>
        <h1>Server Operational</h1>
        <p>Port is open and responding.<br>AI Engine: <strong>{status_text}</strong></p>
    </div>
</body>
</html>"""
        return HTMLResponse(content=html, status_code=200)
    return {"status": "ok", "ready": ready}


@app.post("/chat")
@limiter.limit("10/minute")
def chat(request: Request, req: ChatRequest, x_auth_token: str = Header(None)):
    _verify_origin(request, x_auth_token or "")
    _validate_token(x_auth_token, request)
    if not is_app_ready():
        wait_until_ready(timeout=60.0)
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
        print(f"⚠️ Chat error: {e}")
        return {"answer": FRIENDLY_ERROR_MSG, "sources": []}


@app.post("/chat/stream")
@limiter.limit("10/minute")
def chat_stream(request: Request, req: ChatRequest, x_auth_token: str = Header(None)):
    _verify_origin(request, x_auth_token or "")
    _validate_token(x_auth_token, request)

    def event_generator():
        has_sent_text = False
        try:
            # If still getting ready in background, wait for initialization before streaming
            if not is_app_ready():
                ready_in_time = wait_until_ready(timeout=60.0)
                if not ready_in_time:
                    fallback = {"type": "token", "data": "The assistant is taking a little longer to get ready. Please try asking again in a moment."}
                    yield f"data: {json.dumps(fallback)}\n\n"
                    return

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
                fallback = {"type": "token", "data": f"I don't have that information. Please contact the clinic directly at {CLINIC_PHONE} or email {CLINIC_EMAIL}."}
                yield f"data: {json.dumps(fallback)}\n\n"
        except Exception as e:
            print(f"⚠️ Stream error: {e}")
            if not has_sent_text:
                fallback = {"type": "token", "data": FRIENDLY_ERROR_MSG}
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