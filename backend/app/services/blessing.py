import hashlib
import logging
import re
from typing import Any

from app.models import ModelProfile
from app.schemas import BlessingGenerateRequest
from app.services.ai_usage import AIQuotaExceededError, post_chat_completion
from app.services.http_client import get_http_client

logger = logging.getLogger(__name__)

STYLE_LABELS = {
    "warm": "温馨走心：像平时关系不错的人发微信，温和、真诚、有生活温度，不煽情不端着",
    "formal": "正式得体：礼貌分寸感好、自然大方，像发给老师、领导或长辈的微信，客气里有人情味，不写公文套话",
    "lively": "活泼俏皮：像好朋友日常聊天，轻快口语、有元气、自然带一点小调侃",
    "literary": "文艺诗意：干净克制、有画面感，像认真写下的一两句短句，不堆砌辞藻、不故作深沉",
    "humorous": "幽默风趣：轻松有趣、接地气的小幽默，有分寸不冒犯，让人看了会心一笑",
    "classic": "典雅古风：简短含蓄的传统雅致短句，清清爽爽一两句即可，不要写成官样贺词",
}

# 核心去 AI 腔规则（通用模式与人物定制模式共用）
HUMAN_BLESSING_SKILL = """【人话祝福语写作 Skill —— 必须严格遵守】
你要写的不是贺卡模板或公文贺词，而是一个真实的人会直接发到微信里的祝福。

1. 绝对黑名单（严禁出现以下任何词或近义套话）：
   “愿你眼里有光”“心中有梦”“所求皆如愿”“所行皆坦途”“万事可期”“万事胜意”“岁岁常欢愉”“年年皆胜意”“未来可期”“前程似锦”“岁月静好”“星河滚烫”“人间值得”“清风明月”“山河入怀”“岁月有光”“眼里有星辰大海”“不负韶华”“乘风破浪”“披荆斩棘”“所有美好如约而至”“所有期待都开花结果”“幸福常伴左右”“常伴左右”“福气满满”“心想事成万事如意”（连续四字成语连珠炮）“恭祝”“敬祝”“谨祝”“值此……之际”“在这个特别的日子里”“时光荏苒”“岁月如梭”。

2. 禁止的 AI 写作习惯：
   - 未经用户明确要求时，不要连续排比（不要“愿你……，愿你……，愿你……”三段式）。
   - 不要空洞的宏大词堆砌（健康平安、事业顺利、阖家幸福一口气全塞进去）。
   - 不要结尾强行升华总结（不要“总之愿你……”或“这就是最好的……”）。
   - 只输出祝福正文，不要加标题、前缀（如“祝福语：”）、引号或解释说明。

3. 真人表达要点：
   - 祝愿尽量落到具体生活感受上：吃顿好的、睡个好觉、少加点班、少操点心、身体硬朗、心情敞亮、事情顺利推进。
   - 句子长短错落，口语自然，不要刻意工整对仗（除非用户明确要求对仗或典雅古风）。
   - 字数档位严格匹配真人发消息的长度：
     * 简短（short）：1～2 句，约 25～45 字，随手就能发。
     * 适中（medium）：1 个自然段，约 60～95 字，读完 5 秒左右。
     * 长文（long）：2 个自然小段（中间空一行），约 110～165 字，真挚有层次，不写成演讲稿。"""

GENERIC_BLESSING_RULES = """【通用祝福模式 —— 未填写人物定制时必须严格遵守】
这次写一条通用祝福，适合发给任何人或直接转发，不针对特定个人或特定亲密关系。

1. 严禁特定指向与私人信息：
   - 开头不要带具体人名、昵称或身份称呼（不要“老王”“小林”“亲爱的XX”“妈”“老师”等），直接以节日/生日/纪念日开篇。
   - 不要写“咱俩”“咱们”“我和你”“一直在我身边”“谢谢你一直陪伴”“还记得我们那次”等假设双方关系或共同回忆的句子。
   - 不要把主题名称当成收祝福人的名字写进正文，也不要写年龄、具体周年数、天数或备注里的私人细节。
   - 纪念日不默认等于情侣恋爱纪念日：围绕“值得记住的一天、把日子过得踏实有滋味、往后顺顺利利”来写，对亲情、友情、爱情、工作里程碑都自然成立。

2. 通用祝福参考语气（体会自然度，禁止照抄）：
   - 生日（温馨）：生日快乐！新的一岁不用太赶，按自己的节奏慢慢来，吃好睡好，烦心事少一点，开心的事多一点。
   - 纪念日（温馨）：纪念日快乐！值得记住的日子，就该好好给自己点个赞。愿往后的日子不慌不忙，心里踏实，每天都有值得开心的小事。
   - 冬至（活泼）：冬至快乐！今天不管再忙也记得吃顿热乎的饺子或汤圆。天越来越冷，出门多穿点，照顾好自己！"""

PERSONALIZED_BLESSING_RULES = """【人物定制表达要点 —— 按对象把握分寸】
- 称呼自然：直接像平时那样称呼对方（如“王老师”“老妈”“阿杰”），不要生硬套“亲爱的XX，祝你……”。若收件人是长辈、老师、领导，用“您”，不要用“又长大一岁啦”这类对平辈/晚辈的说法。
- 纪念日分清场景：只有在主题、称呼或定制需求明显涉及恋人/夫妻时才写亲密陪伴；否则（如入职、毕业、友情、重要人生节点）保持真诚得体的祝贺。
- 绝不凭空编造共同回忆：用户没提供的具体往事不要硬编，围绕已给的称呼、主题、备注和定制需求自然展开。
- 正例参考（体会真人分寸，禁止照抄）：
  * 朋友生日·活泼：生日快乐老林！新的一岁希望你加班越来越少，周末想睡几点睡几点。上次说好去爬的山，今年别再鸽我了啊😂
  * 老师生日·正式得体：王老师生日快乐！一直记得您上学期末熬夜帮我们改论文，特别感谢。祝您新的一岁身体健健康康，少操点心，每天都有空喝口热茶。
  * 伴侣纪念日·温馨：在一起三年啦。现在回家看到你在，心里就特别踏实。谢谢你总包容我丢三落四的毛病，以后也继续一起好好吃饭、好好生活。"""

