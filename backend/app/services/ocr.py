import asyncio
import re
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps


async def extract_text_from_image(path: Path) -> tuple[str, list[str]]:
    return await asyncio.to_thread(_extract_text_from_image_sync, path)


def _extract_text_from_image_sync(path: Path) -> tuple[str, list[str]]:
    warnings: list[str] = []

    rapid_text = _try_rapidocr(path, warnings)
    if rapid_text:
        return rapid_text, warnings

    tesseract_text = _try_tesseract(path, warnings)
    if tesseract_text:
        return tesseract_text, warnings

    if not warnings:
        warnings.append("OCR 未识别到文字，请确认图片清晰度或手动补充文本。")
    return "", warnings


def _try_rapidocr(path: Path, warnings: list[str]) -> str:
    try:
        try:
            from rapidocr import RapidOCR  # type: ignore
        except ImportError:
            from rapidocr_onnxruntime import RapidOCR  # type: ignore
    except ImportError:
        return ""

    try:
        engine = _get_rapidocr_engine(RapidOCR)
        result = engine(str(path))
        return _normalize_text("\n".join(_collect_rapidocr_text(result)))
    except Exception as exc:
        warnings.append(f"RapidOCR 识别失败，已切换备用 OCR：{exc}")
        return ""


_rapidocr_engine: Any | None = None


def _get_rapidocr_engine(engine_class: Any) -> Any:
    global _rapidocr_engine
    if _rapidocr_engine is None:
        _rapidocr_engine = engine_class()
    return _rapidocr_engine


def _collect_rapidocr_text(value: Any) -> list[str]:
    if value is None:
        return []
    if hasattr(value, "txts"):
        return [str(text) for text in value.txts if str(text).strip()]
    if isinstance(value, dict):
        texts: list[str] = []
        for key in ("txts", "texts", "rec_texts"):
            if key in value:
                texts.extend(_collect_rapidocr_text(value[key]))
        return texts
    if isinstance(value, (list, tuple)):
        if len(value) >= 2 and isinstance(value[1], str):
            return [value[1]]
        texts: list[str] = []
        for item in value:
            texts.extend(_collect_rapidocr_text(item))
        return texts
    if isinstance(value, str):
        return [value]
    return []


def _try_tesseract(path: Path, warnings: list[str]) -> str:
    try:
        import pytesseract
    except ImportError:
        warnings.append("服务端未安装 OCR 依赖 pytesseract，无法识别图片文字。")
        return ""

    try:
        with Image.open(path) as image:
            prepared = _prepare_image(image)
            try:
                text = pytesseract.image_to_string(prepared, lang="chi_sim+eng", config="--oem 3 --psm 6")
            except pytesseract.TesseractError as exc:
                warnings.append(f"中文 OCR 识别失败，已尝试英文 OCR：{exc}")
                text = pytesseract.image_to_string(prepared, lang="eng", config="--oem 3 --psm 6")
    except pytesseract.TesseractNotFoundError:
        warnings.append("服务端未安装 tesseract 命令，无法识别图片文字。")
        return ""
    except Exception as exc:
        warnings.append(f"OCR 识别失败：{exc}")
        return ""

    return _normalize_text(text)


def _prepare_image(image: Image.Image) -> Image.Image:
    prepared = ImageOps.exif_transpose(image)
    if prepared.mode not in {"L", "RGB"}:
        prepared = prepared.convert("RGB")
    if prepared.width < 1200:
        ratio = 1200 / max(prepared.width, 1)
        prepared = prepared.resize((1200, max(1, int(prepared.height * ratio))))
    return ImageOps.grayscale(prepared)


def _normalize_text(text: str) -> str:
    lines = [re.sub(r"\s+", " ", line).strip() for line in text.splitlines()]
    return "\n".join(line for line in lines if line)
