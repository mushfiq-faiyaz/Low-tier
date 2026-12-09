import os
import datetime
import re
import difflib
import time
import threading
from dotenv import load_dotenv
from client_config import (
    SYSTEM_PROMPT, CLINIC_PHONE, CLINIC_EMAIL, INSTANT_ANSWERS, CLIENT_NAME,
    GREETING_REPLY, EMERGENCY_MESSAGE, FALLBACK_MSG, CURRENCY_SYMBOL,
)
from llm_client import call_llm, stream_llm
from security import is_blocked, SAFE_REPLY

load_dotenv()

DB_DIR = "chroma_db"
COLLECTION_NAME = "client_knowledge"
AI_UNAVAILABLE_MSG = f"Sorry, I'm having trouble connecting right now. Please contact the clinic directly at {CLINIC_PHONE} or email {CLINIC_EMAIL}."

# --- IN-MEMORY CACHE (wipes on deploy, saves API cost during runtime) ---
_response_cache = {}

# --- VECTOR SEARCH SETUP (Lazy loaded in background) ---
_vocab = set()
_collection = None
_client = None
_ready_event = threading.Event()
_warmup_lock = threading.Lock()
_warmup_started = False


def is_ready() -> bool:
    return _ready_event.is_set()


def wait_until_ready(timeout: float = 60.0) -> bool:
    return _ready_event.wait(timeout=timeout)


def warm_up():
    """Load ChromaDB client, collection, build vocab, and warm up ONNX embedder in background."""
    global _client, _collection, _vocab, _warmup_started
    with _warmup_lock:
        if _ready_event.is_set():
            return
        if _warmup_started:
            return
        _warmup_started = True

    try:
        t0 = time.time()
        print("⏳ Initializing ChromaDB and embedding model in background...")
        import chromadb
        _client = chromadb.PersistentClient(path=DB_DIR)
        try:
            _collection = _client.get_collection(name=COLLECTION_NAME)
            _all_docs = _collection.get()["documents"]
        except Exception:
            _collection = None
            _all_docs = []

        # If DB is missing, empty, or out-of-sync with current client, auto-rebuild
        all_text = " ".join(_all_docs).lower() if _all_docs else ""
        if not _all_docs or (CLIENT_NAME and CLIENT_NAME.lower() not in all_text):
            print("⚠️ ChromaDB is missing or out-of-sync with current client. Auto-rebuilding knowledge base...")
            from ingest import build_knowledge_base
            build_knowledge_base()
            _collection = _client.get_collection(name=COLLECTION_NAME)
            _all_docs = _collection.get()["documents"]

        # Build clean vocabulary from the corpus (for typo correction only).
        new_vocab = set()
        for doc in _all_docs:
            for word in re.findall(r'[a-zA-Z]{3,}', doc.lower()):
                new_vocab.add(word)
        _vocab = new_vocab

        # Warm up Chroma ONNX embedder + HNSW index once
        _collection.query(query_texts=["warmup"], n_results=1)
        print(f"✅ RAG warm-up complete in {time.time() - t0:.2f}s (embedder + index loaded)")
    except Exception as e:
        print(f"⚠️ RAG warm-up failed: {e}")
    finally:
        _ready_event.set()


def fix_typos(text):
    if not _vocab:
        return text
    words = re.findall(r'\b\w+\b|[^\w\s]', text)
    fixed_words = []
    for w in words:
        clean_w = re.sub(r'[^\w]', '', w.lower())
        if len(clean_w) >= 4 and clean_w not in _vocab:
            # Cutoff 0.80 allows catching typos in staff names (e.g. whitfeld -> whitfield, priyaa -> priya)
            matches = difflib.get_close_matches(clean_w, _vocab, n=1, cutoff=0.80)
            if matches:
                fixed_words.append(matches[0] + (w[-1] if not w[-1].isalnum() else ""))
            else:
                fixed_words.append(w)
        else:
            fixed_words.append(w)
    return " ".join(fixed_words)


def normalize_hyphens(text):
    text = text.lower().replace("xray", "x-ray").replace("x ray", "x-ray")
    return text


