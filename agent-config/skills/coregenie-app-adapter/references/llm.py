import os
from openai import OpenAI


def run(data):
    client = OpenAI(
        api_key=os.environ["LLM_API_KEY"],
        base_url=os.environ["LLM_BASE_URL"],
        max_retries=0,
    )
    model = os.environ["LLM_MODEL"]
    text = data.get("text", "").strip()
    if not text:
        return {"error": "请先输入一句话。"}
    response = client.chat.completions.create(
        model=model,
        messages=[
            {"role": "system", "content": "用简明的中文改写用户输入的句子。只返回改写结果，保留原意。"},
            {"role": "user", "content": text},
        ],
    )
    return {"text": response.choices[0].message.content, "model": response.model}
