import chromadb
client = chromadb.PersistentClient(path="chroma_db")
collection = client.get_collection(name="client_knowledge")
results = collection.query(query_texts=["Invisalign price", "check-up fee"], n_results=3)
for i, doc in enumerate(results['documents'][0]):
    print(f"--- RESULT {i+1} ---")
    print(doc[:200])