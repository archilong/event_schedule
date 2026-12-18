import re


_DEEPSEEK_VISION_MODEL_PATTERN = re.compile(
    r"^deepseek-(?:v4(?:\.1)?|v4\.1)-flash(?:$|[-_])"
)


def supports_native_vision(provider: str | None, model_id: str | None) -> bool:
    normalized_provider = str(provider or "").strip().lower()
    normalized_model = re.sub(r"[\s_]+", "-", str(model_id or "").strip().lower())
    if normalized_provider not in {"deepseek", "custom"} and not normalized_model.startswith("deepseek"):
        return False
    return bool(_DEEPSEEK_VISION_MODEL_PATTERN.search(normalized_model))


def normalize_model_capabilities(profile) -> bool:
    changed = False
    if supports_native_vision(
        getattr(profile, "provider", None),
        getattr(profile, "model_id", None),
    ):
        if not bool(getattr(profile, "supports_vision", False)):
            profile.supports_vision = True
            changed = True
        if bool(getattr(profile, "use_ocr", True)):
            profile.use_ocr = False
            changed = True
    if not bool(getattr(profile, "supports_vision", False)):
        if not bool(getattr(profile, "use_ocr", True)):
            profile.use_ocr = True
            changed = True
    return changed
