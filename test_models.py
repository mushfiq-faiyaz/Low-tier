import os
from openai import OpenAI
from dotenv import load_dotenv
from llm_client import PROVIDERS, FALLBACK_CHAIN, get_model

load_dotenv()

print("🔍 Testing all AI Models...\n")

for provider_name in FALLBACK_CHAIN:
    config = PROVIDERS.get(provider_name)
    if not config: continue

    api_key = os.getenv(config["api_key_env"])
    if not api_key:
        print(f"❌ {provider_name.upper()}: FAILED - No API Key found in .env")
        continue

    model_name = get_model(provider_name)
    try:
        print(f"⏳ Testing {provider_name} ({model_name})...")
        client = OpenAI(base_url=config["base_url"], api_key=api_key, timeout=15.0)
        response = client.chat.completions.create(
            model=model_name,
            messages=[{"role": "user", "content": "Reply with exactly one word: OK"}],
            temperature=0,
            max_tokens=50
        )

        content = response.choices[0].message.content
        if content is None:
            print(f"⚠️ {provider_name.upper()}: SUCCESS, but returned empty text. (This happens with reasoning models).")
        else:
            print(f"✅ {provider_name.upper()}: SUCCESS! Response: '{content.strip()}'")

    except Exception as e:
        print(f"❌ {provider_name.upper()}: FAILED - {str(e)}")
    print("-" * 40)

print("\n🎉 Test complete!")