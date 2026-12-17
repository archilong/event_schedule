import asyncio
import io

from fastapi import HTTPException
from starlette.datastructures import UploadFile

from app import main


def test_read_upload_limited_rejects_oversized_payload():
    upload = UploadFile(file=io.BytesIO(b"12345"), filename="sample.txt")
    try:
        asyncio.run(main._read_upload_limited(upload, max_bytes=4, label="测试文件"))
    except HTTPException as exc:
        assert exc.status_code == 413
    else:
        raise AssertionError("Expected oversized upload to be rejected")


def test_read_upload_limited_accepts_payload_at_limit():
    upload = UploadFile(file=io.BytesIO(b"1234"), filename="sample.txt")
    content = asyncio.run(main._read_upload_limited(upload, max_bytes=4, label="测试文件"))
    assert content == b"1234"
