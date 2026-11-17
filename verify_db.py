import chromadb
from client_config import CLIENT_NAME

DB_DIR = "chroma_db"
COLLECTION_NAME = "client_knowledge"

print("🔍 Verifying Database Health...")

try:
    client = chromadb.PersistentClient(path=DB_DIR)
    collection = client.get_collection(name=COLLECTION_NAME)
    count = collection.count()

    if count == 0:
        print("🚨 DANGER: Database is EMPTY. Do not push to GitHub!")
    elif count < 5:
        print(f"⚠️ WARNING: Database only has {count} chunks. This might be too small.")
    else:
        # Check that documents match current client
        all_docs = collection.get()["documents"]
        all_text = " ".join(all_docs).lower()
        if CLIENT_NAME and CLIENT_NAME.lower() not in all_text:
            print(f"🚨 DANGER: Database does not contain records for current client '{CLIENT_NAME}'. Run ingest.py!")
        else:
            print(f"✅ SUCCESS: Database is healthy with {count} chunks for '{CLIENT_NAME}'.")

        # Test a random retrieval
        results = collection.query(query_texts=["prices"], n_results=1)
        print(f"   Sample check: Found {len(results['documents'][0])} result for 'prices'.")

except Exception as e:
    print(f"🚨 DANGER: Database is corrupted or missing. Error: {e}")