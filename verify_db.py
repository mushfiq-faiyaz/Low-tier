import chromadb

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
        print(f"✅ SUCCESS: Database is healthy with {count} chunks.")

        # Test a random retrieval
        results = collection.query(query_texts=["prices"], n_results=1)
        print(f"   Sample check: Found {len(results['documents'][0])} result for 'prices'.")

except Exception as e:
    print(f"🚨 DANGER: Database is corrupted or missing. Error: {e}")