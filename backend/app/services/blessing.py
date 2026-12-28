import hashlib
import logging
from typing import Any

from app.models import ModelProfile
from app.schemas import BlessingGenerateRequest
from app.services.ai_usage import AIQuotaExceededError, post_chat_completion
from app.services.http_client import get_http_client

logger = logging.getLogger(__name__)

STYLE_LABELS = {
    "warm": "温馨走心，真诚自然，像发自内心的话",
    "formal": "正式得体，礼貌大方，适合长辈、老师、领导或正式场合",
    "lively": "活泼俏皮，轻快有元气，带一点可爱的网感但不油腻",
    "literary": "文艺诗意，意象优美，文字有画面感和余韵",
    "humorous": "幽默风趣，轻松有梗但不过分玩笑、不带冒犯",
    "classic": "典雅古风，化用传统祝福语与诗词意境，文雅含蓄",
}

STYLE_TEMPLATES = {
    "warm": "愿你眼里有光、心中有暖，所有期待都开花结果",
    "formal": "恭祝顺遂安康、诸事圆满，阖家幸福、万事胜意",
    "lively": "祝你快乐加倍、好运爆棚，想要的全部都能拥有",
    "literary": "愿你山河入怀、清风相伴，日子有诗，岁月有光",
    "humorous": "祝你快乐没有上限、烦恼统统下线，好运一路狂飙",
    "classic": "愿岁并谢，与友长兮；顺颂时祺，百事从欢",
}

FESTIVAL_CORE: dict[str, str] = {
    "春节": "新春快乐，万象更新，愿新岁平安喜乐、诸事顺遂、阖家团圆",
    "除夕": "除夕快乐，辞旧迎新，愿今夜灯火可亲、家人围坐、岁岁平安",
    "元宵节": "元宵喜乐，愿花好月圆人团圆，日子像元宵一样甜甜蜜蜜",
    "清明节": "清明时节，愿春风送暖、山河清明，追思故人亦珍惜当下好春光",
    "端午节": "端午安康，愿粽叶飘香带来好运，平安顺遂常伴左右",
    "七夕节": "七夕快乐，愿所爱之人常相伴，岁岁年年皆有情意相通",
    "中秋节": "中秋快乐，愿月圆人圆事事圆，千里共婵娟、家家有欢笑",
    "重阳节": "重阳安康，愿登高望远心怀敞亮，长辈康健、福寿绵长",
    "教师节": "教师节快乐，感谢一路悉心教导与点亮前路，愿桃李芬芳、身体康健",
    "国庆节": "国庆快乐，愿山河锦绣、国泰民安，也祝你假期自在、笑口常开",
    "元旦": "元旦快乐，新年新起点，愿新的一年万事可期、所行皆坦途",
    "圣诞节": "圣诞快乐，愿圣诞灯火照亮心愿，温暖与惊喜常在",
    "冬至": "冬至安康，愿数九寒冬里有热汤暖胃、有灯火暖心，冬至大如年，人间小团圆",
    "小寒": "小寒安康，岁末天寒，愿你添衣保暖、心有暖阳、岁岁长安",
    "大寒": "大寒安康，寒冬将尽、春色可期，愿保重身体、静候新春",
    "立春": "立春快乐，万物复苏，愿新的四季开局顺利、生机盎然",
    "雨水": "雨水时节，愿春风化雨润万物，日子润物无声、蒸蒸日上",
    "惊蛰": "惊蛰安康，春雷唤醒万物，愿你活力满满、迎接新一季成长",
    "春分": "春分快乐，昼夜均分春色好，愿生活张弛有度、一半诗意一半烟火",
    "谷雨": "谷雨安康，雨生百谷，愿所有努力都在春天扎根、在夏天拔节",
    "立夏": "立夏快乐，夏木成荫，愿心中有热爱、日子有清风",
    "小满": "小满安康，人生小满胜万全，愿收获渐丰、知足常乐",
    "芒种": "芒种安康，忙有所得、种有所获，愿耕耘皆有回响",
    "夏至": "夏至安康，白昼最长、日光最盛，愿你心怀热忱、清凉常伴",
    "小暑": "小暑安康，盛夏伊始，愿你心静自然凉、闲时有清风",
    "大暑": "大暑安康，酷热当头，愿你注意防暑、心有清凉、诸事从容",
    "立秋": "立秋快乐，一叶知秋，愿暑去凉来、收获满满、心境澄澈",
    "处暑": "处暑安康，暑气渐退，愿清风拂面、烦恼渐消",
    "白露": "白露安康，蒹葭苍苍、白露为霜，愿早晚添衣、秋日胜春朝",
    "秋分": "秋分快乐，平分秋色，愿收获与美好各占一半、日子平衡而丰盛",
    "寒露": "寒露安康，露气渐凉，愿你珍重身体、心怀暖意",
    "霜降": "霜降安康，秋末冬初，愿你柿柿如意、冷暖自知、平安顺遂",
    "立冬": "立冬安康，万物收藏，愿你藏住温暖、积蓄力量、安然入冬",
    "小雪": "小雪安康，初雪将至，愿你三冬温暖、万事胜意",
    "大雪": "大雪安康，瑞雪兆丰年，愿你围炉有暖、前路有光",
}


