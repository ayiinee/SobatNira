"""Read-only bridge to the existing NestJS owner authorization boundary."""
from dataclasses import dataclass
import re
from urllib.parse import urlsplit
from uuid import UUID

from fastapi import Request
from fastapi.responses import Response, JSONResponse
import httpx


BEARER = re.compile(r"^Bearer [A-Za-z0-9._~-]{1,4096}$")
LIST = {"agent", "provider", "status", "capability", "from", "before", "document", "cursor", "limit"}
TIMELINE = {"after", "limit", "document"}


@dataclass(frozen=True)
class ExecutionProxy:
    origin: str
    tenant: UUID
    factory: UUID

    def __post_init__(self):
        parsed = urlsplit(self.origin)
        if (parsed.scheme != "http" or parsed.hostname != "127.0.0.1" or parsed.port is None
                or parsed.username or parsed.password or parsed.path not in ("", "/")
                or parsed.query or parsed.fragment):
            raise ValueError("EXECUTION_API_LOOPBACK_REQUIRED")

    async def read(self, request: Request, execution: UUID | None = None):
        authorization = request.headers.get("authorization", "")
        if not BEARER.fullmatch(authorization):
            return JSONResponse({"error": "OWNER_SESSION_REQUIRED"}, status_code=401)
        query = list(request.query_params.multi_items())
        permitted = LIST if execution is None else TIMELINE
        if any(key not in permitted or len(value) > 200 for key, value in query) or len(query) > len(permitted):
            return JSONResponse({"error": "INVALID_EXECUTION_FILTER"}, status_code=400)
        path = f"/tenants/{self.tenant}/factories/{self.factory}/ai-executions"
        if execution is not None:
            path += f"/{execution}"
        try:
            async with httpx.AsyncClient(base_url=self.origin.rstrip("/"), trust_env=False,
                                         timeout=10, follow_redirects=False) as client:
                async with client.stream("GET", path, params=query,
                                         headers={"Authorization": authorization}) as response:
                    if response.status_code != 200:
                        status = response.status_code if response.status_code in (400, 401, 403, 404) else 502
                        return JSONResponse({"error": "EXECUTION_QUERY_REJECTED"}, status_code=status)
                    if "application/json" not in response.headers.get("content-type", ""):
                        return JSONResponse({"error": "EXECUTION_QUERY_UNAVAILABLE"}, status_code=502)
                    data = bytearray()
                    async for chunk in response.aiter_bytes():
                        if len(data) + len(chunk) > 512 * 1024:
                            return JSONResponse({"error": "EXECUTION_RESPONSE_LIMIT"}, status_code=502)
                        data.extend(chunk)
        except httpx.HTTPError:
            return JSONResponse({"error": "EXECUTION_QUERY_UNAVAILABLE"}, status_code=502)
        return Response(bytes(data), media_type="application/json")
