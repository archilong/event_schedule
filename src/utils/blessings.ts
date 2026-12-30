export type BlessingKind = "birthday" | "anniversary" | "holiday";
export type BlessingStyle = "warm" | "formal" | "lively" | "literary" | "humorous" | "classic";
export type BlessingLength = "short" | "medium" | "long";

export interface BlessingPayload {
  kind: BlessingKind;
  name: string;
  date_label?: string;
  notes?: string;
  age?: number | null;
  years?: number | null;
  elapsed_days?: number | null;
  recipient: string;
  custom_request: string;
  style: BlessingStyle;
  length: BlessingLength;
  emoji: boolean;
  previous_text?: string;
}

export interface BlessingResponse {
  text: string;
  source: "ai" | "template";
  char_count: number;
}

export const BLESSING_STYLES: Array<{ value: BlessingStyle; label: string }> = [
  { value: "warm", label: "温馨走心" },
  { value: "formal", label: "正式得体" },
  { value: "lively", label: "活泼俏皮" },
  { value: "literary", label: "文艺诗意" },
  { value: "humorous", label: "幽默风趣" },
  { value: "classic", label: "典雅古风" },
];

export const BLESSING_LENGTHS: Array<{ value: BlessingLength; label: string; hint: string }> = [
  { value: "short", label: "简短", hint: "约30字" },
  { value: "medium", label: "适中", hint: "约80字" },
  { value: "long", label: "长文", hint: "约150字" },
];

export const CUSTOM_REQUEST_SUGGESTIONS = [
  "用排比句写",
  "祝身体健康少熬夜",
  "感谢一直以来的照顾",
  "提到家人顺带问好",
  "约有空一起吃饭",
  "适合发群里或朋友圈",
];

export function getRecipientSuggestions(kind: BlessingKind, defaultRecipient?: string): string[] {
  const cleanDefault = (defaultRecipient || "").trim();
  const base = kind === "birthday"
    ? ["老妈", "老爸", "老师", "好朋友"]
    : kind === "anniversary"
      ? ["亲爱的", "老婆", "老公", "搭档", "老友"]
      : ["爸妈", "老师", "领导", "好朋友", "家人群"];

  const out: string[] = [];
  if (kind === "birthday" && cleanDefault && cleanDefault.length <= 16 && !/生日/.test(cleanDefault)) {
    out.push(cleanDefault);
  }
  for (const item of base) {
    if (!out.includes(item)) out.push(item);
    if (out.length >= 5) break;
  }
  return out;
}

export function getCustomRequestSuggestions(kind: BlessingKind): string[] {
  if (kind === "birthday") {
    return [
      "用排比句写",
      "祝身体健康少熬夜",
      "祝工作顺心涨工资",
      "感谢一直以来的照顾",
      "约有空一起吃饭",
      "提到家人顺带问好",
    ];
  }
  if (kind === "anniversary") {
    return [
      "用排比句写",
      "写给伴侣更温柔些",
      "感谢包容与陪伴",
      "回顾一路成长与收获",
      "约顿好饭或小旅行庆祝",
    ];
  }
  return [
    "用排比句写",
    "祝身体健康多休息",
    "顺便给家人问好",
    "感谢一直以来的关照",
    "适合发群里或朋友圈",
  ];
}

export interface BlessingVisualTheme {
  gradient: string;
  accent: string;
  ink: string;
  softInk: string;
  sealBg: string;
  kicker: string;
  heading: string;
  symbol: string;
  pattern: string;
}

export type BlessingSkinId = "default" | "cream" | "crimson" | "ink";

export const BLESSING_SKINS: Array<{ value: BlessingSkinId; label: string }> = [
  { value: "default", label: "主题原色" },
  { value: "cream", label: "奶油暖白" },
  { value: "crimson", label: "红金喜庆" },
  { value: "ink", label: "墨绿清雅" },
];