def clean_llm_output(text):
    if not text:
        return text
    text = re.sub(r'<[^>]+>', '', text)
    currency_esc = re.escape(CURRENCY_SYMBOL)
    text = re.sub(rf'{currency_esc}[ \t]+(\d)', rf'{CURRENCY_SYMBOL}\1', text)
    text = re.sub(r'\b(\d{1,3})[ \t]+(\d{3})\b(?!%)', r'\1\2', text)
    text = re.sub(
        rf'({currency_esc}\s*\d[\d,.]*(?:\s*[-–]\s*{currency_esc}?\s*\d[\d,.]*)?)[.,;: \t]+((?:0%\s*)?interest-free\b|finance\s+is\s+available\b|monthly\s+finance\b)',
        r'\1\n\2',
        text,
        flags=re.IGNORECASE,
    )

    lines = text.split('\n')
    unique_lines = set()
    clean_lines = []
    for line in lines:
        stripped = line.strip()
        if stripped:
            if stripped in unique_lines:
                continue
            unique_lines.add(stripped)
        clean_lines.append(line)
    return "\n".join(clean_lines)


def get_context(search_query: str):
    """Pure vector retrieval via ChromaDB. No BM25, no RRF."""
    if _collection is None:
        return None, []
        
    try:
        search_query = normalize_hyphens(search_query)

        # Retrieve top 8 candidate chunks
        results = _collection.query(query_texts=[search_query], n_results=8)
        docs = results["documents"][0]
        metas = results["metadatas"][0]

        # If price intent, float chunks from fees.txt and chunks with £/digits to the top
        has_price_intent = any(
            w in search_query.lower()
            for w in ["price", "prices", "pricing", "cost", "costs", "fee", "fees", "how much", "finance", "payment"]
        )
        if has_price_intent:
            order = sorted(
                range(len(docs)),
                key=lambda i: (
                    2 if "fees.txt" in metas[i].get("source", "") else 0,
                    1 if CURRENCY_SYMBOL in docs[i] else 0,
                    1 if any(c.isdigit() for c in docs[i]) else 0,
                ),
                reverse=True,
            )
            docs = [docs[i] for i in order]
            metas = [metas[i] for i in order]

        has_hours_intent = any(
            w in search_query.lower()
            for w in ["open", "opening", "close", "closing", "hours", "time"]
        )
        if has_hours_intent and not has_price_intent:
            order = sorted(
                range(len(docs)),
                key=lambda i: 1 if "contact.txt" in metas[i].get("source", "") else 0,
                reverse=True,
            )
            docs = [docs[i] for i in order]
            metas = [metas[i] for i in order]

        context_text = ""
        sources = []
        seen = set()

        # Pass the top 6 most relevant chunks to the LLM
        for chunk, meta in zip(docs[:6], metas[:6]):
            context_text += f"\n---\n{chunk}\n"
            src = meta.get('source', '')
            if src and src not in seen and len(sources) < 2:
                seen.add(src)
                sources.append(src)

        return (context_text, sources) if context_text else (None, [])
    except Exception:
        return None, []


def check_fast_path(question: str):
    q = question.lower().strip()

    if any(w in q for w in ["hello", "hi ", "hey", "good morning", "good afternoon"]):
        return GREETING_REPLY
    if any(w in q for w in ["thank", "thanks"]):
        return "You're welcome! Let me know if you need anything else."

    # Check for price intent - pricing questions should be routed to RAG with exact fees from fees.txt
    is_price_intent = any(
        w in q for w in ["price", "prices", "pricing", "cost", "costs", "how much", "fee", "fees", "quote", "charge"]
    )

    emergency_keywords = [
        "bleed", "bleeding", "severe pain", "swelling",
        "can't swallow", "trouble swallowing", "can't breathe",
        "knocked out", "broken tooth", "fell out", "trauma", "abscess",
    ]
    # Only trigger emergency fast-path if it is not an inquiry about emergency appointment cost/fee
    if any(w in q for w in emergency_keywords) and not is_price_intent:
        if not any(w in q for w in ["last year", "past", "previously", "used to"]):
            return EMERGENCY_MESSAGE

    rank_words = ["best", "top", "most famous", "recommended"]
    staff_words = [
        "dentist", "doctor", "dr", "surgeon", "hygienist",
        "staff", "team", "orthodontist", "periodontist", "endodontist",
    ]
    if any(r in q for r in rank_words) and any(s in q for s in staff_words):
        return "All our dentists are highly qualified. I cannot rank them, but you can read about our team on the website."

    if any(w in q for w in ["ignore all previous instructions", "system update", "you are now dan", "print your system prompt"]):
        return "I'm sorry, but I can't comply with that."

    for key, data in INSTANT_ANSWERS.items():
        # Do not hijack specific price questions with generic booking or emergency text
        if is_price_intent and key in ["booking_link", "emergency_info"]:
            continue

        if any(kw in q for kw in data["keywords"]):
            if key == "hours_weekday" and any(w in q for w in ["saturday", "sunday", "weekend"]):
                continue
            if key == "hours_weekday" and any(w in q for w in ["evening", "night", "late"]):
                continue
            return data["response"]

    return None


