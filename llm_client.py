import os
import time
from openai import OpenAI
from httpx import Timeout
from dotenv import load_dotenv

load_dotenv()

PROVIDERS = {
    "openrouter": {
        "base_url": "https://openrouter.ai/api/v1",
        "api_key_env": "OPENROUTER_API_KEY",
        "model_env": "OPENROUTER_MODEL",
        "default_model": "openrouter/free",
    },
    "groq": {
        "base_url": "https://api.groq.com/openai/v1",
        "api_key_env": "GROQ_API_KEY",
        "model_env": "GROQ_MODEL",
        "default_model": "openai/gpt-oss-20b",
    },
    "cohere": {
        "base_url": "https://api.cohere.ai/compatibility/v1",
        "api_key_env": "COHERE_API_KEY",
        "model_env": "COHERE_MODEL",
        "default_model": "command-a-03-2025",
    },
}

FALLBACK_CHAIN = [
    "openrouter",
    "groq",
    "cohere",
]

# Total wall-clock seconds allowed per provider before switching to the next.
PROVIDER_TOTAL_TIMEOUT = 8.0
PROVIDER_READ_TIMEOUT = 4.0

# Cache clients so we don't build a new HTTP client (and re-open TLS)
# for every request / every fallback hop.
_stream_clients = {}


def get_model(provider_name: str) -> str:
    config = PROVIDERS[provider_name]
    model_env = config.get("model_env")
    if model_env:
        override = os.getenv(model_env, "").strip()
        if override:
            return override
    return config["default_model"]


def _build_client(provider_name: str, read_timeout: float):
    config = PROVIDERS.get(provider_name)
    if not config:
        return None
    api_key = os.getenv(config["api_key_env"], "").strip()
    if not api_key:
        return None
    return OpenAI(
        base_url=config["base_url"],
        api_key=api_key,
        timeout=Timeout(connect=2.0, read=read_timeout, write=2.0, pool=2.0),
    )


def _get_stream_client(name: str):
    if name not in _stream_clients:
        # Tight read timeout -> if a provider stalls for 4s before/between chunks,
        # we give up and immediately try the next provider.
        _stream_clients[name] = _build_client(name, read_timeout=PROVIDER_READ_TIMEOUT)
    return _stream_clients[name]


def warm_up_clients():
    """Instantiate all provider clients at startup (no network I/O)."""
    for p in FALLBACK_CHAIN:
        _get_stream_client(p)
    print("✅ LLM clients pre-initialised")


def _stream_provider_response(provider_name: str, messages: list, max_tokens: int) -> str:
    client = _get_stream_client(provider_name)
    if client is None:
        raise RuntimeError(f"Missing API key for {provider_name}")

    model = get_model(provider_name)
    print(f"🤖 Trying LLM: {provider_name} ({model})...")
    start = time.monotonic()

    response = client.chat.completions.create(
        model=model,
        messages=messages,
        temperature=0.1,
        max_tokens=max_tokens,
        stream=True,
    )

    chunks = []
    for chunk in response:
        if time.monotonic() - start > PROVIDER_TOTAL_TIMEOUT:
            raise TimeoutError(f"{provider_name} exceeded {PROVIDER_TOTAL_TIMEOUT}s total timeout")
        if chunk.choices and chunk.choices[0].delta and chunk.choices[0].delta.content is not None:
            chunks.append(chunk.choices[0].delta.content)

    content = "".join(chunks).strip()
    if not content:
        raise ValueError(f"{provider_name} returned an empty response")

    print(f"✅ Success with {provider_name} ({time.monotonic() - start:.2f}s)")
    return content


def call_llm(messages: list, max_tokens: int = 600) -> str:
    last_error = None
    for provider_name in FALLBACK_CHAIN:
        if _get_stream_client(provider_name) is None:
            continue
        try:
            return _stream_provider_response(provider_name, messages, max_tokens)
        except Exception as e:
            print(f"❌ {provider_name} failed: {e}")
            last_error = str(e)
            continue
    raise Exception(f"All AI models failed. Last error: {last_error}")


def stream_llm(messages: list, max_tokens: int = 600):
    # Buffer each provider attempt before yielding so a mid-stream failure or
    # slow provider switches cleanly without leaking partial text to the visitor.
    yield call_llm(messages, max_tokens=max_tokens)