export function resolveSkinVisual(
  kind: BlessingKind,
  name: string,
  skin: BlessingSkinId = "default",
): BlessingVisualTheme {
  const base = resolveBlessingVisual(kind, name);
  if (skin === "default") return base;
  if (skin === "cream") {
    return {
      ...base,
      gradient: "linear-gradient(145deg, #fffdf7 0%, #fbf2df 55%, #f5e6c8 100%)",
      accent: "#b45309",
      ink: "#3b2b1a",
      softInk: "rgba(59, 43, 26, 0.66)",
      sealBg: "linear-gradient(135deg, #d97706, #b45309)",
      pattern: "radial-gradient(circle at 12% 18%, rgba(217,119,6,0.1) 0 10px, transparent 11px), radial-gradient(circle at 88% 84%, rgba(217,119,6,0.1) 0 14px, transparent 15px)",
    };
  }
  if (skin === "crimson") {
    return {
      ...base,
      gradient: "linear-gradient(145deg, #fff5f2 0%, #fbd5cd 48%, #f6b8ad 100%)",
      accent: "#b91c1c",
      ink: "#4a0d0d",
      softInk: "rgba(74, 13, 13, 0.68)",
      sealBg: "linear-gradient(135deg, #b91c1c, #d97706)",
      pattern: "radial-gradient(circle at 10% 16%, rgba(185,28,28,0.12) 0 10px, transparent 11px), radial-gradient(circle at 90% 84%, rgba(217,119,6,0.16) 0 14px, transparent 15px)",
    };
  }
  return {
    ...base,
    gradient: "linear-gradient(145deg, #f6faf7 0%, #e1eee7 52%, #d4e6dc 100%)",
    accent: "#166534",
    ink: "#142e20",
    softInk: "rgba(20, 46, 32, 0.66)",
    sealBg: "linear-gradient(135deg, #166534, #0f766e)",
    pattern: "radial-gradient(circle at 88% 16%, rgba(22,101,52,0.12) 0 14px, transparent 15px), radial-gradient(circle at 14% 86%, rgba(15,118,110,0.12) 0 12px, transparent 13px)",
  };
}

export function resolveBlessingVisual(kind: BlessingKind, name: string): BlessingVisualTheme {
  if (kind === "birthday") {
    return {
      gradient: "linear-gradient(145deg, #fff7ed 0%, #ffe4d6 38%, #ffd1dc 100%)",
      accent: "#e05263",
      ink: "#4a1d28",
      softInk: "rgba(74, 29, 40, 0.68)",
      sealBg: "linear-gradient(135deg, #f43f5e, #fb923c)",
      kicker: "HAPPY BIRTHDAY",
      heading: "生日快乐",
      symbol: "🎂",
      pattern: "radial-gradient(circle at 12% 18%, rgba(244,63,94,0.16) 0 6px, transparent 7px), radial-gradient(circle at 88% 22%, rgba(251,146,60,0.22) 0 8px, transparent 9px), radial-gradient(circle at 82% 82%, rgba(244,63,94,0.14) 0 10px, transparent 11px), radial-gradient(circle at 16% 86%, rgba(251,191,36,0.22) 0 7px, transparent 8px)",
    };
  }
  if (kind === "anniversary") {
    const cleanName = name.trim();
    return {
      gradient: "linear-gradient(145deg, #fff1f2 0%, #ffe0e8 46%, #f8d8d8 100%)",
      accent: "#be123c",
      ink: "#4c0519",
      softInk: "rgba(76, 5, 25, 0.68)",
      sealBg: "linear-gradient(135deg, #e11d48, #fb7185)",
      kicker: "ANNIVERSARY",
      heading: cleanName || "纪念日快乐",
      symbol: "💌",
      pattern: "radial-gradient(circle at 14% 20%, rgba(225,29,72,0.14) 0 9px, transparent 10px), radial-gradient(circle at 86% 16%, rgba(244,114,182,0.18) 0 7px, transparent 8px), radial-gradient(circle at 86% 84%, rgba(225,29,72,0.14) 0 11px, transparent 12px)",
    };
  }

  if (/春节|除夕|元旦|小年|腊八|元宵|国庆/.test(name)) {
    return {
      gradient: "linear-gradient(145deg, #fff8eb 0%, #fde9c8 45%, #fbd6a2 100%)",
      accent: "#b91c1c",
      ink: "#5c1212",
      softInk: "rgba(92, 18, 18, 0.7)",
      sealBg: "linear-gradient(135deg, #b91c1c, #ef4444)",
      kicker: "FESTIVE BLESSING",
      heading: name,
      symbol: "🏮",
      pattern: "radial-gradient(circle at 10% 15%, rgba(185,28,28,0.12) 0 10px, transparent 11px), radial-gradient(circle at 90% 85%, rgba(185,28,28,0.14) 0 14px, transparent 15px)",
    };
  }
  if (/中秋|圣诞|重阳|冬至|教师节|感恩/.test(name)) {
    return {
      gradient: "linear-gradient(145deg, #fdfbf3 0%, #f5ecd7 52%, #e8f0e4 100%)",
      accent: name === "圣诞节" ? "#15803d" : "#a16207",
      ink: "#2f2817",
      softInk: "rgba(47, 40, 23, 0.68)",
      sealBg: name === "圣诞节" ? "linear-gradient(135deg, #15803d, #dc2626)" : "linear-gradient(135deg, #ca8a04, #eab308)",
      kicker: "SEASON'S GREETINGS",
      heading: name,
      symbol: name === "中秋节" ? "🌕" : name === "教师节" ? "🌻" : name === "圣诞节" ? "🎄" : "🌿",
      pattern: "radial-gradient(circle at 88% 14%, rgba(202,138,4,0.16) 0 16px, transparent 17px), radial-gradient(circle at 12% 86%, rgba(202,138,4,0.12) 0 12px, transparent 13px)",
    };
  }
  return {
    gradient: "linear-gradient(145deg, #f4f8ff 0%, #e3edff 48%, #e8f4f1 100%)",
    accent: "#2563eb",
    ink: "#172554",
    softInk: "rgba(23, 37, 84, 0.68)",
    sealBg: "linear-gradient(135deg, #2563eb, #14b8a6)",
    kicker: "BLESSING CARD",
    heading: name,
    symbol: "🍃",
    pattern: "radial-gradient(circle at 86% 16%, rgba(37,99,235,0.12) 0 14px, transparent 15px), radial-gradient(circle at 12% 84%, rgba(20,184,166,0.14) 0 16px, transparent 17px)",
  };
}

