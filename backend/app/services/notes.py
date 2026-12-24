from __future__ import annotations

import asyncio
import hashlib
import html
import json
import math
import re
import threading
from collections import Counter
from datetime import timezone
from html.parser import HTMLParser
from typing import Any

import httpx
from sqlalchemy import func
from sqlmodel import Session, col, select

from app.config import get_settings
from app.db import run_in_session_thread
from app.models import KnowledgeCard, KnowledgeChunk, Note, NoteRevision, User, utc_now
from app.schemas import (
    KnowledgeCardRead,
    KnowledgeOverviewRead,
    KnowledgeSearchHit,
    KnowledgeSearchRead,
    NoteRead,
)
from app.services.ai import get_default_profile
from app.services.ai_usage import post_chat_completion, post_embedding_request
from app.services.http_client import get_http_client
from app.utils import dumps_json, ensure_aware, loads_json


KNOWLEDGE_REFINE_DEBOUNCE_SECONDS = 30.0
KNOWLEDGE_SEARCH_MAX_CHUNKS = 3000


ALLOWED_TAGS = {
    "p",
    "br",
    "hr",
    "h1",
    "h2",
    "h3",
    "strong",
    "b",
    "em",
    "i",
    "u",
    "s",
    "ul",
    "ol",
    "li",
    "blockquote",
    "pre",
    "code",
    "a",
    "img",
    "div",
    "span",
    "input",
}
VOID_TAGS = {"br", "hr", "img", "input"}
BLOCK_TAGS = {
    "p",
    "div",
    "h1",
    "h2",
    "h3",
    "li",
    "blockquote",
    "pre",
    "hr",
}
_IMG_STYLE_WIDTH_RE = re.compile(r"^width:\s*(\d{1,3})%(?:;|$)", re.IGNORECASE)
_ALIGN_STYLE_RE = re.compile(r"^text-align:\s*(left|center|right)(?:;|$)", re.IGNORECASE)


def _clean_img_style(raw: str) -> str:
    for part in raw.split(";"):
        match = _IMG_STYLE_WIDTH_RE.match(part.strip())
        if match:
            percent = max(10, min(100, int(match.group(1))))
            return f"width:{percent}%;max-width:100%;"
    return ""


def _clean_align_style(raw: str) -> str:
    for part in raw.split(";"):
        match = _ALIGN_STYLE_RE.match(part.strip())
        if match:
            return f"text-align:{match.group(1).lower()};"
    return ""
_knowledge_refresh_generations: dict[str, int] = {}
_knowledge_refresh_timers: dict[str, threading.Timer] = {}


