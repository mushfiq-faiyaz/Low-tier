import os
import re
import chromadb
from pypdf import PdfReader

DOCS_DIR = "docs"
DB_DIR = "chroma_db"
COLLECTION_NAME = "client_knowledge"

def chunk_text(text, max_chars=600):
    # Clean up extra spaces but KEEP paragraph breaks
    text = re.sub(r' +', ' ', text).strip()

    # Split by double newlines (paragraphs) first
    paragraphs = re.split(r'\n\s*\n', text)
    chunks = []

    for p in paragraphs:
        p = p.strip()
        if not p: continue

        # If the paragraph is small enough, keep it whole
        if len(p) < max_chars:
            chunks.append(p)
        else:
            # Fallback to sentence splitting if the paragraph is too long
            sentences = re.split(r'(?<=[.!?]) +', p)
            current_chunk = ""
            for sentence in sentences:
                if len(current_chunk) + len(sentence) < max_chars:
                    current_chunk += sentence + " "
                else:
                    if current_chunk.strip(): chunks.append(current_chunk.strip())
                    current_chunk = sentence + " "
            if current_chunk.strip(): chunks.append(current_chunk.strip())

    return chunks

def build_knowledge_base():
    print("1. Reading manual files in /docs...")

    documents = []
    metadatas = []
    ids = []
    chunk_id = 0

    if os.path.exists(DOCS_DIR):
        files = [f for f in os.listdir(DOCS_DIR) if f.endswith('.pdf') or f.endswith('.txt')]
        if not files:
            print("❌ No data found in docs folder. Aborting to protect existing DB.")
            return

        for filename in files:
            print(f"   📄 Reading {filename}...")
            full_text = ""
            try:
                if filename.endswith('.pdf'):
                    reader = PdfReader(os.path.join(DOCS_DIR, filename))
                    for page in reader.pages:
                        full_text += (page.extract_text() or "") + "\n\n"
                elif filename.endswith('.txt'):
                    with open(os.path.join(DOCS_DIR, filename), 'r', encoding='utf-8') as f:
                        full_text = f.read()
            except Exception as e:
                print(f"   ❌ Failed to read {filename}: {e}. Aborting.")
                return

            for chunk in chunk_text(full_text, max_chars=600):
                if len(chunk.strip()) < 20: continue
                enriched_chunk = f"[Source Document: {filename}]\n{chunk}"
                documents.append(enriched_chunk)
                metadatas.append({"source": filename})
                ids.append(f"doc_{chunk_id}")
                chunk_id += 1

    if not documents:
        print("❌ No text extracted. Aborting to protect existing DB.")
        return

    print(f"2. Successfully read {len(documents)} chunks into memory.")
    print("3. Connecting to ChromaDB and wiping old database...")

    client = chromadb.PersistentClient(path=DB_DIR)
    try:
        client.delete_collection(name=COLLECTION_NAME)
    except:
        pass

    collection = client.create_collection(name=COLLECTION_NAME)

    print(f"4. Generating embeddings and saving to disk...")
    collection.add(documents=documents, metadatas=metadatas, ids=ids)
    print(f"✅ Success! Database rebuilt with {len(documents)} chunks.")

if __name__ == "__main__":
    build_knowledge_base()