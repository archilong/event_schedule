import pytest

from app.services.rate_limit import AI_RATE_LIMITER, LOGIN_RATE_LIMITER


@pytest.fixture(autouse=True)
def _reset_rate_limiters():
    LOGIN_RATE_LIMITER.reset()
    AI_RATE_LIMITER.reset()
    yield
    LOGIN_RATE_LIMITER.reset()
    AI_RATE_LIMITER.reset()
