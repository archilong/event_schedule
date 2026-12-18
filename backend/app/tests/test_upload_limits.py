import asyncio
import io

import pytest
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


def test_save_upload_limited_streams_to_disk_and_cleans_partial_file(tmp_path):
    destination = tmp_path / "nested" / "sample.txt"
    oversized = UploadFile(file=io.BytesIO(b"12345"), filename="sample.txt")
    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(
            main._save_upload_limited(
                oversized,
                destination,
                max_bytes=4,
                label="测试文件",
            )
        )
    assert exc_info.value.status_code == 413
    assert not destination.exists()

    accepted = UploadFile(file=io.BytesIO(b"1234"), filename="sample.txt")
    written = asyncio.run(
        main._save_upload_limited(
            accepted,
            destination,
            max_bytes=4,
            label="测试文件",
        )
    )
    assert written == 4
    assert destination.read_bytes() == b"1234"