const ELDER_OR_FORMAL_RE = /老师|教授|主任|领导|经理|总|老板|师傅|师母|师父|导师|博士|院长|校长|爸|妈|父|母|爷|奶|外公|外婆|姥|叔|姨|姑|舅|伯|婶|长辈|前辈|阿姨|叔叔/;
const ROMANTIC_RE = /爱|恋|结婚|领证|在一起|老婆|老公|媳妇|对象|宝贝|亲爱的|夫人|先生|相恋|求婚|婚礼|情侣|恋爱|蜜月/;

const FESTIVAL_WISH_MAP: Record<string, string> = {
  春节: "新年快乐！祝新的一年平平安安、团团圆圆，家里热热闹闹，日子越过越顺心",
  除夕: "除夕快乐！忙了一整年，今晚好好和家人围坐吃顿热乎饭，新的一年平安顺心",
  元宵节: "元宵节快乐！记得吃碗热腾腾的汤圆，愿今年团圆顺心，日子甜甜蜜蜜",
  清明节: "清明时节，春风渐暖，愿你在怀念与忙碌之余，也好好走走看看好春光，照顾好自己",
  端午节: "端午安康！记得吃个喜欢口味的粽子，趁着假期好好歇一歇，平安顺心",
  七夕节: "七夕快乐！愿日常里总有温柔和挂念，把普通的小日子过得有滋有味",
  中秋节: "中秋快乐！今晚记得抬头看看月亮、吃块月饼，愿人团圆、心安稳，假期舒心自在",
  重阳节: "重阳安康！秋高气爽的好时节，愿身体健康、心情敞亮，家人也都平平安安",
  教师节: "教师节快乐！感谢一直以来的用心指引与耐心陪伴，祝身体健康、少操点心，每天都顺心自在",
  国庆节: "国庆快乐！好好享受难得的假期，不管出门看风景还是在家躺平，都祝你玩得尽兴、休息到位",
  元旦: "元旦快乐！新的一年翻开新一页，祝身体健健康康，想做的事都能一步步稳稳做成",
  圣诞节: "圣诞快乐！天冷了记得多穿点，愿这个冬夜有热饮、有灯火，也有突如其来的好心情",
  冬至: "冬至快乐！今天记得吃顿热乎的饺子或汤圆，别凑合。天冷了多添衣，注意保暖",
  小寒: "小寒安康！一年里最冷的时候到了，出门多穿点，记得喝热汤、早点睡，平安过冬",
  大寒: "大寒安康！再冷几天春天就近了，这段时间多注意保暖休息，平平安安迎接新年",
  立春: "立春快乐！春天开头啦，祝你新的一季精神饱满、事情顺顺利利，好消息接连来",
  雨水: "雨水时节，春意渐浓，愿日子像春雨一样润物细无声，不慌不忙越过越顺",
  惊蛰: "惊蛰安康！春雷一响万物醒，祝你这段时间元气满满、状态在线，手头的事稳步推进",
  春分: "春分快乐！白昼渐长、春光正好，愿工作与生活张弛有度，既有干劲也有闲情",
  谷雨: "谷雨安康！春天最后一个节气，愿这段时间的认真付出，都能慢慢扎根、开花结果",
  立夏: "立夏快乐！夏天正式上线，祝你保持热爱和好胃口，日子清爽舒心",
  小满: "小满安康！人生小满最自在，不贪多、不内耗，愿你收获渐丰、知足常乐",
  芒种: "芒种安康！忙有所得、种有所获，愿每一份用心都能收到踏实的回响",
  夏至: "夏至安康！白昼最长的一天，记得注意防暑多喝水，愿你心静舒坦、顺顺当当",
  小暑: "小暑安康！盛夏刚开始，天热别太累着自己，多吃点清爽的，保持好心情",
  大暑: "大暑安康！酷暑当头，出门注意防晒补水，忙完早点吹空调歇一歇，一切从容顺利",
  立秋: "立秋快乐！暑气慢慢要退了，记得吃顿好的“贴秋膘”，愿下半年顺顺利利、收获满满",
  处暑: "处暑安康！天渐渐凉快下来，愿烦心事也跟着暑气一起散掉，日子清爽自在",
  白露: "白露安康！早晚温差变大了，出门记得带件外套，照顾好身体，秋日舒心",
  秋分: "秋分快乐！昼夜平分、秋色正好，愿你忙中有闲、收获满满，日子安稳又丰盛",
  寒露: "寒露安康！露水渐凉，注意早晚保暖、多喝热水，愿你身暖心安、诸事顺遂",
  霜降: "霜降安康！深秋转冷啦，记得加衣保暖、吃点暖胃的，平平安安迎接冬天",
  立冬: "立冬安康！天正式冷下来了，今天记得吃点热乎补补身子，愿整个冬天温暖踏实",
  小雪: "小雪安康！初冬寒意渐浓，注意添衣防寒，愿三冬暖和、日子安稳顺心",
  大雪: "大雪安康！大雪时节宜吃暖食、早休息，愿你天寒心暖、平平安安",
};