CUSTOM_REQUEST_RULES = """【定制需求解析规则 —— 优先级高于通用写法限制】
请仔细拆解用户用大白话写的【定制需求】，逐条自然落实到文案中：
1. 句式与修辞：如果用户要求“用排比句”“三段式”“对仗”“押韵”“分两段”等，必须照做——此时允许排比句或对仗，不受通用规则中禁止排比的限制。
2. 特别感谢的事：如果用户提到感谢某件事，要把具体人、事真诚写进正文，不敷衍也不写成流水账。
3. 要提到的人：如果用户要求“提到某人”“顺便祝XX”，必须在合适位置自然带到（如“也替我祝师母身体健康”），衔接顺畅。
4. 语气与字数冲突：若定制需求里明确指定了字数、分段或特定语气，优先服从定制需求；其余服从下方风格与字数档位。
5. 覆盖要点、不编造事实：尽量把定制需求里的关键点都写全，未提到的具体往事不要凭空杜撰。"""

FESTIVAL_CORE: dict[str, str] = {
    "春节": "新年快乐！祝新的一年平平安安、团团圆圆，家里热热闹闹，日子越过越顺心",
    "除夕": "除夕快乐！忙了一整年，今晚好好和家人围坐吃顿热乎饭，新的一年平安顺心",
    "元宵节": "元宵节快乐！记得吃碗热腾腾的汤圆，愿今年团圆顺心，日子甜甜蜜蜜",
    "清明节": "清明时节，春风渐暖，愿你在怀念与忙碌之余，也好好走走看看好春光，照顾好自己",
    "端午节": "端午安康！记得吃个喜欢口味的粽子，趁着假期好好歇一歇，平安顺心",
    "七夕节": "七夕快乐！愿日常里总有温柔和挂念，把普通的小日子过得有滋有味",
    "中秋节": "中秋快乐！今晚记得抬头看看月亮、吃块月饼，愿人团圆、心安稳，假期舒心自在",
    "重阳节": "重阳安康！秋高气爽的好时节，愿身体健康、心情敞亮，家人也都平平安安",
    "教师节": "教师节快乐！感谢一直以来的用心指引与耐心陪伴，祝身体健康、少操点心，每天都顺心自在",
    "国庆节": "国庆快乐！好好享受难得的假期，不管出门看风景还是在家躺平，都祝你玩得尽兴、休息到位",
    "元旦": "元旦快乐！新的一年翻开新一页，祝身体健健康康，想做的事都能一步步稳稳做成",
    "圣诞节": "圣诞快乐！天冷了记得多穿点，愿这个冬夜有热饮、有灯火，也有突如其来的好心情",
    "冬至": "冬至快乐！今天记得吃顿热乎的饺子或汤圆，别凑合。天冷了多添衣，注意保暖",
    "小寒": "小寒安康！一年里最冷的时候到了，出门多穿点，记得喝热汤、早点睡，平安过冬",
    "大寒": "大寒安康！再冷几天春天就近了，这段时间多注意保暖休息，平平安安迎接新年",
    "立春": "立春快乐！春天开头啦，祝你新的一季精神饱满、事情顺顺利利，好消息接连来",
    "雨水": "雨水时节，春意渐浓，愿日子像春雨一样润物细无声，不慌不忙越过越顺",
    "惊蛰": "惊蛰安康！春雷一响万物醒，祝你这段时间元气满满、状态在线，手头的事稳步推进",
    "春分": "春分快乐！白昼渐长、春光正好，愿工作与生活张弛有度，既有干劲也有闲情",
    "谷雨": "谷雨安康！春天最后一个节气，愿这段时间的认真付出，都能慢慢扎根、开花结果",
    "立夏": "立夏快乐！夏天正式上线，祝你保持热爱和好胃口，日子清爽舒心",
    "小满": "小满安康！人生小满最自在，不贪多、不内耗，愿你收获渐丰、知足常乐",
    "芒种": "芒种安康！忙有所得、种有所获，愿每一份用心都能收到踏实的回响",
    "夏至": "夏至安康！白昼最长的一天，记得注意防暑多喝水，愿你心静舒坦、顺顺当当",
    "小暑": "小暑安康！盛夏刚开始，天热别太累着自己，多吃点清爽的，保持好心情",
    "大暑": "大暑安康！酷暑当头，出门注意防晒补水，忙完早点吹空调歇一歇，一切从容顺利",
    "立秋": "立秋快乐！暑气慢慢要退了，记得吃顿好的“贴秋膘”，愿下半年顺顺利利、收获满满",
    "处暑": "处暑安康！天渐渐凉快下来，愿烦心事也跟着暑气一起散掉，日子清爽自在",
    "白露": "白露安康！早晚温差变大了，出门记得带件外套，照顾好身体，秋日舒心",
    "秋分": "秋分快乐！昼夜平分、秋色正好，愿你忙中有闲、收获满满，日子安稳又丰盛",
    "寒露": "寒露安康！露水渐凉，注意早晚保暖、多喝热水，愿你身暖心安、诸事顺遂",
    "霜降": "霜降安康！深秋转冷啦，记得加衣保暖、吃点暖胃的，平平安安迎接冬天",
    "立冬": "立冬安康！天正式冷下来了，今天记得吃点热乎补补身子，愿整个冬天温暖踏实",
    "小雪": "小雪安康！初冬寒意渐浓，注意添衣防寒，愿三冬暖和、日子安稳顺心",
    "大雪": "大雪安康！大雪时节宜吃暖食、早休息，愿你天寒心暖、平平安安",
}