def _variant_index(seed: str, size: int) -> int:
    digest = hashlib.sha256(seed.encode("utf-8")).hexdigest()
    return int(digest[:8], 16) % size


def _clean_part(value: str, limit: int = 60) -> str:
    return " ".join(str(value or "").split()).strip()[:limit]


def build_local_blessing(req: BlessingGenerateRequest, seed: str = "") -> str:
    name = _clean_part(req.name, 40)
    kind = req.kind
    style_pool = [
        STYLE_TEMPLATES.get(req.style, STYLE_TEMPLATES["warm"]),
        "愿往后的每一天都有小确幸相伴，平安顺遂、自在欢喜",
        "愿你被温柔以待，所盼皆如愿、所行皆坦途",
        "愿快乐常在、烦恼不扰，平凡的日子也闪闪发光",
    ]
    extra_pool = [
        "感谢你一直认真生活、温柔待人，这些美好也终会回到你身上。",
        "愿接下来的日子里，有惊喜、有期待，也有踏实安稳的小幸福。",
        "愿这一年所有的奔赴都有意义，所有的热爱都不被辜负。",
        "生活明朗，万物可爱，愿你在自己的节奏里闪闪发光。",
    ]
    seed_text = f"{req.kind}|{name}|{req.style}|{req.length}|{req.recipient}|{req.recipient_role}|{req.hobbies}|{req.memories}|{seed}"
    style_line = style_pool[_variant_index(seed_text + ":a", len(style_pool))]
    extra_line = extra_pool[_variant_index(seed_text + ":b", len(extra_pool))]

    recipient_name = _clean_part(req.recipient, 30)
    salutation = recipient_name or (name if kind == "birthday" else ("亲爱的你" if kind == "anniversary" else ""))
    role = _clean_part(req.recipient_role, 20)
    if not recipient_name and role:
        salutation = f"尊敬的{role}" if req.style == "formal" else f"亲爱的{role}"

    detail_bits: list[str] = []
    if _clean_part(req.hobbies, 40):
        detail_bits.append(f"愿你对{_clean_part(req.hobbies, 40)}的热爱一直滚烫")
    if _clean_part(req.traits, 40):
        detail_bits.append(f"也愿你一直保有{_clean_part(req.traits, 40)}的可爱模样")
    if _clean_part(req.memories, 60):
        detail_bits.append(f"想起{_clean_part(req.memories, 60)}，心里就觉得格外温暖")

    if kind == "birthday":
        head = f"{salutation}，生日快乐！" if salutation else f"{name}生日快乐！"
        milestone = f"{req.age} 岁的你" if req.age else "新的一岁的你"
        core = f"愿{milestone}眼里有光、心中有梦，想要的礼物都能收到，想见的人都能见到。"
        wishes = f"{style_line}，{extra_line}"
        short_tail = f"愿{milestone}所求皆如愿、岁岁常欢愉！"
    elif kind == "anniversary":
        head = f"{salutation}，{name}快乐！" if salutation else f"{name}快乐！"
        milestone = f"已经相伴走过 {req.elapsed_days} 天的时光，" if req.elapsed_days else "一路走来的点点滴滴都值得珍藏，"
        core = f"{milestone}感谢每一次陪伴与理解，愿往后的日子依然并肩同行、温暖如初。"
        wishes = f"{style_line}，{extra_line}"
        short_tail = "愿岁岁常相伴、年年皆胜意！"
    else:
        festival_wish = FESTIVAL_CORE.get(name, f"{name}快乐，愿美好如约而至、幸福常伴左右")
        prefix = f"{salutation}，" if salutation else ""
        head = f"{prefix}{festival_wish}！"
        core = f"值此{name}之际，{style_line}。"
        wishes = extra_line
        short_tail = f"{festival_wish.split('，')[0]}，{style_line}！"

    parts: list[str] = [head, core]
    if detail_bits and req.length in {"medium", "long"}:
        parts.append("；".join(detail_bits[: 1 if req.length == "medium" else 3]) + "。")
    parts.append(wishes)

    if req.length == "short":
        text = f"{head}{short_tail}"
    elif req.length == "long":
        text = "".join(parts) + f"愿清风与暖阳一路相随，把最真挚的祝福送给最重要的你。{STYLE_TEMPLATES.get(req.style, STYLE_TEMPLATES['warm'])}。"
    else:
        text = "".join(parts)

    if req.emoji:
        if kind == "birthday":
            first, last = "🎂", "🎉"
        elif kind == "anniversary":
            first, last = "💕", "✨"
        elif name in {"春节", "除夕", "元宵节", "中秋节", "冬至"}:
            first, last = "🏮", "🌕"
        else:
            first, last = "✨", "🌿"
        text = f"{first} {text} {last}"
    return text[:480]


