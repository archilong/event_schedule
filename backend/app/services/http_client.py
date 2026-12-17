import threading

import httpx


_client: httpx.AsyncClient | None = None
_client_lock = threading.Lock()


def get_http_client() -> httpx.AsyncClient:
    global _client
    with _client_lock:
        if _client is None or _client.is_closed:
            _client = httpx.AsyncClient(
                timeout=None,
                limits=httpx.Limits(
                    max_connections=100,
                    max_keepalive_connections=20,
                    keepalive_expiry=30.0,
                ),
            )
        return _client


async def close_http_client() -> None:
    global _client
    with _client_lock:
        client = _client
        _client = None
    if client is not None and not client.is_closed:
        await client.aclose()