FESTIVAL_SHORT_MAP: dict[str, list[str]] = {
    "春节": [
        "新年快乐！祝新的一年平平安安、团团圆圆，日子越过越红火！",
        "新春快乐！祝今年身体硬朗、兜里有钱、心里踏实，顺顺利利！",
    ],
    "除夕": [
        "除夕快乐！今晚好好吃顿年夜饭，祝新的一年平安顺心！",
        "除夕快乐！辛苦一整年啦，祝今夜热热闹闹、明年顺顺利利！",
    ],
    "中秋节": [
        "中秋快乐！记得吃块月饼、看看月亮，愿人团圆、心舒坦！",
        "中秋快乐！祝假期休息到位、和家人团团圆圆，天天好心情！",
    ],
    "端午节": [
        "端午安康！记得吃粽子，趁假期好好歇一歇，平安顺心！",
        "端午安康！祝假期自在放松，吃好喝好，诸事顺顺利利！",
    ],
    "冬至": [
        "冬至快乐！今天记得吃热乎的饺子或汤圆，天冷多穿点！",
        "冬至安康！别凑合点冷外卖，吃顿热乎的暖暖胃，注意保暖！",
    ],
    "元旦": [
        "元旦快乐！新的一年祝你身体健康、顺心自在，好事常来！",
        "新年快乐！开启新的一年，祝少点烦恼、多点惊喜和收获！",
    ],
    "教师节": [
        "教师节快乐！感谢一直以来的用心指引，祝身体健康、少操点心！",
        "教师节快乐！祝每天顺心自在、少点疲惫，一直健健康康！",
    ],
}

GENERIC_BIRTHDAY_POOL: dict[str, dict[str, list[str]]] = {
    "warm": {
        "short": [
            "生日快乐！新的一岁祝你吃好睡好，烦恼少一点，开心多一点。",
            "生日快乐！祝新的一岁平平安安、顺顺利利，天天都有好心情。",
            "生日快乐！愿新的一岁被温柔照顾，想做的事都能稳稳落地。",
        ],
        "medium": [
            "生日快乐！新的一岁不用给自己太大压力，按自己的节奏慢慢来就好。祝你身体健健康康，吃得香睡得踏实，平常日子也能过得热气腾腾。",
            "生日快乐！又迎来新的一岁，祝你少点烦心事，多点顺心事。忙的时候有人搭把手，闲的时候有好心情，每天都过得舒坦自在。",
            "生日快乐！祝新的一岁平平安安、顺顺利利，想要的慢慢都能如愿，身边常有善意与暖意，日子越过越有滋味。",
        ],
        "long": [
            "生日快乐！又是一年新开始，先祝你今天吃顿喜欢的、好好开心一下。\n\n新的一岁不用事事逞强，累了就歇一歇。愿你身体健康、睡眠安稳，手头的事都能按自己的节奏稳步推进，平凡的小日子也常有让人嘴角上扬的小惊喜。",
            "生日快乐！一岁有一岁的光景，愿新的一岁带给你更多从容和底气。\n\n希望往后的日子里，操心的事越来越少，值得庆祝的事越来越多。吃好三餐、睡好觉，去见想见的风景，把生活过成自己舒服的样子。",
        ],
    },
    "formal": {
        "short": [
            "生日快乐！祝您新的一岁身体健康、诸事顺遂，生活舒心自在。",
            "生日快乐！祝您新一岁平安康健、工作顺心，事事从容有序。",
        ],
        "medium": [
            "生日快乐！祝您新的一岁身体健康、精神饱满，工作与生活都顺心顺意。平时忙碌之余也请多注意休息，愿日常安稳舒心、常有喜乐。",
            "生日快乐！愿您在新的一岁里平安康健、诸事顺遂，付出皆有踏实回响，闲暇时也有好风景和好心情相伴。",
        ],
        "long": [
            "生日快乐！真诚祝您新的一岁身体健康、精力充沛，一切都顺顺利利。\n\n平时事务繁忙，也希望您能多留些时间给自己，注意劳逸结合。祝您往后工作从容有序、生活安稳舒心，每天都有好心情。",
            "生日快乐！祝您在新的一岁里平安康健、顺遂安稳，无论工作还是生活都能步步从容。\n\n愿所有用心投入的事情都收获满意的结果，日常少些奔波劳碌，多些轻松与喜悦。",
        ],
    },
    "lively": {
        "short": [
            "生日快乐！新的一岁祝你快乐不打折、好运不断线，天天笑哈哈！",
            "生日快乐！祝你新的一岁钱包鼓鼓、烦恼清空，想吃啥就吃啥！",
            "生日快乐！今天你最大，先吃顿好的再说，新的一岁冲就完事！",
        ],
        "medium": [
            "生日快乐！新的一岁必须元气拉满！祝你快乐不打折、好运不断线，加班越来越少，好消息越来越多，想吃的都能吃到，想去的地方都能出发！",
            "生日快乐！今天可是主场日，记得好好犒劳自己！祝新的一岁烦恼全退散，钱包越来越厚，睡眠越来越香，每天都有让人开心的小惊喜！",
        ],
        "long": [
            "生日快乐！今天最重要的任务就是吃好喝好、开开心心，其他事都先靠边站！\n\n新的一岁祝你状态一直在线：工作顺手不内耗，周末睡到自然醒，刷到的都是好消息，遇到的都是合拍的人。愿你把这一岁过得热热闹闹、痛痛快快！",
            "生日快乐！恭喜又解锁了崭新的一岁！\n\n新的一年祝你运气好到离谱：抢票必中、外卖好吃、出门不堵车，所有小目标一个接一个搞定。不管忙不忙，都别忘了留时间给自己玩个痛快！",
        ],
    },
    "literary": {
        "short": [
            "生日快乐。愿新的一岁晨昏有暖，四季清欢，日子干净明朗。",
            "生日快乐。愿新一岁如春风拂面，不疾不徐，步步皆有好光景。",
        ],
        "medium": [
            "生日快乐。新的一岁，愿你把急促的日子过得缓一些，有好天气可赏，有热茶可饮，心事落得安稳，所行之处常有清风与好风景。",
            "生日快乐。时光轻轻翻过一页，愿新的一岁明亮而温柔，不必迎合喧嚣，只管按自己的心意生长，平凡的日子里也常有微小的欢喜。",
        ],
        "long": [
            "生日快乐。一岁是一段新的旅程，愿你带着从容与好奇，慢慢走进下一季风景。\n\n不必事事求满，有几分热闹，也留几分安静给自己。愿往后的晨昏都有暖意，读喜欢的书，走想走的路，把普通的一日三餐过出安稳的味道。",
            "生日快乐。又逢生辰，愿日子如晴日里的微风，干净、轻盈，不带多余的疲惫。\n\n愿你心里常有热爱，脚步稳健而自在。无论春夏秋冬，都能在日常细微处遇见让人心安的亮色。",
        ],
    },
    "humorous": {
        "short": [
            "生日快乐！祝你新的一岁怎么吃都不胖、熬夜也不困，工资悄悄涨！",
            "生日快乐！愿你钱包和头发一样丰厚，烦恼和体重一样往下掉！",
        ],
        "medium": [
            "生日快乐！恭喜你离退休又近了一步！祝新的一岁吃夜宵不长肉、上班不摸鱼也能早下班，工资涨得比物价快，烦恼跑得比Wi-Fi断线还快！",
            "生日快乐！新的一岁就不说虚的了：祝你卡里余额蹭蹭涨、睡觉一沾枕头就着、出门永远绿灯，所有糟心事自动绕道十公里！",
        ],
        "long": [
            "生日快乐！又到了可以理直气壮吃蛋糕、买喜欢东西的好日子，今天谁劝你省钱都别听！\n\n新的一岁祝你解锁全套顶配好运：干活效率翻倍、甲方/需求一次过、周末没人找、体重稳如泰山但存款一路狂飙。总之，开心最重要！",
            "生日快乐！一年一度的官方允许偷懒日到了，建议今天把开心额度直接拉满。\n\n祝你新的一岁身体倍儿棒、胃口倍儿好，头发浓密、心态佛系但运气奇好。遇到好事笑出声，遇到破事直接翻篇！",
        ],
    },
    "classic": {
        "short": [
            "生辰吉乐，顺颂时宜。愿新岁康宁，诸事清安。",
            "良辰生喜，愿新岁安康顺遂，四时皆安。",
        ],
        "medium": [
            "生辰吉乐，顺颂时宜。愿新岁身心康健、心境澄明，日常清安自得，所行皆顺。",
            "诞日之喜，诚祝安康。愿新岁四时清吉、起居安泰，事事从容，常伴欢欣。",
        ],
        "long": [
            "生辰吉乐，顺颂时宜。一岁一礼，皆是新章。\n\n愿新岁起居安泰、身心康宁，忙时从容有度，闲时清欢自得。四季流转之间，常有好风好景入怀，诸事平顺安稳。",
            "良辰诞日，诚致吉祝。愿新岁安康顺遂，心怀坦荡。\n\n不求繁华喧嚣，但愿三餐温热、寒暑平安，所念皆有回响，岁岁皆得清欢。",
        ],
    },
}