class _Sanitizer(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.output: list[str] = []
        self.open_tags: list[str] = []
        self.blocked_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag = tag.lower()
        if tag in {"script", "style", "iframe", "object", "embed"}:
            self.blocked_depth += 1
            return
        if self.blocked_depth or tag not in ALLOWED_TAGS:
            return
        attr_map = {key.lower(): value or "" for key, value in attrs}
        if tag == "img":
            src = attr_map.get("src", "").strip()
            if not _safe_image_url(src):
                return
            alt = html.escape(attr_map.get("alt", "")[:300], quote=True)
            style = _clean_img_style(attr_map.get("style", ""))
            align = attr_map.get("data-align", "").strip().lower()
            align_attr = f' data-align="{align}"' if align in {"left", "center", "right"} else ""
            style_attr = f' style="{html.escape(style, quote=True)}"' if style else ""
            self.output.append(
                f'<img src="{html.escape(src, quote=True)}" alt="{alt}"{align_attr}{style_attr}>'
            )
            return
        if tag == "input":
            if attr_map.get("type", "").strip().lower() != "checkbox":
                return
            checked = " checked" if "checked" in attr_map else ""
            self.output.append(f'<input type="checkbox"{checked}>')
            return
        if tag in {"ul", "li"}:
            classes = set(attr_map.get("class", "").split())
            wanted = classes & ({"note-checklist"} if tag == "ul" else {"note-checklist-item", "is-checked"})
            class_attr = f' class="{html.escape(" ".join(sorted(wanted)), quote=True)}"' if wanted else ""
            self.output.append(f"<{tag}{class_attr}>")
            if tag not in VOID_TAGS:
                self.open_tags.append(tag)
            return
        if tag == "hr":
            self.output.append("<hr>")
            return
        if tag == "a":
            href = attr_map.get("href", "").strip()
            if href and not _safe_link(href):
                href = ""
            suffix = f' href="{html.escape(href, quote=True)}"' if href else ""
            if href.startswith(("http://", "https://")):
                suffix += ' target="_blank" rel="noopener noreferrer"'
            self.output.append(f"<a{suffix}>")
        elif tag == "br":
            self.output.append("<br>")
        else:
            style = _clean_align_style(attr_map.get("style", "")) if tag in BLOCK_TAGS else ""
            style_attr = f' style="{html.escape(style, quote=True)}"' if style else ""
            self.output.append(f"<{tag}{style_attr}>")
        if tag not in VOID_TAGS:
            self.open_tags.append(tag)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.handle_starttag(tag, attrs)
        if tag.lower() not in VOID_TAGS:
            self.handle_endtag(tag)

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag in {"script", "style", "iframe", "object", "embed"}:
            self.blocked_depth = max(0, self.blocked_depth - 1)
            return
        if self.blocked_depth or tag not in self.open_tags:
            return
        while self.open_tags:
            current = self.open_tags.pop()
            self.output.append(f"</{current}>")
            if current == tag:
                break

    def handle_data(self, data: str) -> None:
        if not self.blocked_depth and data:
            self.output.append(html.escape(data))

    def sanitized(self) -> str:
        while self.open_tags:
            self.output.append(f"</{self.open_tags.pop()}>")
        return "".join(self.output)


class _TextExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.skip_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag = tag.lower()
        if tag in {"script", "style"}:
            self.skip_depth += 1
        elif tag == "input":
            attr_map = {key.lower(): value for key, value in attrs}
            if (attr_map.get("type") or "checkbox").strip().lower() == "checkbox":
                self.parts.append("☑ " if "checked" in attr_map else "☐ ")
        elif tag in BLOCK_TAGS or tag == "br":
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag in {"script", "style"}:
            self.skip_depth = max(0, self.skip_depth - 1)
        elif tag in BLOCK_TAGS:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if not self.skip_depth:
            self.parts.append(data)

    def text(self) -> str:
        raw = "".join(self.parts).replace("\xa0", " ")
        lines = [re.sub(r"[ \t]+", " ", line).strip() for line in raw.splitlines()]
        return "\n".join(line for line in lines if line).strip()


class _SectionExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.sections: list[tuple[str, str]] = []
        self.headings: dict[int, str] = {}
        self.heading_level: int | None = None
        self.heading_buffer: list[str] = []
        self.body_buffer: list[str] = []
        self.skip_depth = 0

    def _flush(self) -> None:
        text = " ".join("".join(self.body_buffer).split())
        if text:
            path = " > ".join(self.headings[level] for level in sorted(self.headings) if self.headings[level])
            self.sections.append((path, text))
        self.body_buffer = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag = tag.lower()
        if tag in {"script", "style"}:
            self.skip_depth += 1
        if self.skip_depth:
            return
        if tag in {"h1", "h2", "h3"}:
            self._flush()
            self.heading_level = int(tag[1])
            self.heading_buffer = []
        elif tag in BLOCK_TAGS or tag == "br":
            self.body_buffer.append(" ")

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag in {"script", "style"}:
            self.skip_depth = max(0, self.skip_depth - 1)
            return
        if self.skip_depth:
            return
        if tag in {"h1", "h2", "h3"} and self.heading_level is not None:
            level = self.heading_level
            title = " ".join("".join(self.heading_buffer).split())
            if title:
                self.headings[level] = title[:160]
                for stale in [key for key in self.headings if key > level]:
                    self.headings.pop(stale, None)
            self.heading_level = None
            self.heading_buffer = []
        elif tag in BLOCK_TAGS:
            self.body_buffer.append(" ")

    def handle_data(self, data: str) -> None:
        if self.skip_depth:
            return
        if self.heading_level is not None:
            self.heading_buffer.append(data)
        else:
            self.body_buffer.append(data)

    def finish(self) -> list[tuple[str, str]]:
        self._flush()
        return self.sections


def _safe_image_url(value: str) -> bool:
    return value.startswith("/notes/assets/") or value.startswith(("https://", "http://"))


def _safe_link(value: str) -> bool:
    lowered = value.strip().lower()
    return lowered.startswith(("https://", "http://", "mailto:", "/"))


def sanitize_note_html(raw: str) -> str:
    parser = _Sanitizer()
    try:
        parser.feed(raw[:2_000_000])
        parser.close()
    except Exception:
        return ""
    return parser.sanitized()


def plain_text_from_html(raw: str) -> str:
    parser = _TextExtractor()
    try:
        parser.feed(raw)
        parser.close()
    except Exception:
        return ""
    return parser.text()


def _inline_markdown(text: str) -> str:
    escaped = html.escape(text, quote=False)
    escaped = re.sub(r"`([^`]+)`", r"<code>\1</code>", escaped)
    escaped = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", escaped)
    escaped = re.sub(r"(?<!\*)\*([^*]+)\*(?!\*)", r"<em>\1</em>", escaped)
    escaped = re.sub(
        r"\[([^\]]+)\]\(([^)]+)\)",
        lambda match: (
            f'<a href="{html.escape(match.group(2), quote=True)}">{match.group(1)}</a>'
            if _safe_link(match.group(2))
            else match.group(0)
        ),
        escaped,
    )
    return escaped


def markdown_to_html(markdown: str) -> str:
    lines = markdown.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    output: list[str] = []
    paragraph: list[str] = []
    list_type: str | None = None
    in_code = False
    code_lines: list[str] = []

    def flush_paragraph() -> None:
        if paragraph:
            output.append(f"<p>{'<br>'.join(_inline_markdown(line) for line in paragraph)}</p>")
            paragraph.clear()

    def close_list() -> None:
        nonlocal list_type
        if list_type:
            output.append("</ul>" if list_type == "check" else f"</{list_type}>")
            list_type = None

    for line in lines:
        stripped = line.strip()
        if stripped.startswith("```"):
            if in_code:
                output.append(f"<pre><code>{html.escape(chr(10).join(code_lines))}</code></pre>")
                code_lines = []
                in_code = False
            else:
                flush_paragraph()
                close_list()
                in_code = True
            continue
        if in_code:
            code_lines.append(line)
            continue
        heading = re.match(r"^(#{1,3})\s+(.+)$", stripped)
        if heading:
            flush_paragraph()
            close_list()
            level = len(heading.group(1))
            output.append(f"<h{level}>{_inline_markdown(heading.group(2))}</h{level}>")
            continue
        checklist = re.match(r"^[-*]\s+\[([ xX])\]\s*(.*)$", stripped)
        unordered = re.match(r"^[-*]\s+(.+)$", stripped)
        ordered = re.match(r"^\d+[.)]\s+(.+)$", stripped)
        if checklist or unordered or ordered:
            flush_paragraph()
            wanted = "check" if checklist else ("ul" if unordered else "ol")
            if list_type != wanted:
                close_list()
                list_type = wanted
                output.append('<ul class="note-checklist">' if wanted == "check" else f"<{wanted}>")
            if checklist:
                checked = checklist.group(1).lower() == "x"
                item_class = "note-checklist-item is-checked" if checked else "note-checklist-item"
                checked_attr = " checked" if checked else ""
                output.append(
                    f'<li class="{item_class}"><input type="checkbox"{checked_attr}>{_inline_markdown(checklist.group(2))}</li>'
                )
            else:
                item = (unordered or ordered).group(1)  # type: ignore[union-attr]
                output.append(f"<li>{_inline_markdown(item)}</li>")
            continue
        if stripped.startswith(">"):
            flush_paragraph()
            close_list()
            output.append(f"<blockquote>{_inline_markdown(stripped.lstrip('> ').strip())}</blockquote>")
            continue
        if not stripped:
            flush_paragraph()
            close_list()
            continue
        paragraph.append(stripped)
    if in_code:
        output.append(f"<pre><code>{html.escape(chr(10).join(code_lines))}</code></pre>")
    flush_paragraph()
    close_list()
    return sanitize_note_html("".join(output))


def _chunk_text(text: str, size: int, overlap: int) -> list[str]:
    normalized = re.sub(r"\s+", " ", text).strip()
    if not normalized:
        return []
    size = max(180, min(size, 1200))
    overlap = max(0, min(overlap, size // 2))
    if len(normalized) <= size:
        return [normalized]
    chunks: list[str] = []
    start = 0
    while start < len(normalized):
        end = min(len(normalized), start + size)
        if end < len(normalized):
            boundary = max(
                normalized.rfind(mark, start + size // 2, end)
                for mark in ("。", "！", "？", "\n", "；", "，")
            )
            if boundary > start:
                end = boundary + 1
        chunk = normalized[start:end].strip()
        if chunk:
            chunks.append(chunk)
        if end >= len(normalized):
            break
        start = max(start + 1, end - overlap)
    return chunks


def build_note_chunks(note: Note) -> list[tuple[str, str]]:
    parser = _SectionExtractor()
    try:
        parser.feed(note.content_html or "")
        parser.close()
        sections = parser.finish()
    except Exception:
        sections = []
    if not sections and note.plain_text.strip():
        sections = [("", note.plain_text)]
    settings = get_settings()
    chunks: list[tuple[str, str]] = []
    for heading, text in sections:
        for piece in _chunk_text(text, settings.knowledge_chunk_size, settings.knowledge_chunk_overlap):
            chunks.append((heading[:300], piece))
    return chunks[:200]


def _extract_keywords(text: str, limit: int = 8) -> list[str]:
    stopwords = {"我们", "这个", "那个", "以及", "进行", "可以", "需要", "一个", "没有", "如果", "因为", "所以", "然后", "就是", "不是", "但是"}
    cjk_runs = re.findall(r"[\u4e00-\u9fff]{2,}", text)
    candidates: Counter[str] = Counter()
    for run in cjk_runs:
        for index in range(len(run) - 1):
            token = run[index : index + 2]
            if token not in stopwords:
                candidates[token] += 1
    for word in re.findall(r"[A-Za-z][A-Za-z0-9_-]{2,}", text):
        candidates[word.lower()] += 2
    return [token for token, _ in candidates.most_common(limit)]


def _fallback_card(note: Note) -> tuple[str, list[str], list[str]]:
    summary = re.sub(r"\s+", " ", note.plain_text).strip()[:220]
    keywords = _extract_keywords(f"{note.title} {note.plain_text}")
    tags = [str(item).strip()[:40] for item in loads_json(note.tags_json, []) if str(item).strip()]
    topics = tags[:4] or keywords[:3] or ["未分类"]
    return summary, topics, keywords


def refresh_note_knowledge_index(session: Session, note: Note) -> KnowledgeCard | None:
    existing_chunks = list(
        session.exec(select(KnowledgeChunk).where(KnowledgeChunk.note_id == note.id)).all()
    )
    previous_hash = existing_chunks[0].content_hash if existing_chunks else ""
    card = session.exec(select(KnowledgeCard).where(KnowledgeCard.note_id == note.id)).first()
    if note.deleted_at or not note.knowledge_enabled:
        for chunk in existing_chunks:
            session.delete(chunk)
        if card:
            session.delete(card)
        session.flush()
        return None

    now = utc_now()
    content_hash = hashlib.sha256(f"{note.title}\n{note.plain_text}".encode("utf-8")).hexdigest()
    same_knowledge_content = bool(
        card
        and (
            card.source_hash == content_hash
            or (not card.source_hash and previous_hash == content_hash)
        )
    )
    reusable: dict[tuple[str, str], list[KnowledgeChunk]] = {}
    for chunk in existing_chunks:
        key = (
            chunk.heading_path,
            hashlib.sha256(chunk.chunk_text.encode("utf-8")).hexdigest(),
        )
        reusable.setdefault(key, []).append(chunk)
    for heading, text in build_note_chunks(note):
        chunk_hash = hashlib.sha256(text.encode("utf-8")).hexdigest()
        key = (heading, chunk_hash)
        candidates = reusable.get(key)
        chunk = candidates.pop(0) if candidates else KnowledgeChunk(
            user_id=note.user_id,
            note_id=note.id,
            heading_path=heading,
            chunk_text=text,
            updated_at=now,
        )
        chunk.content_hash = chunk_hash
        session.add(chunk)
    for leftovers in reusable.values():
        for chunk in leftovers:
            session.delete(chunk)
    summary, topics, keywords = _fallback_card(note)
    if card is None:
        card = KnowledgeCard(
            user_id=note.user_id,
            note_id=note.id,
            title=note.title,
            summary=summary,
            topics_json=dumps_json(topics),
            keywords_json=dumps_json(keywords),
            status="fallback",
            source_hash=content_hash,
            updated_at=now,
        )
    elif same_knowledge_content:
        card.title = note.title
        if card.status == "fallback":
            summary, topics, keywords = _fallback_card(note)
            card.summary = summary
            card.topics_json = dumps_json(topics)
            card.keywords_json = dumps_json(keywords)
        card.source_hash = content_hash
        card.updated_at = now
        session.add(card)
    else:
        card.title = note.title
        card.summary = summary
        card.topics_json = dumps_json(topics)
        card.keywords_json = dumps_json(keywords)
        card.source_hash = content_hash
        card.status = "fallback"
        card.error_message = None
        card.updated_at = now
    session.add(card)
    session.flush()
    return card


def add_note_revision(session: Session, note: Note, source: str = "manual") -> NoteRevision:
    revision = NoteRevision(
        user_id=note.user_id,
        note_id=note.id,
        title=note.title,
        content_html=note.content_html,
        plain_text=note.plain_text,
        source=source[:32],
    )
    session.add(revision)
    session.flush()
    return revision


def read_note(note: Note, card: KnowledgeCard | None = None) -> NoteRead:
    tags = [str(item) for item in loads_json(note.tags_json, []) if isinstance(item, str)]
    return NoteRead(
        id=note.id,
        title=note.title,
        content_html=note.content_html,
        plain_text=note.plain_text,
        tags=tags,
        group_id=note.group_id,
        linked_event_id=note.linked_event_id,
        pinned=note.pinned,
        knowledge_enabled=note.knowledge_enabled,
        knowledge_status=card.status if card else "disabled",
        knowledge_summary=card.summary if card else "",
        created_at=ensure_aware(note.created_at),
        updated_at=ensure_aware(note.updated_at),
    )


def read_card(card: KnowledgeCard, note: Note) -> KnowledgeCardRead:
    return KnowledgeCardRead(
        id=card.id,
        note_id=note.id,
        note_title=note.title,
        summary=card.summary,
        topics=[str(item) for item in loads_json(card.topics_json, []) if isinstance(item, str)],
        keywords=[str(item) for item in loads_json(card.keywords_json, []) if isinstance(item, str)],
        status=card.status,
        updated_at=ensure_aware(card.updated_at),
    )


def knowledge_overview(session: Session, user_id: str) -> KnowledgeOverviewRead:
    note_rows = list(
        session.exec(
            select(Note.id, Note.title, Note.knowledge_enabled, Note.updated_at).where(
                Note.user_id == user_id,
                Note.deleted_at == None,  # noqa: E711
            )
        ).all()
    )
    note_map = {note.id: note for note in note_rows}
    cards = list(
        session.exec(select(KnowledgeCard).where(KnowledgeCard.user_id == user_id)).all()
    )
    valid_cards = [card for card in cards if card.note_id in note_map and note_map[card.note_id].knowledge_enabled]
    chunk_count = int(
        session.exec(
            select(func.count())
            .select_from(KnowledgeChunk)
            .where(KnowledgeChunk.user_id == user_id)
        ).one()
    )
    topic_counts: Counter[str] = Counter()
    card_reads: list[KnowledgeCardRead] = []
    for card in sorted(valid_cards, key=lambda item: ensure_aware(item.updated_at), reverse=True):
        note = note_map[card.note_id]
        card_reads.append(read_card(card, note))
        for topic in loads_json(card.topics_json, []):
            if isinstance(topic, str) and topic.strip():
                topic_counts[topic.strip()] += 1
    return KnowledgeOverviewRead(
        note_count=sum(1 for note in note_rows if note.knowledge_enabled),
        chunk_count=chunk_count,
        topic_count=len(topic_counts),
        topics=[{"name": name, "count": count} for name, count in topic_counts.most_common(24)],
        cards=card_reads[:100],
    )


def _query_terms(query: str) -> list[str]:
    normalized = query.casefold().strip()
    terms: list[str] = []
    for run in re.findall(r"[\u4e00-\u9fff]+", normalized):
        if len(run) <= 2:
            terms.append(run)
        else:
            terms.extend(run[index : index + 2] for index in range(len(run) - 1))
    terms.extend(re.findall(r"[a-z0-9][a-z0-9_-]{1,}", normalized))
    return list(dict.fromkeys(term for term in terms if term))[:24]


def _lexical_score(query: str, terms: list[str], text: str) -> float:
    haystack = text.casefold()
    score = 0.0
    if query.casefold() in haystack:
        score += 8.0
    for term in terms:
        count = haystack.count(term)
        if count:
            score += 1.0 + math.log1p(count)
    return score


def _cosine(left: list[float], right: list[float]) -> float:
    if not left or len(left) != len(right):
        return 0.0
    dot = sum(a * b for a, b in zip(left, right))
    left_norm = math.sqrt(sum(a * a for a in left))
    right_norm = math.sqrt(sum(b * b for b in right))
    if not left_norm or not right_norm:
        return 0.0
    return dot / (left_norm * right_norm)


async def _embed_texts(
    profile: Any,
    model: str,
    texts: list[str],
    *,
    operation_id: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> list[list[float]]:
    if not model or not profile or not profile.api_key or not texts:
        return []
    response_json = await post_embedding_request(
        profile,
        {"model": model, "input": texts},
        client=client or get_http_client(),
        feature="knowledge_embedding",
        operation_id=operation_id,
    )
    rows = sorted(response_json.get("data") or [], key=lambda row: row.get("index", 0))
    vectors = [row.get("embedding") for row in rows]
    if len(vectors) != len(texts) or not all(isinstance(vector, list) and vector for vector in vectors):
        return []
    return [[float(value) for value in vector] for vector in vectors]


def _embedding_profile(session: Session, user_id: str) -> tuple[Any | None, str]:
    settings = get_settings()
    profile = get_default_profile(session, user_id)
    if not profile:
        return None, ""
    model = settings.knowledge_embedding_model.strip() or (profile.embedding_model_id or "").strip()
    return profile, model


async def _generate_card_with_model(
    profile: Any,
    note: Note,
    card: KnowledgeCard,
    *,
    client: httpx.AsyncClient | None = None,
) -> None:
    if not profile or not profile.api_key or not profile.supports_text:
        return
    prompt = (
        "请把下面这篇个人笔记提炼成 JSON，不要输出代码块或额外文字。"
        '格式：{"summary":"不超过160字的摘要","topics":["2到4个主题"],"keywords":["3到8个关键词"]}。'
        "只依据笔记内容，不要编造。\n\n"
        f"标题：{note.title}\n正文：{note.plain_text[:6000]}"
    )
    response_json = await post_chat_completion(
        profile,
        {
            "model": profile.model_id,
            "messages": [
                {"role": "system", "content": "你是严谨的个人知识库整理助手，只输出合法 JSON。"},
                {"role": "user", "content": prompt},
            ],
            "temperature": 0.1,
            "max_tokens": 700,
        },
        client=client or get_http_client(),
        feature="knowledge_refine",
        operation_id=f"knowledge:{note.id}",
    )
    raw = response_json["choices"][0]["message"]["content"]
    if isinstance(raw, list):
        raw = "".join(str(item.get("text") or "") for item in raw if isinstance(item, dict))
    start, end = raw.find("{"), raw.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("模型未返回知识卡片 JSON")
    parsed = json.loads(raw[start : end + 1])
    summary = str(parsed.get("summary") or "").strip()[:400]
    topics = [str(item).strip()[:40] for item in parsed.get("topics") or [] if str(item).strip()][:6]
    keywords = [str(item).strip()[:40] for item in parsed.get("keywords") or [] if str(item).strip()][:12]
    if not summary:
        raise ValueError("模型返回的摘要为空")
    card.summary = summary
    card.topics_json = dumps_json(topics or ["未分类"])
    card.keywords_json = dumps_json(keywords)
    card.source_hash = hashlib.sha256(
        f"{note.title}\n{note.plain_text}".encode("utf-8")
    ).hexdigest()
    card.status = "ready"
    card.error_message = None
    card.updated_at = utc_now()


def _load_note_refresh_context(
    note_id: str,
    user_id: str,
    force: bool,
) -> dict[str, Any] | None:
    from app.db import engine

    with Session(engine, expire_on_commit=False) as session:
        user = session.get(User, user_id)
        if not user or (not force and not user.knowledge_auto_refine):
            return None
        profile = get_default_profile(session, user_id)
        if not profile or not profile.api_key or not profile.supports_text:
            return None
        note = session.get(Note, note_id)
        if not note or note.user_id != user_id or note.deleted_at or not note.knowledge_enabled:
            return None
        card = session.exec(select(KnowledgeCard).where(KnowledgeCard.note_id == note.id)).first()
        if not card:
            card = refresh_note_knowledge_index(session, note)
            if not card:
                return None
            session.commit()
        content_hash = hashlib.sha256(
            f"{note.title}\n{note.plain_text}".encode("utf-8")
        ).hexdigest()
        embed_profile, embed_model = _embedding_profile(session, user_id)
        chunks = list(session.exec(select(KnowledgeChunk).where(KnowledgeChunk.note_id == note.id)).all())
        return {
            "profile": profile,
            "embed_profile": embed_profile,
            "embed_model": embed_model,
            "note": note,
            "card": card,
            "content_hash": content_hash,
            "missing_chunks": [chunk for chunk in chunks if not chunk.embedding_json],
            "need_card": force or not (card.status == "ready" and card.source_hash == content_hash),
        }


def _save_chunk_embeddings(items: list[tuple[str, str]]) -> None:
    if not items:
        return
    from app.db import engine

    with Session(engine) as session:
        for chunk_id, vector_json in items:
            chunk = session.get(KnowledgeChunk, chunk_id)
            if not chunk:
                continue
            chunk.embedding_json = vector_json
            chunk.updated_at = utc_now()
            session.add(chunk)
        session.commit()


def _save_knowledge_card_fields(card_id: str, fields: dict[str, Any]) -> None:
    from app.db import engine

    with Session(engine) as session:
        card = session.get(KnowledgeCard, card_id)
        if not card:
            return
        for key, value in fields.items():
            setattr(card, key, value)
        session.add(card)
        session.commit()


async def refresh_note_knowledge_with_ai(
    note_id: str,
    user_id: str,
    *,
    force: bool = False,
) -> None:
    context = await asyncio.to_thread(
        _load_note_refresh_context,
        note_id,
        user_id,
        force,
    )
    if context is None:
        return
    note = context["note"]
    card = context["card"]
    profile = context["profile"]
    embed_profile = context["embed_profile"]
    embed_model = context["embed_model"]
    content_hash = context["content_hash"]
    missing_embeddings = context["missing_chunks"]
    try:
        async with httpx.AsyncClient() as client:
            if embed_profile and embed_model and missing_embeddings:
                try:
                    vectors = await _embed_texts(
                        embed_profile,
                        embed_model,
                        [chunk.chunk_text for chunk in missing_embeddings],
                        operation_id=f"knowledge:{note.id}:{content_hash[:12]}",
                        client=client,
                    )
                    if len(vectors) == len(missing_embeddings):
                        items = [
                            (chunk.id, json.dumps(vector, separators=(",", ":")))
                            for chunk, vector in zip(missing_embeddings, vectors)
                        ]
                        await asyncio.to_thread(_save_chunk_embeddings, items)
                except Exception:
                    pass
            if context["need_card"]:
                await _generate_card_with_model(
                    profile,
                    note,
                    card,
                    client=client,
                )
                await asyncio.to_thread(
                    _save_knowledge_card_fields,
                    card.id,
                    {
                        "summary": card.summary,
                        "topics_json": card.topics_json,
                        "keywords_json": card.keywords_json,
                        "source_hash": card.source_hash,
                        "status": card.status,
                        "error_message": card.error_message,
                        "updated_at": card.updated_at,
                    },
                )
    except Exception as exc:
        await asyncio.to_thread(
            _save_knowledge_card_fields,
            card.id,
            {
                "status": "fallback",
                "error_message": str(exc)[:500],
                "updated_at": utc_now(),
            },
        )


def schedule_note_knowledge_refresh(
    note_id: str,
    user_id: str,
    *,
    force: bool = False,
) -> None:
    generation = _knowledge_refresh_generations.get(note_id, 0) + 1
    _knowledge_refresh_generations[note_id] = generation
    previous = _knowledge_refresh_timers.pop(note_id, None)
    if previous is not None:
        previous.cancel()

    def delayed_refresh() -> None:
        if _knowledge_refresh_generations.get(note_id) != generation:
            return
        try:
            asyncio.run(refresh_note_knowledge_with_ai(note_id, user_id, force=force))
        except Exception:
            pass
        finally:
            if _knowledge_refresh_timers.get(note_id) is timer:
                _knowledge_refresh_timers.pop(note_id, None)

    timer = threading.Timer(
        0 if force else KNOWLEDGE_REFINE_DEBOUNCE_SECONDS,
        delayed_refresh,
    )
    timer.daemon = True
    _knowledge_refresh_timers[note_id] = timer
    timer.start()


async def search_knowledge(
    session: Session,
    user_id: str,
    query: str,
    limit: int = 12,
    *,
    snippet_limit: int = 240,
) -> KnowledgeSearchRead:
    clean_query = query.strip()[:300]
    snippet_limit = max(120, min(snippet_limit, 2000))
    if not clean_query:
        return KnowledgeSearchRead(query="", hits=[])

    def load_and_score() -> tuple[
        dict[str, Any],
        list[KnowledgeChunk],
        list[str],
        list[tuple[float, KnowledgeChunk]],
    ]:
        note_rows = session.exec(
            select(Note.id, Note.title, Note.updated_at).where(
                Note.user_id == user_id,
                Note.deleted_at == None,  # noqa: E711
                Note.knowledge_enabled == True,  # noqa: E712
            )
        ).all()
        notes = {row.id: row for row in note_rows}
        chunks = list(
            session.exec(
                select(KnowledgeChunk)
                .join(Note, KnowledgeChunk.note_id == Note.id)
                .where(
                    KnowledgeChunk.user_id == user_id,
                    Note.deleted_at == None,  # noqa: E711
                    Note.knowledge_enabled == True,  # noqa: E712
                )
                .order_by(col(KnowledgeChunk.updated_at).desc())
                .limit(KNOWLEDGE_SEARCH_MAX_CHUNKS)
            ).all()
        )
        terms = _query_terms(clean_query)
        lexical_rows: list[tuple[float, KnowledgeChunk]] = []
        for chunk in chunks:
            note = notes[chunk.note_id]
            haystack = f"{note.title} {chunk.heading_path} {chunk.chunk_text}"
            score = _lexical_score(clean_query, terms, haystack)
            if score > 0:
                lexical_rows.append((score, chunk))
        lexical_rows.sort(key=lambda item: item[0], reverse=True)
        return notes, chunks, terms, lexical_rows

    notes, chunks, terms, lexical_rows = await run_in_session_thread(session, load_and_score)
    if not chunks:
        return KnowledgeSearchRead(query=clean_query, hits=[])

    vector_scores: dict[str, float] = {}
    if any(chunk.embedding_json for chunk in chunks):
        try:
            profile, model = await run_in_session_thread(
                session,
                _embedding_profile,
                session,
                user_id,
            )
            if profile and model:
                query_vector = (await _embed_texts(profile, model, [clean_query]))[0]
                vector_scores = await asyncio.to_thread(
                    _vector_scores_for_chunks,
                    chunks,
                    query_vector,
                )
        except Exception:
            vector_scores = {}

    hits = await asyncio.to_thread(
        _build_knowledge_hits,
        notes,
        chunks,
        terms,
        lexical_rows,
        vector_scores,
        limit,
        snippet_limit,
    )
    return KnowledgeSearchRead(query=clean_query, hits=hits)


def _vector_scores_for_chunks(
    chunks: list[KnowledgeChunk],
    query_vector: list[float],
) -> dict[str, float]:
    scores: dict[str, float] = {}
    for chunk in chunks:
        if not chunk.embedding_json:
            continue
        try:
            vector = json.loads(chunk.embedding_json)
        except Exception:
            continue
        scores[chunk.id] = _cosine(query_vector, vector)
    return scores


def _build_knowledge_hits(
    notes: dict[str, Any],
    chunks: list[KnowledgeChunk],
    terms: list[str],
    lexical_rows: list[tuple[float, KnowledgeChunk]],
    vector_scores: dict[str, float],
    limit: int,
    snippet_limit: int,
) -> list[KnowledgeSearchHit]:
    combined: dict[str, float] = {}
    for rank, (score, chunk) in enumerate(lexical_rows[:80], start=1):
        combined[chunk.id] = combined.get(chunk.id, 0.0) + 1.0 / (50 + rank)
    if vector_scores:
        for rank, (chunk_id, _) in enumerate(
            sorted(vector_scores.items(), key=lambda item: item[1], reverse=True)[:80], start=1
        ):
            combined[chunk_id] = combined.get(chunk_id, 0.0) + 1.0 / (50 + rank)
    if not combined:
        return []
    chunk_map = {chunk.id: chunk for chunk in chunks}
    hits: list[KnowledgeSearchHit] = []
    for chunk_id, score in sorted(combined.items(), key=lambda item: item[1], reverse=True)[:limit]:
        chunk = chunk_map[chunk_id]
        note = notes[chunk.note_id]
        snippet = chunk.chunk_text
        if len(snippet) > snippet_limit:
            lower_text = snippet.casefold()
            positions = [lower_text.find(term) for term in terms if lower_text.find(term) >= 0]
            center = min(positions) if positions else 0
            start = max(0, center - 70)
            snippet = snippet[start : start + snippet_limit]
        hits.append(
            KnowledgeSearchHit(
                note_id=note.id,
                note_title=note.title,
                heading_path=chunk.heading_path,
                snippet=snippet,
                score=round(score, 6),
                updated_at=ensure_aware(note.updated_at),
            )
        )
    return hits
