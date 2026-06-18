from __future__ import annotations

import importlib.util
import shutil
import subprocess
import tempfile
from pathlib import Path


def transcribe_audio(path: Path, language: str = "zh") -> tuple[str, list[str]]:
    """Transcribe audio with optional local engines.

    The MVP intentionally keeps ASR optional: if the host has Whisper installed,
    we use it; otherwise the caller receives an actionable warning instead of an
    opaque Android system speech-engine error.
    """
    warnings: list[str] = []
    if importlib.util.find_spec("whisper"):
        return _transcribe_with_openai_whisper(path, language)
    if importlib.util.find_spec("speech_recognition"):
        return _transcribe_with_speech_recognition(path)
    warnings.append(
        "后端未安装内置 ASR 引擎。请在后端环境安装 SpeechRecognition 或 openai-whisper，并确认后端可以访问语音识别服务。"
    )
    return "", warnings


def _transcribe_with_openai_whisper(path: Path, language: str) -> tuple[str, list[str]]:
    if not shutil.which("ffmpeg"):
        return "", ["已检测到 Whisper，但系统未安装 ffmpeg，无法读取音频。请安装 ffmpeg 后重试。"]
    try:
        whisper = __import__("whisper")
        model = whisper.load_model("base")
        result = model.transcribe(str(path), language=language, fp16=False)
        text = str(result.get("text") or "").strip()
        return text, []
    except Exception as exc:
        return "", [f"本地 ASR 转写失败：{exc}"]


def _transcribe_with_speech_recognition(path: Path) -> tuple[str, list[str]]:
    try:
        speech_recognition = __import__("speech_recognition")
        recognizer = speech_recognition.Recognizer()
        with speech_recognition.AudioFile(str(path)) as source:
            audio = recognizer.record(source)
        text = recognizer.recognize_google(audio, language="zh-CN")
        return str(text).strip(), []
    except Exception as exc:
        return "", [f"内置 ASR 脚本转写失败：{exc}"]


def convert_to_wav(input_path: Path) -> Path:
    """Best-effort audio normalization for browsers that upload webm/m4a."""
    if input_path.suffix.lower() == ".wav":
        return input_path
    if not shutil.which("ffmpeg"):
        return input_path
    output = Path(tempfile.gettempdir()) / f"{input_path.stem}.wav"
    subprocess.run(
        ["ffmpeg", "-y", "-i", str(input_path), "-ar", "16000", "-ac", "1", str(output)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=False,
    )
    return output if output.exists() else input_path