function stripTrailingEmoji(text: string): string {
  return (text || "").replace(/[\s🎂💕✨😊🎉🏮🌕🌻🎄🌿🍃]+$/g, "").trim();
}

function hashSeed(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

function pickNonRepeating(list: string[], seed: number, previousText?: string): string {
  if (!list.length) return "";
  const prevClean = stripTrailingEmoji(previousText || "");
  const filtered = list.filter((item) => stripTrailingEmoji(item) !== prevClean);
  const pool = filtered.length ? filtered : list;
  return pool[Math.abs(seed) % pool.length];
}

function decorate(kind: BlessingKind, emoji: boolean, text: string, romantic = false): string {
  if (!emoji) return text;
  const suffix = kind === "birthday" ? " 🎂" : kind === "anniversary" ? (romantic ? " 💕" : " ✨") : " ✨";
  return `${text}${suffix}`;
}

export function buildLocalBlessingText(
  input: Omit<BlessingPayload, "previous_text"> & { previous_text?: string },
): string {
  const salutation = input.recipient.trim();
  const customReq = input.custom_request.trim();
  const hasCustom = Boolean(salutation || customReq);
  const seed = hashSeed(`${hasCustom ? "c" : "g"}|${input.kind}|${input.name}|${input.style}|${input.length}|${salutation}|${customReq}|${input.previous_text || ""}|${Date.now()}`);

  if (!hasCustom) {
    return buildGenericLocalBlessingText(input, seed);
  }

  const respectful = input.style === "formal" || ELDER_OR_FORMAL_RE.test(`${salutation} ${customReq}`);
  const pronoun = respectful ? "您" : "你";
  const prefix = salutation ? `${salutation}，` : "";

  if (input.kind === "holiday") {
    const isTeachersDay = input.name === "教师节";
    const hasTeacher = /老师/.test(salutation);
    if (input.length === "short") {
      const candidates = isTeachersDay && hasTeacher
        ? [
            `${prefix}节日快乐！感谢您一直以来的用心指引，祝您身体健康、少操点心！`,
            `${prefix}节日快乐！辛苦了，祝您每天顺心自在、身体健健康康！`,
          ]
        : input.style === "formal"
          ? [
              `${prefix}${input.name}快乐！祝您身体健康、诸事顺遂，节日舒心自在。`,
              `${prefix}${input.name}安康！祝您假期休息愉快，平安顺遂。`,
            ]
          : input.style === "lively"
            ? [
                `${prefix}${input.name}快乐！赶紧放下手头事好好放松一下，吃好玩好呀！`,
                `${prefix}${input.name}快乐！祝${pronoun}今天好运在线、开心加倍！`,
              ]
            : input.style === "humorous"
              ? [
                  `${prefix}${input.name}快乐！今天别的先不管，吃顿好的、睡个懒觉最重要！`,
                  `${prefix}${input.name}快乐！祝${pronoun}烦恼自动放假、快乐全天候在线！`,
                ]
              : [
                  `${prefix}${input.name}快乐！祝${pronoun}平安顺遂、好好休息，每天都有好心情！`,
                  `${prefix}${input.name}快乐！记得照顾好自己，一切顺顺利利！`,
                ];
      return decorate("holiday", input.emoji, pickNonRepeating(candidates, seed, input.previous_text));
    }
    const rawCore = FESTIVAL_WISH_MAP[input.name] || `${input.name}快乐！愿这个好时节带给你好心情，平平安安、顺顺利利`;
    const core = respectful ? rawCore.replace(/你/g, "您") : rawCore;
    const medCandidates = respectful
      ? [
          `${prefix}${core}。平时事务繁忙，也请您趁着好时节多休息，祝身体康健、诸事顺心。`,
          `${prefix}${input.name}快乐！诚挚祝您和家人平安健康、顺遂舒心，日常安稳自在。`,
        ]
      : [
          `${prefix}${core}。愿${pronoun}在这个好时节里平安顺心，有空好好歇一歇，把日子过得温暖有滋味。`,
          `${prefix}${core}。忙归忙，记得照顾好自己的胃和作息，祝${pronoun}这段时间事事顺手、天天舒心。`,
        ];
    const base = pickNonRepeating(medCandidates, seed, input.previous_text);
    const full = input.length === "long"
      ? `${base}\n\n节日的好意头，说到底就是图个平安踏实、心里舒坦。愿这段时间有好风景、好心情，把日子过得从容又充实。`
      : base;
    return decorate("holiday", input.emoji, full);
  }

  if (input.kind === "birthday") {
    const head = salutation ? `${salutation}，生日快乐！` : "生日快乐！";
    let candidates: string[];
    if (respectful) {
      candidates = input.length === "short"
        ? [`${head}祝您新的一岁身体健康、诸事顺遂，每天都顺心自在。`, `${head}祝您新一岁平安康健、少操点心，生活安稳舒心。`]
        : input.length === "long"
          ? [`${head}先祝您今天开心自在，吃顿可口的饭菜。\n\n一直很惦记您，平时忙碌之余千万别太累着自己。祝您新的一岁身体硬朗、睡眠安稳，工作和生活都顺顺利利，常有舒心事。`]
          : [`${head}一直很感谢您的照顾和指引。祝您新的一岁身体健健康康，平时别太劳累，有空多休息，每天都有好心情。`, `${head}祝您在新的一岁里平安康健、事事顺心。忙碌之余记得劳逸结合，愿您每天都过得踏实舒坦。`];
    } else if (input.style === "humorous") {
      candidates = input.length === "short"
        ? [`${head}祝你新的一岁怎么吃都不胖、熬夜也不困，工资悄悄涨！`, `${head}祝你钱包越来越厚、烦恼自动下线，好运一路开挂！`]
        : input.length === "long"
          ? [`${head}又到了可以理直气壮吃蛋糕、买喜欢东西的好日子，今天谁劝你省钱都别理！\n\n新的一岁祝你全套好运配齐：工作效率翻倍、周末无人打扰、胃口好还不长胖，存款一路向上！`]
          : [`${head}新的一岁就不说虚的了：祝你干活一次过、加班远离你，吃夜宵不长肉、睡眠质量拉满，卡里余额蹭蹭涨！`];
    } else if (input.style === "lively") {
      candidates = input.length === "short"
        ? [`${head}新的一岁祝你快乐不打折、好运不断线，今天必须吃顿好的！`, `${head}祝你新的一岁钱包鼓鼓、烦恼清空，天天元气满满！`]
        : input.length === "long"
          ? [`${head}今天最重要的事就是开开心心吃顿好的，其他事全往后排！\n\n新的一岁祝你状态一直在线：工作顺手不内耗，周末想睡几点睡几点，想去的风景都能出发！`]
          : [`${head}今年也辛苦啦，今天你最大，赶紧吃顿喜欢的犒劳自己！祝新的一岁加班越来越少、好消息越来越多！`];
    } else {
      candidates = input.length === "short"
        ? [`${head}祝你新的一岁吃好睡好、平平安安，烦心事少一点、开心多一点！`, `${head}祝新的一岁顺顺利利、身体健健康康，天天都有好心情！`]
        : input.length === "long"
          ? [`${head}这一年忙忙碌碌也辛苦你了，今天记得吃顿喜欢的，好好开心一下。\n\n新的一岁希望你睡得好、笑得开，别太累着自己。愿你身边常有暖意，日子越过越踏实舒心。`]
          : [`${head}这一年也辛苦你了，别总把弦绷得太紧。祝你新的一岁吃得香睡得好，少加点班多歇一歇，想做的事都能稳稳做成。`, `${head}新的一岁不用给自己太大压力，按自己的节奏慢慢来。祝你平平安安、顺顺利利，有啥好事别忘了跟我分享。`];
    }
    return decorate("birthday", input.emoji, pickNonRepeating(candidates, seed, input.previous_text));
  }

  const romantic = ROMANTIC_RE.test(`${input.name} ${salutation} ${customReq} ${input.notes || ""}`);
  const cleanName = input.name.trim();
  const titleWish = cleanName ? (cleanName.endsWith("快乐") ? `${cleanName}！` : `${cleanName}快乐！`) : "纪念日快乐！";
  const head = salutation && salutation !== cleanName ? `${salutation}，${titleWish}` : titleWish;
  const timeText = romantic && input.elapsed_days
    ? `算下来已经一起走过 ${input.elapsed_days} 天了，`
    : input.years
      ? `一转眼已经第 ${input.years} 周年了，`
      : "";

  const candidates = romantic
    ? input.length === "short"
      ? [`${head}谢谢你一直在身边，往后的日子也一起好好生活！`, `${head}有你在的日子总是特别踏实，以后继续多多关照！`]
      : input.length === "long"
        ? [`${head}${timeText}回头看这一路，最踏实的事就是大事小事都有你一起商量、一起分享。\n\n谢谢你一直以来的包容和陪伴，也希望我们以后继续好好吃饭、好好生活，把每一个普通的日子都过得暖暖的。`]
        : [`${head}${timeText}回头看这段时间，最开心的就是大事小事都有人分享。谢谢你一直以来的包容和陪伴，往后也继续一起好好生活。`]
    : input.length === "short"
      ? [`${head}值得记住的一天，祝${pronoun}往后一切顺顺利利、常有好心情！`, `${head}又是一个重要节点，祝接下来步步踏实、越来越好！`]
      : input.length === "long"
        ? [`${head}${timeText}回看这一路走来的点滴，每一步付出都算数。\n\n祝${pronoun}在新的阶段里身体健康、状态在线，顺心的事越来越多，稳稳收获属于自己的精彩。`]
        : [`${head}${timeText}这么值得记住的日子，值得好好庆祝一下。祝${pronoun}往后顺顺利利、心里踏实，把每一天都过得充实舒心。`];
  return decorate("anniversary", input.emoji, pickNonRepeating(candidates, seed, input.previous_text), romantic);
}

function buildGenericLocalBlessingText(
  input: Omit<BlessingPayload, "previous_text"> & { previous_text?: string },
  seed: number,
): string {
  if (input.kind === "holiday") {
    if (input.length === "short") {
      const map: Record<string, string[]> = {
        春节: ["新年快乐！祝新的一年平平安安、团团圆圆，日子越过越红火！", "新春快乐！祝今年身体硬朗、兜里有钱、心里踏实！"],
        中秋节: ["中秋快乐！记得吃块月饼、看看月亮，愿人团圆、心舒坦！", "中秋快乐！祝假期休息到位、团团圆圆，天天好心情！"],
        冬至: ["冬至快乐！今天记得吃热乎的饺子或汤圆，天冷多穿点！", "冬至安康！别凑合点冷外卖，吃顿热乎的暖暖胃，注意保暖！"],
        端午节: ["端午安康！记得吃粽子，趁假期好好歇一歇，平安顺心！", "端午安康！祝假期自在放松，吃好喝好，诸事顺顺利利！"],
      };
      const pool = map[input.name] || [
        `${input.name}快乐！祝平安顺遂、舒心自在，每天都有好心情！`,
        `${input.name}快乐！忙里偷闲好好放松一下，照顾好自己！`,
      ];
      return decorate("holiday", input.emoji, pickNonRepeating(pool, seed, input.previous_text));
    }
    const core = FESTIVAL_WISH_MAP[input.name] || `${input.name}快乐！愿这个好时节带给你好心情，平平安安、顺顺利利`;
    const base = pickNonRepeating([
      `${core}。愿你在这个好时节里平安顺心，有空好好歇一歇，把日子过得温暖有滋味。`,
      `${core}。忙归忙，记得照顾好自己的胃和作息，祝这段时间事事顺手、天天舒心。`,
    ], seed, input.previous_text);
    const full = input.length === "long"
      ? `${base}\n\n节日的好意头，说到底就是图个平安踏实、心里舒坦。愿这段时间有好风景、好心情，把日子过得从容又充实。`
      : base;
    return decorate("holiday", input.emoji, full);
  }

  if (input.kind === "birthday") {
    const pools: Record<BlessingStyle, { short: string[]; medium: string[]; long: string[] }> = {
      warm: {
        short: ["生日快乐！新的一岁祝你吃好睡好，烦恼少一点，开心多一点。", "生日快乐！祝新的一岁平平安安、顺顺利利，天天都有好心情。"],
        medium: [
          "生日快乐！新的一岁不用给自己太大压力，按自己的节奏慢慢来就好。祝你身体健健康康，吃得香睡得踏实，平常日子也能过得热气腾腾。",
          "生日快乐！又迎来新的一岁，祝你少点烦心事，多点顺心事。忙的时候有人搭把手，闲的时候有好心情，每天都过得舒坦自在。",
        ],
        long: ["生日快乐！又是一年新开始，先祝你今天吃顿喜欢的、好好开心一下。\n\n新的一岁不用事事逞强，累了就歇一歇。愿你身体健康、睡眠安稳，平凡的小日子也常有让人嘴角上扬的小惊喜。"],
      },
      formal: {
        short: ["生日快乐！祝您新的一岁身体健康、诸事顺遂，生活舒心自在。", "生日快乐！祝您新一岁平安康健、工作顺心，事事从容有序。"],
        medium: ["生日快乐！祝您新的一岁身体健康、精神饱满，工作与生活都顺心顺意。平时忙碌之余也请多注意休息，愿日常安稳舒心。"],
        long: ["生日快乐！真诚祝您新的一岁身体健康、精力充沛，一切都顺顺利利。\n\n平时事务繁忙，也希望您能多留些时间给自己，注意劳逸结合。祝您往后工作从容有序、生活安稳舒心。"],
      },
      lively: {
        short: ["生日快乐！新的一岁祝你快乐不打折、好运不断线，天天笑哈哈！", "生日快乐！祝你新的一岁钱包鼓鼓、烦恼清空，想吃啥就吃啥！"],
        medium: ["生日快乐！新的一岁必须元气拉满！祝你快乐不打折、好运不断线，加班越来越少，好消息越来越多，想吃的都能吃到！"],
        long: ["生日快乐！今天最重要的任务就是吃好喝好、开开心心，其他事都先靠边站！\n\n新的一岁祝你状态一直在线：工作顺手不内耗，周末睡到自然醒，刷到的都是好消息，遇到的都是合拍的人！"],
      },
      literary: {
        short: ["生日快乐。愿新的一岁晨昏有暖，四季清欢，日子干净明朗。", "生日快乐。愿新一岁如春风拂面，不疾不徐，步步皆有好光景。"],
        medium: ["生日快乐。新的一岁，愿你把急促的日子过得缓一些，有好天气可赏，有热茶可饮，心事落得安稳，所行之处常有清风与好风景。"],
        long: ["生日快乐。一岁是一段新的旅程，愿你带着从容与好奇，慢慢走进下一季风景。\n\n不必事事求满，有几分热闹，也留几分安静给自己。愿往后的晨昏都有暖意，把普通的一日三餐过出安稳的味道。"],
      },
      humorous: {
        short: ["生日快乐！祝你新的一岁怎么吃都不胖、熬夜也不困，工资悄悄涨！", "生日快乐！愿你钱包和头发一样丰厚，烦恼和体重一样往下掉！"],
        medium: ["生日快乐！新的一岁就不说虚的了：祝你卡里余额蹭蹭涨、睡觉一沾枕头就着、出门永远绿灯，所有糟心事自动绕道十公里！"],
        long: ["生日快乐！又到了可以理直气壮吃蛋糕、买喜欢东西的好日子，今天谁劝你省钱都别听！\n\n新的一岁祝你解锁全套顶配好运：干活效率翻倍、周末没人找、体重稳如泰山但存款一路狂飙！"],
      },
      classic: {
        short: ["生辰吉乐，顺颂时宜。愿新岁康宁，诸事清安。", "良辰生喜，愿新岁安康顺遂，四时皆安。"],
        medium: ["生辰吉乐，顺颂时宜。愿新岁身心康健、心境澄明，日常清安自得，所行皆顺。"],
        long: ["生辰吉乐，顺颂时宜。一岁一礼，皆是新章。\n\n愿新岁起居安泰、身心康宁，忙时从容有度，闲时清欢自得。四季流转之间，诸事平顺安稳。"],
      },
    };
    const bucket = pools[input.style] || pools.warm;
    return decorate("birthday", input.emoji, pickNonRepeating(bucket[input.length], seed, input.previous_text));
  }

  const annivPools: Record<BlessingLength, string[]> = {
    short: [
      "纪念日快乐！值得记住的一天，愿往后的日子平安顺心、常有欢喜。",
      "纪念日快乐！愿每一个重要节点都有好光景，日子越过越有盼头。",
    ],
    medium: [
      "纪念日快乐！值得记住的日子，就该好好庆祝一下。愿往后的时光不慌不忙、温暖踏实，把平凡的小日子过得有滋有味。",
      "纪念日快乐！生活里正是这些值得纪念的时刻，让平淡的日子有了温度。祝接下来一切顺顺利利，心里安稳，常有好消息。",
    ],
    long: [
      "纪念日快乐！走到今天这一站，值得给自己和这份记忆好好点个赞。\n\n愿往后的日子里，脚步稳当、心里踏实，顺心的事越来越多，烦心的事越来越少。把好心情延续到之后的每一天。",
    ],
  };
  return decorate("anniversary", input.emoji, pickNonRepeating(annivPools[input.length], seed, input.previous_text), false);
}
