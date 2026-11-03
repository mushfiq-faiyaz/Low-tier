from fastapi import FastAPI, HTTPException, Header, Request
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel
from fastapi.middleware.cors import CORSMiddleware
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.util import get_remote_address
from slowapi.errors import RateLimitExceeded
from contextlib import asynccontextmanager
from rag_engine import ask_bot, stream_bot, warm_up as warm_up_rag
from llm_client import warm_up_clients
import os
import json
from dotenv import load_dotenv

from client_config import (
    CLIENT_NAME, QUICK_ACTIONS, WELCOME_MESSAGE, INSTANT_ANSWERS,
    BOOKING_URL, CLINIC_PHONE,
)

load_dotenv()
AUTH_TOKEN = os.getenv("AUTH_TOKEN", "my_secret_token_123")

limiter = Limiter(key_func=get_remote_address)


@asynccontextmanager
async def lifespan(app):
    warm_up_rag()
    warm_up_clients()
    yield


app = FastAPI(lifespan=lifespan)
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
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


class ChatRequest(BaseModel):
    message: str


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/chat")
@limiter.limit("10/minute")
def chat(request: Request, req: ChatRequest, x_auth_token: str = Header(None)):
    if x_auth_token != AUTH_TOKEN:
        raise HTTPException(status_code=401, detail="Unauthorized")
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
    if x_auth_token != AUTH_TOKEN:
        raise HTTPException(status_code=401, detail="Unauthorized")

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