GENERIC_ANNIVERSARY_POOL: dict[str, dict[str, list[str]]] = {
    "warm": {
        "short": [
            "纪念日快乐！值得记住的一天，愿往后的日子平安顺心、常有欢喜。",
            "纪念日快乐！愿每一个重要节点都有好光景，日子越过越有盼头。",
        ],
        "medium": [
            "纪念日快乐！值得记住的日子，就该好好庆祝一下。愿往后的时光不慌不忙、温暖踏实，把平凡的小日子过得有滋有味。",
            "纪念日快乐！生活里正是这些值得纪念的时刻，让平淡的日子有了温度。祝接下来一切顺顺利利，心里安稳，常有好消息。",
        ],
        "long": [
            "纪念日快乐！走到今天这一站，值得给自己和这份记忆好好点个赞。\n\n愿往后的日子里，脚步稳当、心里踏实，顺心的事越来越多，烦心的事越来越少。把好心情延续到之后的每一天，慢慢走向更好的下一程。",
            "纪念日快乐！回看一路走来的点滴，每一步都算数。\n\n祝未来的日子热气腾腾、舒心自在，既有安稳的日常，也有值得期待的新风景，每天都过得开心有奔头。",
        ],
    },
    "formal": {
        "short": [
            "纪念日快乐！祝今后诸事顺遂、稳步向前，生活安稳舒心。",
            "纪念日快乐！祝往后步步从容、收获常伴，平安顺遂。",
        ],
        "medium": [
            "纪念日快乐！这是一个很有意义的日子，诚挚祝愿今后诸事顺遂、稳步向前，生活与事业都安稳踏实、常有新收获。",
            "纪念日快乐！走过的每一步都沉淀为今天的底气。祝未来一切顺心有序，身体健康，日常舒心安泰。",
        ],
        "long": [
            "纪念日快乐！在这样一个值得纪念的节点上，祝愿一切都越来越好。\n\n回望过去充实踏实，展望未来从容明亮。祝今后身心康健、诸事顺遂，每一个阶段都能稳稳收获属于自己的精彩。",
        ],
    },
    "lively": {
        "short": [
            "纪念日快乐！这么特别的日子必须吃顿好的庆祝一下！",
            "纪念日快乐！又解锁一个重要里程碑，祝接下来好运连连！",
        ],
        "medium": [
            "纪念日快乐！这么值得记住的好日子，当然要好好庆祝一下！祝接下来的日子开心常驻、惊喜不断，好事情一个接一个排队来！",
            "纪念日快乐！又打卡了一个超有意义的节点！愿往后的每一天都热热闹闹、元气满满，想做的事全都顺顺利利搞定！",
        ],
        "long": [
            "纪念日快乐！这么有纪念意义的一天，千万别平平淡淡滑过去，记得吃顿好的犒劳一下！\n\n祝接下来的新阶段开挂般顺利：好心情天天在线，小目标稳步达成，日常有趣、未来有盼头，每一天都过得闪闪发亮！",
        ],
    },
    "literary": {
        "short": [
            "纪念日快乐。把值得记住的一天折进时光里，愿往后温柔明朗。",
            "纪念日快乐。愿被记住的日子常暖心头，前路清风相随。",
        ],
        "medium": [
            "纪念日快乐。时光走过一段又一段，那些值得记起的节点总在提醒我们认真生活。愿往后的日子有风有暖，每一步都走得从容明亮。",
            "纪念日快乐。把这一天的光亮好好收进心里，愿接下来山长水阔、步履轻盈，平凡岁月里依然常有新鲜的欢喜。",
        ],
        "long": [
            "纪念日快乐。时间从不喧哗，却把所有认真度过的日子都记在了心底。\n\n愿今天成为一个温柔的注脚，提醒我们珍惜眼前的热茶与晴空。也愿往后的路舒展明亮，不必匆忙，只管稳稳走向下一处好风景。",
        ],
    },
    "humorous": {
        "short": [
            "纪念日快乐！这么正式的好日子，最有仪式感的过法就是吃顿好的！",
            "纪念日快乐！祝你接下来顺风顺水、钱包见涨、烦恼全清零！",
        ],
        "medium": [
            "纪念日快乐！不管今天忙不忙，都得找个理由好好吃一顿庆祝一下！祝接下来的日子少点折腾、多点好运，开心得像提前放假一样！",
            "纪念日快乐！又成功通关一个重要节点！祝你接下来一路绿灯、烦心事自动退散，普通日子也能过得像过节一样舒坦！",
        ],
        "long": [
            "纪念日快乐！这么有分量的一天，不吃顿好吃的简直对不起日历上这个标记！\n\n祝接下来的新篇章全程高能：效率翻倍、睡眠满分、口袋越来越鼓、快乐不设上限。把日子越过越顺手，越过越带劲！",
        ],
    },
    "classic": {
        "short": [
            "佳辰堪记，顺颂时祺。愿往后安然顺遂，来日方长。",
            "斯日可记，诚祝安康。愿四时清吉，步步从容。",
        ],
        "medium": [
            "佳辰纪念，顺颂时祺。愿过往皆为序章，往后安然顺遂、诸事清安，来日方长。",
            "斯日堪记，诚祝顺遂。愿四时平安、心境澄明，凡所期盼皆得稳稳回应。",
        ],
        "long": [
            "佳辰堪记，顺颂时祺。光阴流转，能被铭记的日子尤为可贵。\n\n愿往后寒暑安泰、起居顺心，行路有底气，归处有暖意。不疾不徐，岁岁皆得清欢与安稳。",
        ],
    },
}

