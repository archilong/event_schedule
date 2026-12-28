import hashlib
import logging
from typing import Any

from app.models import ModelProfile
from app.schemas import BlessingGenerateRequest
from app.services.ai_usage import AIQuotaExceededError, post_chat_completion
from app.services.http_client import get_http_client

logger = logging.getLogger(__name__)

STYLE_LABELS = {
    "warm": "像平时关系不错的人说话，温和、真诚、带点惦记对方的感觉",
    "formal": "礼貌得体但不端着，像发给老师、领导、长辈的微信，客气里有人情味",
    "lively": "像好朋友日常发消息，口语化、有梗、有元气，可以带一点调侃",
    "literary": "干净有画面感，像认真想出来的一句短诗，不堆砌辞藻、不故作深沉",
    "humorous": "熟人之间开玩笑的口吻，轻松幽默、自嘲式调侃，但有分寸不冒犯",
    "classic": "简短含蓄的传统书面祝福，一两句古雅短句即可，别写成公文",
}

# 人话祝福语 Skill：专门消除大模型常见的 AI 腔与套话堆砌。
HUMAN_BLESSING_SKILL = """【人话祝福语写作 Skill —— 必须严格遵守】
你要写的不是贺卡厂商模板，而是一个真实的人会用微信发给朋友、家人、老师或同事的消息。

1. 绝对黑名单（严禁出现以下任何词或近义套话）：
   “愿你眼里有光”“心中有梦”“所求皆如愿”“所行皆坦途”“万事可期”“万事胜意”“岁岁常欢愉”“年年皆胜意”“未来可期”“前程似锦”“岁月静好”“星河滚烫”“人间值得”“清风明月”“山河入怀”“岁月有光”“眼里有星辰大海”“不负韶华”“乘风破浪”“披荆斩棘”“所有美好如约而至”“所有期待都开花结果”“幸福常伴左右”“福气满满”“心想事成万事如意”（连续四字祝福连珠炮）“恭祝”“敬祝”“谨祝”。

2. 禁止的 AI 写作习惯：
   - 不要连续排比（不要“愿你……，愿你……，愿你……”三段式）。
   - 不要“值此……之际”“在这个特别的日子里”“时光荏苒”“岁月如梭”这种开场白。
   - 不要空洞的宏大祝愿（健康平安、事业顺利、阖家幸福一起罗列）。
   - 不要总结升华句（不要结尾来一句“总之愿你……”或“这就是最好的……”）。
   - 不要解释自己在写祝福语，不要加标题、前缀或引号。

3. 真人的写法公式（自然融合，不必每点都有）：
   - 开头像真人打招呼或直接叫称呼（如“老王”“林老师”“妈”“阿杰！”），别用“亲爱的XX，生日快乐！”模板腔，除非对方确实是亲密恋人或家人。
   - 中间放一件具体的、只属于你们的小事：对方最近的近况、爱好、性格细节，或者共同经历过的一段回忆（如“又想起你上次熬夜帮我改方案”“知道你最近项目忙”）。不要硬塞“兴趣爱好是XX”的说明句式。
   - 祝愿落到生活小事上：吃顿好的、睡个好觉、少加点班、别太累了、工资涨点、考试一次过、旅行顺利、少生病、天天有觉睡。
   - 允许口语词和短句：如“说真的”“挺好”“别太累”“多吃点”“回头约”“一定”“搞定”。
   - 句子长短错落，允许一句话说完，不要整齐对仗。

4. 按关系调整分寸：
   - 朋友/闺蜜/同学：随意、直接、可吐槽可打趣，像发微信语音转文字那样自然。
   - 恋人/伴侣：亲昵、具体、带点撒娇或依赖，写两个人之间的事，不喊宏大口号。
   - 长辈/亲戚：朴实关心身体和吃饭起居（“身体硬朗”“别舍不得吃穿”“有空回去看您”），少玩网络梗。
   - 老师：真诚感谢具体的一件事（讲课、答疑、鼓励），祝注意休息、少操劳，别只喊“桃李满天下”。
   - 领导/客户/正式场合：礼貌干净、一句感谢一句祝愿即可，不谄媚、不堆砌公文词。
   - 群体（如“课题组同学”“家人群”）：像群里发消息，热闹接地气。

5. 风格仍然要服从，但风格是语气而不是套话：
   - 温馨走心=真诚说人话；正式得体=客气有分寸；活泼俏皮=轻快口语；文艺诗意=简短有画面但不玄乎；幽默风趣=熟人式吐槽；典雅古风=简短古雅一两句。

6. 字数档位对应真人发消息的长度：
   - 字少：就一句或两句话，像随手发的一句祝福，别硬凑字数。
   - 中等：一个短段落，称呼+具体事+祝愿，读完 5 秒左右。
   - 字多：2 个自然小段（用换行分隔），多讲一点具体的事或心里话，像认真发的一条长消息，仍然不要写成小作文或演讲稿。

7. 参考正反例（体会语气，禁止照抄句子）：
   - 反例（AI 腔）：「愿你眼里有光、心中有梦，所求皆如愿，所行皆坦途，岁岁常欢愉，年年皆胜意！」
   - 正例（朋友生日·活泼）：「生日快乐老林！新的一岁希望你加班越来越少，周末想睡几点睡几点。上次说好去爬的山，今年别再鸽我了啊😂」
   - 正例（老师生日·得体）：「王老师生日快乐！一直记得您上学期末熬夜帮我们改论文，特别感谢。祝您新的一岁身体健健康康，少操点心，每天都有空喝口热茶。」
   - 正例（在一起纪念日·温馨）：「在一起三年啦。感觉最明显的是，现在回家看到你在，心里就特别踏实。谢谢你总包容我丢三落四的毛病，以后也继续多多关照～」
   - 正例（冬至·朋友）：「冬至快乐！今天记得吃饺子，别一个人凑合点外卖。天冷多穿点，周末出来吃火锅暖和暖和。」"""