def _build_prompt(req: BlessingGenerateRequest) -> str:
    kind_label = {"birthday": "生日祝福", "anniversary": "纪念日祝福", "holiday": "节日/节气祝福"}[req.kind]
    length_rule = {
        "short": "字数严格控制在 25～45 字左右（短句、精炼、适合微信直接发送）",
        "medium": "字数严格控制在 65～95 字左右（有称呼、有具体祝愿、读起来顺口）",
        "long": "字数严格控制在 125～175 字左右（内容饱满但不啰嗦、层次分明）",
    }[req.length]
    style_rule = STYLE_LABELS.get(req.style, STYLE_LABELS["warm"])

    lines = [
        f"请写一条高质量的{kind_label}文案。",
        f"- 主题名称：{req.name}",
    ]
    if req.date_label:
        lines.append(f"- 日期信息：{req.date_label}")
    if req.kind == "birthday" and req.age:
        lines.append(f"- 对方今年：{req.age} 岁（可自然融入，不要生硬）")
    if req.kind == "anniversary":
        if req.years:
            lines.append(f"- 纪念年份：第 {req.years} 年/周年")
        if req.elapsed_days is not None and req.elapsed_days > 0:
            lines.append(f"- 已相伴天数：{req.elapsed_days} 天")
    if req.notes:
        lines.append(f"- 记录中的备注线索：{req.notes[:200]}")
    if req.recipient:
        lines.append(f"- 收祝福的人称呼：{req.recipient}（开头请自然称呼对方）")
    elif req.kind == "birthday":
        lines.append(f"- 寿星名字：{req.name}（祝福写给寿星本人，开头可自然带上对方名字，如“{req.name}，生日快乐！”）")
    if req.recipient_role:
        lines.append(f"- 与对方的关系/对方身份：{req.recipient_role}")
    if req.traits:
        lines.append(f"- 对方性格特点：{req.traits}")
    if req.hobbies:
        lines.append(f"- 对方兴趣爱好：{req.hobbies}（至少自然融入其中一点）")
    if req.memories:
        lines.append(f"- 共同回忆/特别想说的事：{req.memories}（请巧妙融入，让文案有专属感，不要照搬流水账）")
    lines.extend([
        f"- 风格要求：{style_rule}",
        f"- 字数要求：{length_rule}",
        f"- 表情符号：{'可以恰当加入 2～4 个贴合氛围的 emoji，放在句首或句尾，不要堆砌' if req.emoji else '完全不要使用任何 emoji 或颜文字'}",
    ])
    if req.previous_text:
        lines.append(f"- 这是上一版文案，请务必换一个全新的切入角度和句式，不要重复上一版的句子：{req.previous_text}")
    lines.append("写作心法：得体的祝福=对的称呼+一句真诚祝愿+一件与对方有关的具体的事。避免空洞套话堆砌，不要写祝福语说明或标题，直接输出祝福正文本身，不要加引号或“祝福语：”前缀。")
    return "\n".join(lines)


def _extract_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(str(item.get("text", "")) for item in content if isinstance(item, dict))
    return str(content or "")


def _clean_ai_output(raw: str) -> str:
    text = raw.strip().strip('"“”').strip()
    for prefix in ("祝福语：", "祝福语:", "文案：", "文案:"):
        if text.startswith(prefix):
            text = text[len(prefix):].strip()
    if len(text) > 480:
        text = text[:480].rstrip("，、； ") + "。"
    return text


async def generate_blessing_text(
    profile: ModelProfile | None,
    req: BlessingGenerateRequest,
) -> tuple[str, str]:
    fallback = build_local_blessing(req, seed=req.previous_text)
    if not profile or not profile.api_key or not profile.supports_text:
        return fallback, "template"

    max_tokens = 320 if req.length == "short" else 560 if req.length == "medium" else 800
    payload: dict[str, Any] = {
        "model": profile.model_id,
        "messages": [
            {
                "role": "system",
                "content": "你是一位文笔细腻、懂人情世故的中文祝福语撰稿人。根据不同节日、生日、纪念日的主题与人物关系写出真诚不套路的祝福语，只输出祝福正文。",
            },
            {"role": "user", "content": _build_prompt(req)},
        ],
        "temperature": 0.9,
        "max_tokens": max_tokens,
    }
    try:
        response_json = await post_chat_completion(
            profile,
            payload,
            client=get_http_client(),
            feature="blessing_generate",
            operation_id=f"blessing:{req.kind}:{req.name}",
        )
        raw = _extract_text(response_json["choices"][0]["message"].get("content"))
        cleaned = _clean_ai_output(raw)
        if len(cleaned) < 8:
            return fallback, "template"
        return cleaned, "ai"
    except AIQuotaExceededError:
        logger.info("AI quota exhausted for blessing, falling back to curated template")
        return fallback, "template"
    except Exception:
        logger.exception("Blessing AI generation failed, using curated template")
        return fallback, "template"