_ELDER_OR_FORMAL_RE = re.compile(
    r"老师|教授|主任|领导|经理|总|老板|师傅|师母|师父|导师|博士|院长|校长|爸|妈|父|母|爷|奶|外公|外婆|姥|叔|姨|姑|舅|伯|婶|长辈|前辈|阿姨|叔叔"
)
_ROMANTIC_RE = re.compile(
    r"爱|恋|结婚|领证|在一起|老婆|老公|媳妇|对象|宝贝|亲爱的|夫人|先生|相恋|求婚|婚礼|情侣|周年恋|恋爱|蜜月"
)


def _variant_index(seed: str, size: int) -> int:
    digest = hashlib.sha256(seed.encode("utf-8")).hexdigest()
    return int(digest[:8], 16) % size


def _pick_non_repeating(candidates: list[str], seed: str, previous_text: str = "") -> str:
    if not candidates:
        return ""
    prev_clean = _strip_trailing_emoji(previous_text).strip()
    filtered = [item for item in candidates if _strip_trailing_emoji(item).strip() != prev_clean]
    pool = filtered or candidates
    return pool[_variant_index(seed, len(pool))]


def _strip_trailing_emoji(text: str) -> str:
    return re.sub(r"[\s🎂💕✨😊🎉🏮🌕🌻🎄🌿🍃]+$", "", text or "")


def _clean_part(value: str, limit: int = 60) -> str:
    return " ".join(str(value or "").split()).strip()[:limit]


def has_personalization(req: BlessingGenerateRequest) -> bool:
    return bool((req.recipient or "").strip() or (req.custom_request or "").strip())


def _is_respectful_recipient(recipient: str, style: str, custom_request: str = "") -> bool:
    if style == "formal":
        return True
    combined = f"{recipient} {custom_request}"
    return bool(_ELDER_OR_FORMAL_RE.search(combined))


def _is_romantic_anniversary(name: str, recipient: str, custom_request: str = "", notes: str = "") -> bool:
    combined = f"{name} {recipient} {custom_request} {notes}"
    return bool(_ROMANTIC_RE.search(combined))


def _decorate_emoji(kind: str, text: str, emoji: bool, *, romantic: bool = False) -> str:
    if not emoji:
        return text
    if kind == "birthday":
        suffix = " 🎂"
    elif kind == "anniversary":
        suffix = " 💕" if romantic else " ✨"
    else:
        suffix = " ✨"
    return f"{text}{suffix}"


def _format_anniversary_greeting_head(name: str, salutation: str) -> str:
    clean_name = name.strip()
    if clean_name.endswith("快乐"):
        title_wish = f"{clean_name}！"
    elif "纪念日" in clean_name or "周年" in clean_name:
        title_wish = f"{clean_name}快乐！"
    elif clean_name:
        title_wish = f"{clean_name}快乐！"
    else:
        title_wish = "纪念日快乐！"
    if salutation and salutation != clean_name:
        return f"{salutation}，{title_wish}"
    return title_wish


