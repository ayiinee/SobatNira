"""Profile Gemini adapter CPU overhead with a deterministic HTTP transport stub."""
import json
import sys
from pathlib import Path
from statistics import median
from time import perf_counter_ns
from unittest.mock import patch

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "apps" / "ai"))
from ocr_service import reread


def main():
    image = Image.new("RGB", (720, 420), "white")
    samples = []
    response = {
        "candidates": [{"content": {"parts": [{"text": '{"value":"25"}'}]}}],
        "usageMetadata": {"promptTokenCount": 1, "totalTokenCount": 2},
    }
    with patch("ocr_service.httpx.post") as transport:
        transport.return_value.json.return_value = response
        for _ in range(2):
            reread(image, (.2, .25, .2, .1), "fixture-model", "fixture-key")
        for _ in range(10):
            start = perf_counter_ns()
            value, usage = reread(image, (.2, .25, .2, .1), "fixture-model", "fixture-key")
            samples.append((perf_counter_ns() - start) / 1e6)
            assert value == "25" and usage == {"prompt_tokens": 1, "total_tokens": 2}
    assert transport.call_count == 12
    print(json.dumps({"samples": len(samples), "median_ms": median(samples), "min_ms": min(samples), "max_ms": max(samples)}))


if __name__ == "__main__":
    main()