GENERIC_BLESSING_RULES = """【通用祝福模式 —— 未选择人物定制时必须严格遵守】
这次写一条通用祝福，适合任何人收到、也可以直接转发给任何人，不针对某个特定个人或小圈子。

1. 禁止特定称呼与指向：
   - 开头不要带人名、昵称或身份称呼（不要“老王”“小林”“亲爱的XX”“妈”“老师”等），直接说“生日快乐”“纪念日快乐”“XX快乐”或“祝你/愿”。
   - 不要写“你们”“咱俩”“咱们”“我和你”“一直在我身边”“谢谢你一直陪伴”“还记得我们那次”等指向特定双方关系的句子。
   - 不要假设对方是恋人、伴侣、朋友、同事、师生或亲属，不要写恋爱承诺、相伴相守、感谢教导、共同回忆。

2. 禁止个人化信息：
   - 不要把主题名称当作收祝福人的名字写进正文（主题名称只用来判断生日/纪念日/节日主题）。
   - 不要写对方年龄、第几周年、已相伴多少天，也不要提对方性格、爱好、职业或备注里的私人细节。

3. 怎么写好通用祝福（自然、像人话，不要公文腔）：
   - 生日：祝生日快乐、新的一岁顺心自在、吃好睡好、少点烦恼多点开心。可以自然用“你”，但语气对陌生人或普通朋友也成立。
   - 纪念日：纪念日不一定只指恋爱纪念日，不要默认写成情侣情话。围绕“值得纪念的一天、把日子过得有滋有味、未来顺顺利利”来祝愿即可，通用又真诚。
   - 节日/节气：贴合当天节令与习俗（比如冬至吃热乎的、中秋团圆赏月、春节迎新），祝节日快乐、平安舒心，适合发给任何人。
   - 仍然遵守下面的【人话祝福语写作 Skill】里的黑名单和去 AI 腔规则，但忽略 Skill 中要求“写共同回忆、特定称呼、关系分寸”的部分。"""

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


def has_personalization(req: BlessingGenerateRequest) -> bool:
    return any(
        (value or "").strip()
        for value in (
            req.recipient,
            req.recipient_role,
            req.traits,
            req.hobbies,
            req.memories,
        )
    )


GENERIC_BIRTHDAY_POOL: dict[str, list[str]] = {
    "warm": [
        "生日快乐！祝新的一岁平平安安、顺顺利利，日子有滋有味，天天都有小开心。",
        "生日快乐！愿你新的一岁吃得香、睡得好，烦恼少一点，开心多一点，想做的事都有好结果。",
        "生日快乐！又一年新开始，祝你身体健康，心情敞亮，普通的小日子也能过得热气腾腾。",
    ],
    "formal": [
        "生日快乐！祝您新的一岁身体健康、诸事顺遂，生活舒心自在，工作从容有序。",
        "谨祝您生日快乐！愿新一岁平安康健，所忙皆有收获，日常安稳舒心。",
    ],
    "lively": [
        "生日快乐！祝你新的一岁快乐不打折、好运不断线，想吃就吃、想歇就歇，天天都有好心情！",
        "生日快乐！新的一岁祝你钱包鼓鼓、烦恼退退退，每天都有好事发生！",
    ],
    "literary": [
        "生日快乐！新的一岁，愿晨昏有暖意、四季有清欢，日子干净明朗，步步都有新风景。",
        "生日快乐！愿新的一岁如春风入怀，明亮而温柔，平凡的日子也自有诗意。",
    ],
    "humorous": [
        "生日快乐！祝你新的一岁怎么吃都不胖、熬夜也不困，工资悄悄涨、烦恼全跑光！",
        "生日快乐！恭喜你离理想中的生活又近一年，愿你钱包和头发一样，都越来越丰厚！",
    ],
    "classic": [
        "生辰吉乐，顺颂时宜。愿新岁康宁常伴，诸事清安。",
        "诞日之喜，敬颂春祺。愿岁月安然，身心康健，诸事皆顺。",
    ],
}