def _build_holiday_styled(name: str, style: str, length: str, salutation: str, respectful: bool, seed: str, previous_text: str) -> str:
    pronoun = "您" if respectful else "你"
    prefix = f"{salutation}，" if salutation else ""
    is_teachers_day = name == "教师节"
    has_teacher_in_sal = "老师" in salutation

    if length == "short":
        if is_teachers_day and has_teacher_in_sal:
            candidates = [
                f"{prefix}节日快乐！感谢您一直以来的用心指引，祝您身体健康、少操点心！",
                f"{prefix}节日快乐！辛苦了，祝您每天顺心自在、身体健健康康！",
            ]
        elif style == "formal":
            candidates = [
                f"{prefix}{name}快乐！祝您身体健康、诸事顺遂，节日舒心自在。",
                f"{prefix}{name}安康！祝您假期休息愉快，平安顺遂、心情舒畅。",
            ]
        elif style == "lively":
            candidates = [
                f"{prefix}{name}快乐！赶紧放下手头事好好放松一下，吃好玩好呀！",
                f"{prefix}{name}快乐！祝{pronoun}今天好运在线、开心加倍，好好享受节日！",
            ]
        elif style == "literary":
            candidates = [
                f"{prefix}{name}快乐。愿好时节带来好光景，风物清朗，心里安稳。",
                f"{prefix}{name}安康。愿这日有清风好茶，日子不慌不忙、温柔顺心。",
            ]
        elif style == "humorous":
            candidates = [
                f"{prefix}{name}快乐！今天别的先不管，吃顿好的、睡个懒觉最重要！",
                f"{prefix}{name}快乐！祝{pronoun}烦恼自动放假、快乐全天候在线！",
            ]
        elif style == "classic":
            candidates = [
                f"{prefix}{name}吉安，顺颂时祺，愿诸事顺遂清安。",
                f"{prefix}{name}安康，愿四时清吉，起居安泰。",
            ]
        else:
            short_list = FESTIVAL_SHORT_MAP.get(name)
            if short_list:
                candidates = [f"{prefix}{item}" for item in short_list]
            else:
                candidates = [
                    f"{prefix}{name}快乐！祝{pronoun}平安顺遂、舒心自在，每天都有好心情！",
                    f"{prefix}{name}快乐！记得好好休息、照顾好自己，一切顺顺利利！",
                ]
        return _pick_non_repeating(candidates, seed, previous_text)

    core = FESTIVAL_CORE.get(name) or f"{name}快乐！愿这个好时节带给{pronoun}好心情，平平安安、顺顺利利"
    if respectful and "你" in core:
        core = core.replace("你", "您")

    if style == "formal":
        med_candidates = [
            f"{prefix}{core}。平时事务繁忙，也请您趁着好时节多休息，祝身体康健、诸事顺心。",
            f"{prefix}{name}快乐！诚挚祝您和家人平安健康、顺遂舒心，日常安稳自在。",
        ]
        long_extra = f"\n\n节日最难得的是一份安稳与松弛。祝您和家人身体健康、心情舒畅，往后事事从容有序。"
    elif style == "lively":
        med_candidates = [
            f"{prefix}{core}！难得过节别总盯着手机和工作，记得吃点喜欢的、好好给自己放个电！",
            f"{prefix}{name}快乐！今天必须吃好喝好玩好，把最近攒的疲惫全都清零，接下来顺风顺水！",
        ]
        long_extra = f"\n\n趁着{name}的好气氛，约上想见的人吃顿热乎饭，或者舒舒服服躺平追剧都很赞。祝{pronoun}天天开心、好运不断！"
    elif style == "literary":
        med_candidates = [
            f"{prefix}{core}。愿节令更迭间，{pronoun}总有好天气可赏、有热饭可吃，日子从容明朗。",
            f"{prefix}{name}安康。时节轻轻流转，愿{pronoun}在忙碌间隙也能停下来感受当下的风与光，心安顺遂。",
        ]
        long_extra = "\n\n好时节值得慢慢过。愿接下来的日子有暖意、有余闲，步履轻快地走过四季。"
    elif style == "humorous":
        med_candidates = [
            f"{prefix}{core}！今天谁要是还提烦心事就自动屏蔽，先吃饱喝足、开心到位再说！",
            f"{prefix}{name}快乐！官方盖章的好日子，祝{pronoun}烦恼一键清空、钱包悄悄见涨，怎么舒服怎么来！",
        ]
        long_extra = "\n\n节日最大的意义就是理直气壮犒劳自己。祝接下来出门全绿灯、干活一次过、天天睡到自然醒！"
    elif style == "classic":
        med_candidates = [
            f"{prefix}{name}吉乐，顺颂时祺。愿{pronoun}起居安泰、身心康宁，日常清安顺遂。",
            f"{prefix}逢此{name}，诚祝安康。愿四时顺遂、心境澄明，家宅平安。",
        ]
        long_extra = "\n\n节序更迭，唯愿人安事顺。忙时从容有度，闲时清欢自得，四时皆安。"
    else:
        med_candidates = [
            f"{prefix}{core}。愿{pronoun}在这个好时节里平安顺心，有空好好歇一歇，把日子过得温暖有滋味。",
            f"{prefix}{core}。忙归忙，记得照顾好自己的胃和作息，祝{pronoun}这段时间事事顺手、天天舒心。",
        ]
        long_extra = "\n\n节日的好意头，说到底就是图个平安踏实、心里舒坦。愿这段时间有好风景、好心情，把日子过得从容又充实。"

    base = _pick_non_repeating(med_candidates, seed, previous_text)
    if length == "long":
        return f"{base}{long_extra}"
    return base


def build_generic_local_blessing(req: BlessingGenerateRequest, seed: str = "") -> str:
    seed_base = f"generic|{req.kind}|{req.name}|{req.style}|{req.length}|{seed}"
    previous = req.previous_text or ""
    if req.kind == "holiday":
        text = _build_holiday_styled(
            name=_clean_part(req.name, 40),
            style=req.style,
            length=req.length,
            salutation="",
            respectful=(req.style == "formal"),
            seed=seed_base,
            previous_text=previous,
        )
        return _decorate_emoji("holiday", text, req.emoji)[:480]

    pool_map = GENERIC_BIRTHDAY_POOL if req.kind == "birthday" else GENERIC_ANNIVERSARY_POOL
    style_bucket = pool_map.get(req.style, pool_map["warm"])
    candidates = style_bucket.get(req.length, style_bucket["medium"])
    text = _pick_non_repeating(candidates, seed_base, previous)
    return _decorate_emoji(req.kind, text, req.emoji, romantic=False)[:480]


