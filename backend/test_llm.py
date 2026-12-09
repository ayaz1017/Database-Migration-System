import asyncio
import os
from dotenv import load_dotenv

load_dotenv()

from services.llm_service import LLMService

async def test():
    llm = LLMService()
    
    from services.prompt_service import get_prompt
    rendered = get_prompt("test_trigger_translation")
    prompt = rendered.text
    print(f"Using model: {llm.model}")
    print("Calling API through LiteLLM/LLMService...")
    try:
        response_text = await llm.generate_response(prompt)
        print("--- FINAL OUTPUT ---")
        print(response_text)
    except Exception as e:
        print(f"Exception: {e}")

if __name__ == "__main__":
    asyncio.run(test())