GENERIC_ANNIVERSARY_POOL: dict[str, list[str]] = {
    "warm": [
        "纪念日快乐！值得纪念的一天，值得好好庆祝。愿往后的日子平安顺心、常有欢喜，把平凡的小日子过得有滋有味。",
        "纪念日快乐！每一个值得记住的日子，都是生活里的小确幸。祝往后的日子顺顺利利、温暖常在，越过越有盼头。",
    ],
    "formal": [
        "值此纪念日，谨致诚挚祝福。愿今后诸事顺遂、稳步向前，事业与生活皆有所成、安宁顺遂。",
        "纪念日快乐！祝今后岁月安澜、行稳致远，每一步都走得踏实而从容。",
    ],
    "lively": [
        "纪念日快乐！这么特别的日子必须好好庆祝一下！祝以后的好日子一个接一个，开心常驻、惊喜不断！",
        "纪念日快乐！又解锁了一个值得纪念的里程碑，愿接下来的每一天都有新收获、新快乐！",
    ],
    "literary": [
        "纪念日快乐！把值得记住的一天折进时光里，愿往后的岁月有风有暖，每一步都走得从容明亮。",
        "纪念日快乐！时光走过一段又一段，愿那些闪光的片段常被记起，未来的日子依然鲜活有光。",
    ],
    "humorous": [
        "纪念日快乐！这么有纪念意义的一天，必须吃点好的庆祝一下！祝你接下来继续顺风顺水、心想事成！",
        "纪念日快乐！日子越过越有奔头，愿你天天都有好心情，纪念日和普通日子一样精彩！",
    ],
    "classic": [
        "佳辰纪念，顺颂时祺。愿岁岁安然，诸事顺遂，来日方长。",
        "斯日堪记，敬颂安康。愿四时清吉，前路可期。",
    ],
}


def _decorate_emoji(kind: str, text: str, emoji: bool) -> str:
    if not emoji:
        return text
    suffix = " 🎂" if kind == "birthday" else " 💕" if kind == "anniversary" else " ✨"
    return f"{text}{suffix}"


def build_generic_local_blessing(req: BlessingGenerateRequest, seed: str = "") -> str:
    seed_base = f"generic|{req.kind}|{req.name}|{req.style}|{req.length}|{seed}"
    kind = req.kind
    if kind == "holiday":
        core = FESTIVAL_CORE.get(req.name)
        if not core:
            core_pool = [
                f"{req.name}快乐！愿这个特别的日子带给你好心情，平平安安、顺顺利利。",
                f"{req.name}到了，祝你节日快乐，忙里偷闲好好放松，日子舒心自在。",
                f"祝你{req.name}快乐！愿好时节带来好运气，身体健康，每天都有小确幸。",
            ]
            core = core_pool[_variant_index(seed_base, len(core_pool))]
        if req.length == "short":
            short_map = {
                "春节": "新春快乐！祝你新的一年平安顺遂、团团圆圆，日子越过越红火！",
                "中秋节": "中秋快乐！愿月圆人安，团团圆圆，假期舒心自在！",
                "冬至": "冬至快乐！记得吃点热乎的饺子或汤圆，天冷了注意保暖，平安顺遂！",
                "端午节": "端午安康！愿粽香带来好运气，假期好好休息，平安顺遂！",
            }
            text = short_map.get(req.name, f"{req.name}快乐！祝你平安顺遂、舒心自在，每天都有好心情！")
        elif req.length == "long":
            text = f"{core}。\n\n节日的好意头，就是图个平安喜乐、心里踏实。愿这段日子有好的风景、好的心情，把日子过得从容又充实。"
        else:
            text = f"{core}。愿你在这个美好的时节里，平安康健、心情舒畅，把日子过得温暖而有滋味。"
        return _decorate_emoji(kind, text, req.emoji)[:480]

    pool = GENERIC_BIRTHDAY_POOL if kind == "birthday" else GENERIC_ANNIVERSARY_POOL
    lines = pool.get(req.style, pool["warm"])
    base = lines[_variant_index(seed_base, len(lines))]
    if req.length == "short":
        short_pool = {
            "birthday": [
                "生日快乐！祝你新的一岁平安顺遂、喜乐常伴，天天都有好心情。",
                "生日快乐！愿新的一岁吃好睡好、少点烦恼、多点开心！",
            ],
            "anniversary": [
                "纪念日快乐！值得纪念的一天，愿往后的日子平安顺遂、常有欢喜。",
                "纪念日快乐！愿每一个值得记住的日子都有好光景，未来顺顺利利。",
            ],
        }[kind]
        text = short_pool[_variant_index(seed_base + "s", len(short_pool))]
    elif req.length == "long":
        extra_pool = {
            "birthday": "\n\n新的一岁不用给自己太大压力，按自己的节奏慢慢来。愿你身边常有善意与温暖，想要的都慢慢实现，每一天都过得踏实又开心。",
            "anniversary": "\n\n值得纪念的日子，也值得把这份好心情延续下去。愿往后的时光不慌不忙、有滋有味，每一步都走得踏实，每一天都有新的期待。",
        }[kind]
        text = base + extra_pool
    else:
        text = base
    return _decorate_emoji(kind, text, req.emoji)[:480]


