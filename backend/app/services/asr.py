from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import wave
import asyncio
from functools import lru_cache
from pathlib import Path

from app.config import get_settings


async def transcribe_audio(path: Path, language: str = "zh") -> tuple[str, list[str]]:
    """Transcribe uploaded audio with the bundled offline Vosk model."""
    return await asyncio.to_thread(transcribe_audio_with_vosk, path, language)


def transcribe_audio_with_vosk(path: Path, language: str = "zh") -> tuple[str, list[str]]:
    """Transcribe uploaded audio with the bundled offline Vosk model."""
    if language != "zh":
        language = "zh"
    if not _vosk_available():
        return "", ["后端未安装离线语音识别模块 Vosk，请重新部署后端。"]
    model_path = Path(get_settings().asr_model_path)
    if not model_path.exists():
        return "", [f"后端缺少离线语音识别模型：{model_path}，请重新部署后端。"]
    wav_path = convert_to_wav(path)
    return _transcribe_with_vosk(wav_path, model_path)


def _vosk_available() -> bool:
    try:
        __import__("vosk")
        return True
    except Exception:
        return False


@lru_cache(maxsize=1)
def _load_vosk_model(model_path: str):
    vosk = __import__("vosk")
    vosk.SetLogLevel(-1)
    return vosk.Model(model_path)


def _transcribe_with_vosk(path: Path, model_path: Path) -> tuple[str, list[str]]:
    try:
        vosk = __import__("vosk")
        with wave.open(str(path), "rb") as audio:
            if audio.getnchannels() != 1 or audio.getsampwidth() != 2 or audio.getframerate() != 16000:
                return "", ["音频格式转换失败，请确认后端已安装 ffmpeg。"]
            recognizer = vosk.KaldiRecognizer(_load_vosk_model(str(model_path)), audio.getframerate())
            parts: list[str] = []
            while True:
                data = audio.readframes(4000)
                if not data:
                    break
                if recognizer.AcceptWaveform(data):
                    text = _read_vosk_text(recognizer.Result())
                    if text:
                        parts.append(text)
            final_text = _read_vosk_text(recognizer.FinalResult())
            if final_text:
                parts.append(final_text)
        transcript = _normalize_transcript("".join(parts))
        if not transcript:
            return "", ["未识别到语音内容，请靠近手机麦克风后重试。"]
        return transcript, []
    except Exception as exc:
        return "", [f"离线 ASR 转写失败：{exc}"]


def _read_vosk_text(payload: str) -> str:
    try:
        data = json.loads(payload)
    except json.JSONDecodeError:
        return ""
    return str(data.get("text") or "").replace(" ", "").strip()


def _normalize_transcript(text: str) -> str:
    return " ".join(text.split()).strip()


def convert_to_wav(input_path: Path) -> Path:
    """Normalize browser and Android uploads to 16 kHz mono PCM WAV."""
    output = Path(tempfile.gettempdir()) / f"{input_path.stem}-16k.wav"
    if shutil.which("ffmpeg"):
        result = subprocess.run(
            ["ffmpeg", "-y", "-i", str(input_path), "-ar", "16000", "-ac", "1", "-acodec", "pcm_s16le", str(output)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
        if result.returncode == 0 and output.exists():
            return output
    if input_path.suffix.lower() == ".wav":
        return input_path
    return input_path