def build_local_blessing(req: BlessingGenerateRequest, seed: str = "") -> str:
    if not has_personalization(req):
        return build_generic_local_blessing(req, seed=seed)

    name = _clean_part(req.name, 40)
    kind = req.kind
    salutation = _clean_part(req.recipient, 30)
    custom_request = _clean_part(req.custom_request, 300)
    previous = req.previous_text or ""
    respectful = _is_respectful_recipient(salutation, req.style, custom_request)
    pronoun = "您" if respectful else "你"
    seed_text = f"custom|{kind}|{name}|{req.style}|{req.length}|{salutation}|{custom_request}|{seed}"

    if kind == "holiday":
        text = _build_holiday_styled(
            name=name,
            style=req.style,
            length=req.length,
            salutation=salutation,
            respectful=respectful,
            seed=seed_text,
            previous_text=previous,
        )
        return _decorate_emoji("holiday", text, req.emoji)[:480]

    if kind == "birthday":
        head = f"{salutation}，生日快乐！" if salutation else "生日快乐！"
        if respectful:
            short_candidates = [
                f"{head}祝您新的一岁身体健康、诸事顺遂，每天都顺心自在。",
                f"{head}祝您新一岁平安康健、少操点心，生活安稳舒心。",
            ]
            medium_candidates = [
                f"{head}一直很感谢您的照顾和指引。祝您新的一岁身体健健康康，平时别太劳累，有空多休息，每天都有好心情。",
                f"{head}祝您在新的一岁里平安康健、事事顺心。忙碌之余记得劳逸结合，愿您每天都过得踏实舒坦。",
            ]
            long_candidates = [
                f"{head}先祝您今天开心自在，吃顿可口的饭菜。\n\n一直很惦记您，平时忙碌之余千万别太累着自己。祝您新的一岁身体硬朗、睡眠安稳，工作和生活都顺顺利利，常有舒心事。",
                f"{head}真诚祝您新的一岁平安康健、精神饱满。\n\n感谢您一直以来的关照与支持，祝您往后少些奔波操劳，多些轻松与喜悦，事事从容顺遂。",
            ]
        elif req.style == "lively":
            short_candidates = [
                f"{head}新的一岁祝你快乐不打折、好运不断线，今天必须吃顿好的！",
                f"{head}祝你新的一岁钱包鼓鼓、烦恼清空，天天元气满满！",
            ]
            medium_candidates = [
                f"{head}今年也辛苦啦，今天你最大，赶紧吃顿喜欢的犒劳自己！祝新的一岁加班越来越少、好消息越来越多，想做的事都能痛快搞定！",
                f"{head}又解锁崭新的一岁啦！祝你吃嘛嘛香、一觉睡到自然醒，烦恼统统绕道走，每天都有让人开心的小惊喜！",
            ]
            long_candidates = [
                f"{head}今天最重要的事就是开开心心吃顿好的，其他事全往后排！\n\n新的一岁祝你状态一直在线：工作顺手不内耗，周末想睡几点睡几点，想去的风景都能出发，身边常有合拍的人和顺心的事！",
            ]
        elif req.style == "literary":
            short_candidates = [
                f"{head}愿新的一岁晨昏有暖，日子干净明朗，步步有好风景。",
                f"{head}愿你新一岁从容明朗，三餐温热，常有微小欢喜。",
            ]
            medium_candidates = [
                f"{head}时间又轻轻翻过一页，愿你新的一岁不必太赶，有好天气可赏，有热茶可饮，把平凡的日子过得安稳而有光亮。",
                f"{head}愿新的一岁如晴日微风般轻盈舒展，心事落得安稳，所行之处常有善意与清欢。",
            ]
            long_candidates = [
                f"{head}又逢生辰，愿新的一岁带给你更多从容与舒展。\n\n不必事事求满，忙时有底气，闲时有清欢。愿你照顾好自己的节奏，读喜欢的书，走想走的路，把普通的一日三餐过出安稳的味道。",
            ]
        elif req.style == "humorous":
            short_candidates = [
                f"{head}祝你新的一岁怎么吃都不胖、熬夜也不困，工资悄悄涨！",
                f"{head}祝你钱包越来越厚、烦恼自动下线，好运一路开挂！",
            ]
            medium_candidates = [
                f"{head}新的一岁就不说虚的了：祝你干活一次过、加班远离你，吃夜宵不长肉、睡眠质量拉满，卡里余额蹭蹭涨！",
                f"{head}今天是官方认证的偷懒吃蛋糕日！祝你新的一岁出门全绿灯、糟心事绕道走，每天都笑得合不拢嘴！",
            ]
            long_candidates = [
                f"{head}又到了可以理直气壮吃蛋糕、买喜欢东西的好日子，今天谁劝你省钱都别理！\n\n新的一岁祝你全套好运配齐：工作效率翻倍、周末无人打扰、胃口好还不长胖，存款一路向上，顺顺当当又一年！",
            ]
        elif req.style == "classic":
            short_candidates = [
                f"{head}生辰吉乐，顺颂时宜，愿新岁康宁清安。",
                f"{head}良辰生喜，愿新岁安康顺遂、四时皆安。",
            ]
            medium_candidates = [
                f"{head}生辰吉乐，顺颂时宜。愿{pronoun}新岁身心康健、心境澄明，日常清安自得，诸事顺遂。",
            ]
            long_candidates = [
                f"{head}生辰吉乐，顺颂时宜。一岁一礼，皆是新章。\n\n愿{pronoun}新岁起居安泰、身心康宁，忙时从容有度，闲时清欢自得，四时皆安。",
            ]
        else:
            short_candidates = [
                f"{head}祝你新的一岁吃好睡好、平平安安，烦心事少一点、开心多一点！",
                f"{head}祝新的一岁顺顺利利、身体健健康康，天天都有好心情！",
            ]
            medium_candidates = [
                f"{head}这一年也辛苦你了，别总把弦绷得太紧。祝你新的一岁吃得香睡得好，少加点班多歇一歇，想做的事都能稳稳做成。",
                f"{head}新的一岁不用给自己太大压力，按自己的节奏慢慢来。祝你平平安安、顺顺利利，有啥好事别忘了跟我分享。",
            ]
            long_candidates = [
                f"{head}这一年忙忙碌碌也辛苦你了，今天记得吃顿喜欢的，好好开心一下。\n\n新的一岁希望你睡得好、笑得开，别太累着自己。以后有什么想做的就放心去试，愿你身边常有暖意，日子越过越踏实舒心。",
                f"{head}一转眼又迎来新的一岁，真心祝你一切越来越顺。\n\n平时注意照顾好身体，累了就歇歇脚。愿你这一岁少些操心，多些惊喜和底气，把普通的小日子过得热气腾腾。",
            ]
        bucket = short_candidates if req.length == "short" else long_candidates if req.length == "long" else medium_candidates
        text = _pick_non_repeating(bucket, seed_text, previous)
        return _decorate_emoji("birthday", text, req.emoji)[:480]

    # Anniversary (distinguish romantic vs general anniversary!)
    romantic = _is_romantic_anniversary(name, salutation, custom_request, req.notes)
    head = _format_anniversary_greeting_head(name, salutation)
    time_text = (
        f"算下来已经一起走过 {req.elapsed_days} 天了，"
        if (romantic and req.elapsed_days)
        else f"一转眼已经第 {req.years} 周年了，"
        if req.years
        else ""
    )

    if romantic:
        if req.length == "short":
            candidates = [
                f"{head}谢谢你一直在身边，往后的日子也一起好好生活！",
                f"{head}有你在的日子总是特别踏实，以后继续多多关照！",
            ]
        elif req.length == "long":
            candidates = [
                f"{head}{time_text}回头看这一路，最踏实的事就是大事小事都有你一起商量、一起分享。\n\n谢谢你一直以来的包容和陪伴，也希望我们以后继续好好吃饭、好好生活，把每一个普通的日子都过得暖暖的。",
                f"{head}{time_text}感觉最明显的是，只要想到身边有你，心里就安稳很多。\n\n愿我们往后少些小脾气、多些好时光，一起去看更多风景，把日子越过越有滋味。",
            ]
        else:
            candidates = [
                f"{head}{time_text}回头看这段时间，最开心的就是大事小事都有人分享。谢谢你一直以来的包容和陪伴，往后也继续一起好好生活。",
                f"{head}{time_text}有你在身边，普通的日子也变得特别踏实。以后继续一起好好吃饭、互相照顾，慢慢走过更多个周年。",
            ]
    else:
        if req.length == "short":
            candidates = [
                f"{head}值得记住的一天，祝{pronoun}往后一切顺顺利利、常有好心情！",
                f"{head}又是一个重要节点，祝接下来步步踏实、越来越好！",
            ]
        elif req.length == "long":
            candidates = [
                f"{head}{time_text}回看这一路走来的点滴，每一步付出都算数。\n\n祝{pronoun}在新的阶段里身体健康、状态在线，顺心的事越来越多，稳稳收获属于自己的精彩。",
            ]
        else:
            candidates = [
                f"{head}{time_text}这么值得记住的日子，值得好好庆祝一下。祝{pronoun}往后顺顺利利、心里踏实，把每一天都过得充实舒心。",
                f"{head}{time_text}走过的每一步都沉淀成了今天的底气。祝{pronoun}接下来一切顺利，常有好消息。",
            ]
    text = _pick_non_repeating(candidates, seed_text, previous)
    return _decorate_emoji("anniversary", text, req.emoji, romantic=romantic)[:480]