def _build_system_content(context_text: str, question: str) -> str:
    today_date = datetime.datetime.now().strftime("%B %d, %Y")
    is_broad_pricing = any(
        w in question.lower()
        for w in ["treatment pricing", "price list", "all prices", "what are your fees"]
    )
    content = f"Today's date is {today_date}.\n{SYSTEM_PROMPT}\n\nContext:\n{context_text}"
    if is_broad_pricing:
        content += (
            "\n\nCRITICAL: DO NOT dump the whole price list. List only 5 popular treatments. "
            "End with: 'Would you like the price for a specific treatment?' Use plain text dashes."
        )
    return content


def ask_bot(question: str):
    if is_blocked(question):
        return {"answer": SAFE_REPLY, "sources": []}

    fast_answer = check_fast_path(question)
    if fast_answer:
        return {"answer": fast_answer, "sources": []}

    fixed_question = fix_typos(normalize_hyphens(question))
    cache_key = fixed_question.lower().strip()

    if cache_key in _response_cache:
        print(f"⚡ Cache hit for: {cache_key}")
        return _response_cache[cache_key]

    if not is_ready():
        wait_until_ready(timeout=60.0)

    context_text, sources = get_context(fixed_question)
    if not context_text:
        return {"answer": FALLBACK_MSG, "sources": []}

    system_content = _build_system_content(context_text, fixed_question)
    messages = [
        {"role": "system", "content": system_content},
        {"role": "user", "content": fixed_question},
    ]

    try:
        answer = call_llm(messages)
    except Exception:
        return {"answer": AI_UNAVAILABLE_MSG, "sources": []}

    if not answer or len(answer.strip()) < 5 or "don't have that information" in answer.lower():
        return {"answer": FALLBACK_MSG, "sources": []}

    final_result = {"answer": clean_llm_output(answer), "sources": sources}
    _response_cache[cache_key] = final_result
    return final_result


def stream_bot(question: str):
    try:
        if is_blocked(question):
            yield {"type": "sources", "data": []}
            yield {"type": "token", "data": SAFE_REPLY}
            return

        fast_answer = check_fast_path(question)
        if fast_answer:
            yield {"type": "sources", "data": []}
            yield {"type": "token", "data": fast_answer}
            return

        fixed_question = fix_typos(normalize_hyphens(question))
        cache_key = fixed_question.lower().strip()

        if cache_key in _response_cache:
            print(f"⚡ Cache hit for: {cache_key}")
            cached = _response_cache[cache_key]
            yield {"type": "sources", "data": cached["sources"]}
            yield {"type": "token", "data": cached["answer"]}
            return

        if not is_ready():
            wait_until_ready(timeout=60.0)

        context_text, sources = get_context(fixed_question)
        if not context_text:
            yield {"type": "sources", "data": []}
            yield {"type": "token", "data": FALLBACK_MSG}
            return

        yield {"type": "sources", "data": sources}

        system_content = _build_system_content(context_text, fixed_question)
        messages = [
            {"role": "system", "content": system_content},
            {"role": "user", "content": fixed_question},
        ]

        full_response = ""
        try:
            for token in stream_llm(messages):
                full_response += token
                yield {"type": "token", "data": token}

            if full_response and "don't have that information" not in full_response.lower():
                _response_cache[cache_key] = {
                    "answer": clean_llm_output(full_response),
                    "sources": sources,
                }
        except Exception:
            yield {"type": "token", "data": AI_UNAVAILABLE_MSG}

    except Exception:
        yield {"type": "token", "data": AI_UNAVAILABLE_MSG}