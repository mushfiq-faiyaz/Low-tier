import chromadb

DB_DIR = "chroma_db"
COLLECTION_NAME = "client_knowledge"

def test_retrieval(question):
    client = chromadb.PersistentClient(path=DB_DIR)
    try:
        collection = client.get_collection(name=COLLECTION_NAME)
    except:
        print("❌ Database not found. Run ingest.py first.")
        return

    print("\n" + "="*60)
    print(f"🔍 TESTING QUESTION: {question}")
    print("="*60)

    # Ask for the top 3 chunks
    results = collection.query(query_texts=[question], n_results=3)
    chunks = results["documents"][0]

    for i, chunk in enumerate(chunks):
        print(f"\n--- CHUNK {i+1} ---")
        print(chunk)
        print("-" * 40)

if __name__ == "__main__":
    # Test with a complex question
    test_retrieval("How much is a dental implant and what are the risks?")