def _build_prompt(req: BlessingGenerateRequest) -> str:
    kind_label = {"birthday": "生日祝福", "anniversary": "纪念日祝福", "holiday": "节日/节气祝福"}[req.kind]
    length_rule = {
        "short": "1～2 句话说完，约 25～45 字，不要硬凑字数",
        "medium": "1 个自然段，约 60～95 字，读起来像真人随手发的一条微信",
        "long": "2 个自然段（中间空一行），约 110～165 字，真挚有层次，不写成演讲稿",
    }[req.length]
    style_rule = STYLE_LABELS.get(req.style, STYLE_LABELS["warm"])
    personalized = has_personalization(req)

    lines = [
        f"请写一条高质量的{kind_label}文案。",
        f"- 主题名称：{req.name}（仅用于判断祝福主题，未填写称呼时不要把它当作人名）",
        f"- 模式：{'人物定制模式（结合下方专属信息）' if personalized else '通用祝福模式（未选择人物定制，只写通用祝福）'}",
    ]
    if personalized:
        lines.append("【本次人物定制信息】")
        if req.kind == "birthday" and req.age:
            lines.append(f"- 对方今年：{req.age} 岁（仅在语气合适时自然提及，对长辈/老师可不直接点破年龄）")
        if req.kind == "anniversary":
            if req.years:
                lines.append(f"- 纪念年份：第 {req.years} 年/周年")
            if req.elapsed_days is not None and req.elapsed_days > 0:
                lines.append(f"- 距离起始日已过：{req.elapsed_days} 天")
        if req.notes:
            lines.append(f"- 记录中的备注线索：{req.notes[:200]}")
        if req.recipient:
            lines.append(f"- 收祝福的人称呼：{req.recipient}（开头自然称呼对方）")
        else:
            lines.append("- 称呼：用户未填写具体称呼，开头不要强行加人名，直接祝福即可。")
        if req.custom_request.strip():
            lines.append(f"- 【定制需求】（用户原话，必须逐条理解并落实）：{req.custom_request.strip()[:400]}")
    lines.extend([
        f"- 风格要求：{style_rule}",
        f"- 字数要求：{length_rule}",
        f"- 表情符号：{'自然点缀 1～2 个贴合语境的 emoji（放在句末或自然停顿处），不要堆砌' if req.emoji else '完全不要使用任何 emoji 或颜文字'}",
    ])
    if req.previous_text:
        lines.append(f"- 这是上一版文案，请务必换全新的切入角度和表达句式，不要重复上一版的句子：{req.previous_text}")

    if not personalized:
        lines.append(GENERIC_BLESSING_RULES)
        lines.append(HUMAN_BLESSING_SKILL)
        lines.append(
            "再次确认：这是通用祝福，未选择人物定制。正文中绝不能出现具体人名称呼、恋爱或陪伴假设、共同回忆、年龄或周年天数，也不要把主题名称当人名。直接输出通用祝福正文。"
        )
        return "\n".join(lines)

    lines.append(HUMAN_BLESSING_SKILL)
    lines.append(PERSONALIZED_BLESSING_RULES)
    lines.append(CUSTOM_REQUEST_RULES)
    lines.append("最后检查一遍：定制需求里的每一条要求是否都已落实、称呼分寸是否得体、是否避开了所有 AI 套话黑名单？确认后直接输出祝福正文本身，不要任何解释。")
    return "\n".join(lines)


def _extract_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(str(item.get("text", "")) for item in content if isinstance(item, dict))
    return str(content or "")


def _clean_ai_output(raw: str) -> str:
    text = raw.strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z]*\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    text = text.strip().strip('"“”「」').strip()
    for prefix in ("祝福语：", "祝福语:", "祝福文案：", "祝福文案:", "文案：", "文案:"):
        if text.startswith(prefix):
            text = text[len(prefix):].strip()
    text = re.sub(r"\n{3,}", "\n\n", text)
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
                "content": "你是一个特别会写微信祝福的真人，说话自然、懂人情世故、从不讲空话套话。严格按要求写出像真人发消息一样的祝福，只输出祝福正文。",
            },
            {"role": "user", "content": _build_prompt(req)},
        ],
        "temperature": 0.92,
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
