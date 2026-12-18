"""One bounded Gemini transcription request and its error codes."""
import base64
from io import BytesIO
import json

import httpx


def transcribe(crop, instruction, schema, model, key, timeout):
    """(parsed JSON answer, measured token counts) for one JPEG crop."""
    buffer = BytesIO()
    crop.save(buffer, "JPEG", quality=90)
    response = httpx.post(
        f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
        headers={"x-goog-api-key": key}, timeout=timeout,
        json={"contents": [{"parts": [
            {"text": instruction},
            {"inlineData": {"mimeType": "image/jpeg", "data": base64.b64encode(buffer.getvalue()).decode("ascii")}},
        ]}], "generationConfig": {"responseMimeType": "application/json", "responseSchema": schema}},
    )
    response.raise_for_status()
    payload = response.json()
    candidates = payload["candidates"]
    if not isinstance(candidates, list) or len(candidates) != 1:
        raise ValueError("INVALID_GEMINI_RESPONSE")
    parts = candidates[0]["content"]["parts"]
    if not isinstance(parts, list) or len(parts) != 1:
        raise ValueError("INVALID_GEMINI_RESPONSE")
    structured = json.loads(parts[0]["text"])
    usage = payload.get("usageMetadata")
    measured = {name: usage[key] for name, key in {
        "prompt_tokens": "promptTokenCount", "total_tokens": "totalTokenCount",
    }.items() if isinstance(usage, dict) and type(usage.get(key)) is int and 0 <= usage[key] <= 10_000_000}
    return structured, measured


def add_usage(processing, measured):
    if measured:
        usage = processing.setdefault("token_usage", {})
        for name, count in measured.items():
            usage[name] = usage.get(name, 0) + count
        usage["responses_measured"] = usage.get("responses_measured", 0) + 1


def vision_error(error):
    if isinstance(error, httpx.TimeoutException):
        return "TIMEOUT"
    if isinstance(error, httpx.HTTPStatusError):
        status = error.response.status_code
        if status == 429:
            return "RATE_LIMITED"
        return "SERVICE_UNAVAILABLE" if status >= 500 else "HTTP_REJECTED"
    if isinstance(error, httpx.HTTPError):
        return "NETWORK_ERROR"
    return "INVALID_RESPONSE"