def build_local_blessing(req: BlessingGenerateRequest, seed: str = "") -> str:
    if not has_personalization(req):
        return build_generic_local_blessing(req, seed=seed)

    name = _clean_part(req.name, 40)
    kind = req.kind
    recipient_name = _clean_part(req.recipient, 30)
    role = _clean_part(req.recipient_role, 20)

    simple_fest = {
        "春节": "新年快乐！祝您和家人身体健康、团团圆圆，新的一年顺顺利利！",
        "中秋节": "中秋快乐！记得吃月饼，有空多陪陪家人，祝您和家里人平平安安、和和美美！",
        "端午节": "端午安康！记得吃粽子，最近天气热了注意身体，有空好好休息。",
        "冬至": "冬至快乐！今天记得吃饺子或汤圆，别凑合。天冷了多穿点，注意保暖！",
        "教师节": "老师节日快乐！谢谢老师一直以来的教导和照顾，祝您身体健康、少操心、每天都有好心情！",
    }
    if kind == "holiday" and name in simple_fest and req.length == "short":
        base = simple_fest[name]
        return (f"{recipient_name}，{base}" if recipient_name else base)[:480]

    tail_pool = [
        "别太累着自己，累了就歇一歇，想吃啥就去吃。",
        "希望你天天睡得好、笑口常开，烦心事都绕道走。",
        "新的一年顺顺利利的，有啥好事别忘了跟我分享。",
        "日子慢慢过，平平安安就挺好，遇到好事记得多犒劳自己。",
    ]
    formal_pool = [
        "祝您身体康健，工作顺心，有空多休息。",
        "祝您平安顺遂，日子过得舒心自在。",
        "感谢您一直以来的关照，祝您身体健康、诸事顺心。",
    ]
    seed_text = f"{req.kind}|{name}|{req.style}|{req.length}|{recipient_name}|{role}|{req.hobbies}|{req.memories}|{seed}"
    pool = formal_pool if req.style == "formal" else tail_pool
    tail_line = pool[_variant_index(seed_text + ":a", len(pool))]

    salutation = recipient_name or (name if kind == "birthday" else (role or ""))

    detail_bits: list[str] = []
    if _clean_part(req.memories, 60):
        detail_bits.append(f"想起{_clean_part(req.memories, 60)}，到现在还觉得挺开心的")
    if _clean_part(req.hobbies, 40):
        detail_bits.append(f"也祝你{_clean_part(req.hobbies, 40)}玩得尽兴、每次都有好心情")

    if kind == "birthday":
        head = f"{salutation}，生日快乐！" if salutation else f"{name}，生日快乐！"
        short_tail = "祝你新的一岁吃嘛嘛香、天天开心，少点烦恼多点惊喜！"
        body = f"又长大一岁啦，今年也辛苦你了。{tail_line}"
        long_extra = f"\n\n{tail_line}以后有什么想做的就大胆去试，身边有朋友给你撑腰。"
    elif kind == "anniversary":
        head = f"{salutation}，{name}快乐！" if salutation and salutation != name else f"{name}快乐！"
        time_text = f"算下来已经一起走过 {req.elapsed_days} 天了，" if req.elapsed_days else ""
        short_tail = "谢谢你一直在我身边，往后的日子也请多关照！"
        body = f"{time_text}回头看这段时间，最开心的就是大事小事都有人分享。谢谢你一直以来的包容和陪伴。"
        long_extra = "\n\n以后也继续一起好好吃饭、好好生活，遇到什么事都一起商量着来。"
    else:
        head = f"{salutation}，{name}快乐！" if salutation else f"{name}快乐！"
        short_tail = f"{name}快乐，祝你这几天好好放松，吃好玩好！"
        body = f"{name}到了，也该好好歇一歇啦。{tail_line}"
        long_extra = f"\n\n趁着{name}的好日子，约上想见的人好好聚一聚。祝你天天都有好心情！"

    if req.length == "short":
        text = f"{head}{short_tail}" if kind != "holiday" or salutation else short_tail
    elif req.length == "long":
        mid = f"{''.join(detail_bits[:3])}" if detail_bits else tail_line
        text = f"{head}{body}{mid}{long_extra}"
    else:
        mid = f"{detail_bits[0]}" if detail_bits else ""
        text = f"{head}{body}{mid}"

    if req.emoji:
        suffix = " 🎂" if kind == "birthday" else " 💕" if kind == "anniversary" else " 😊"
        text = f"{text}{suffix}"
    return text[:480]


def _build_prompt(req: BlessingGenerateRequest) -> str:
    kind_label = {"birthday": "生日祝福", "anniversary": "纪念日祝福", "holiday": "节日/节气祝福"}[req.kind]
    length_rule = {
        "short": "一两句话说完，约 25～40 字，不要硬凑字数",
        "medium": "一个自然段，约 60～90 字，读起来像随手发的一条微信",
        "long": "两个自然段（中间换一行），约 110～160 字，多讲点具体的事和心里话",
    }[req.length]
    style_rule = STYLE_LABELS.get(req.style, STYLE_LABELS["warm"])
    personalized = has_personalization(req)

    lines = [
        f"请写一条高质量的{kind_label}文案。",
        f"- 主题名称：{req.name}（仅用于判断主题类型，不要在正文中把它当作人名称呼）",
        f"- 模式：{'人物定制模式（结合下方专属信息）' if personalized else '通用祝福模式（未选择人物定制，只写通用祝福）'}",
    ]
    if personalized:
        lines.append("【本次人物定制信息】")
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
        if req.recipient_role:
            lines.append(f"- 与对方的关系/对方身份：{req.recipient_role}")
        if req.traits:
            lines.append(f"- 对方性格特点：{req.traits}")
        if req.hobbies:
            lines.append(f"- 对方兴趣爱好：{req.hobbies}（至少自然融入其中一点）")
        if req.memories:
            lines.append(f"- 共同回忆/特别想说的事：{req.memories}（请巧妙融入，让文案有专属感，不要照搬流水账）")
        if not req.recipient and req.kind == "birthday" and (req.traits or req.hobbies or req.memories):
            lines.append("- 注意：用户没有额外填写收祝福人的称呼，如主题名称含有人名可谨慎使用；无法确定称呼时直接说“生日快乐”，不要生硬加称呼。")
    lines.extend([
        f"- 风格要求：{style_rule}",
        f"- 字数要求：{length_rule}",
        f"- 表情符号：{'最多 1～2 个自然的 emoji，放在句尾或句中很自然的地方，不要句首堆一串' if req.emoji else '完全不要使用任何 emoji 或颜文字'}",
    ])
    if req.previous_text:
        lines.append(f"- 这是上一版文案，请务必换一个全新的切入角度和句式，不要重复上一版的句子：{req.previous_text}")
    if not personalized:
        lines.append(GENERIC_BLESSING_RULES)
    lines.append(HUMAN_BLESSING_SKILL)
    if not personalized:
        lines.append("再次确认：这是通用祝福，未选择人物定制。正文中绝不能出现具体人名称呼、恋爱或陪伴指向、共同回忆、年龄或周年天数，也不要把主题名称当人名。直接输出通用祝福正文。")
        return "\n".join(lines)
    lines.append("最后检查一遍：读出来像不像一个真人会发出去的微信？如果像模板、像客服、像贺卡广告，就改成口语重写。直接输出祝福正文本身。")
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
                "content": "你是一个特别会写微信祝福的真人，说话自然、懂人情世故、从不讲空话套话。严格按用户的【人话祝福语写作 Skill】写出像真人发消息一样的祝福，只输出祝福正文。",
            },
            {"role": "user", "content": _build_prompt(req)},
        ],
        "temperature": 0.95,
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
