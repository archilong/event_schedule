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
  recipient_role: string;
  traits: string;
  hobbies: string;
  memories: string;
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
  { value: "short", label: "字少", hint: "约30字" },
  { value: "medium", label: "中等", hint: "约80字" },
  { value: "long", label: "字多", hint: "约150字" },
];

export const RECIPIENT_ROLE_PRESETS: Array<{ label: string; style?: BlessingStyle }> = [
  { label: "朋友", style: "lively" },
  { label: "闺蜜", style: "lively" },
  { label: "恋人", style: "warm" },
  { label: "长辈", style: "formal" },
  { label: "亲戚", style: "warm" },
  { label: "老师", style: "formal" },
  { label: "领导", style: "formal" },
  { label: "同事", style: "warm" },
  { label: "客户", style: "formal" },
  { label: "孩子", style: "lively" },
];

export const TRAIT_SUGGESTIONS = ["温柔", "开朗", "幽默", "细心", "知性", "浪漫", "低调", "乐天派"];
export const HOBBY_SUGGESTIONS = ["摄影", "旅行", "美食", "音乐", "运动", "阅读", "养花", "游戏"];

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

export function resolveBlessingVisual(kind: BlessingKind, name: string): BlessingVisualTheme {
  if (kind === "birthday") {
    return {
      gradient: "linear-gradient(145deg, #fff7ed 0%, #ffe4d6 38%, #ffd1dc 100%)",
      accent: "#e05263",
      ink: "#4a1d28",
      softInk: "rgba(74, 29, 40, 0.68)",
      sealBg: "linear-gradient(135deg, #f43f5e, #fb923c)",
      kicker: "HAPPY BIRTHDAY",
      heading: "岁岁欢愉 · 生日快乐",
      symbol: "🎂",
      pattern: "radial-gradient(circle at 12% 18%, rgba(244,63,94,0.16) 0 6px, transparent 7px), radial-gradient(circle at 88% 22%, rgba(251,146,60,0.22) 0 8px, transparent 9px), radial-gradient(circle at 82% 82%, rgba(244,63,94,0.14) 0 10px, transparent 11px), radial-gradient(circle at 16% 86%, rgba(251,191,36,0.22) 0 7px, transparent 8px)",
    };
  }
  if (kind === "anniversary") {
    return {
      gradient: "linear-gradient(145deg, #fff1f2 0%, #ffe0e8 46%, #f8d8d8 100%)",
      accent: "#be123c",
      ink: "#4c0519",
      softInk: "rgba(76, 5, 25, 0.68)",
      sealBg: "linear-gradient(135deg, #e11d48, #fb7185)",
      kicker: "HAPPY ANNIVERSARY",
      heading: "时光为证 · 岁岁相伴",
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

const STYLE_LINES: Record<BlessingStyle, string[]> = {
  warm: ["愿你眼里有光、心中有暖，所有期待都开花结果", "愿你被生活温柔以待，平安顺遂、自在欢喜", "愿三餐四季都有暖意，平凡日子也闪闪发光"],
  formal: ["恭祝顺遂安康、诸事圆满，阖家幸福、万事胜意", "敬祝身体康健、事业精进，岁岁安澜、诸事顺遂", "谨祝平安喜乐、福寿康宁，所愿皆成、所行皆坦"],
  lively: ["祝你快乐加倍、好运爆棚，想要的全部都能拥有", "祝你烦恼退退退、快乐冲冲冲，天天都有好心情", "愿你颜值在线、钱包鼓鼓，快乐根本停不下来"],
  literary: ["愿你山河入怀、清风相伴，日子有诗，岁月有光", "愿星辰坠入眼眸，清风写进日常，四季皆有浪漫", "愿时光缓缓、故人如初，山野万里藏不住欢喜"],
  humorous: ["祝你快乐没有上限、烦恼统统下线，好运一路狂飙", "祝你吃不胖晒不黑，工资翻倍睡觉不落枕", "愿你锦鲤附体、欧气满满，躺着也能好事连连"],
  classic: ["愿岁并谢，与友长兮；顺颂时祺，百事从欢", "春祺夏安，秋绥冬禧，愿岁岁常欢愉、年年皆胜意", "山高水长，前程似锦；顺颂春祺，万事胜意"],
};

const FESTIVAL_WISH_MAP: Record<string, string> = {
  春节: "新春大吉，万象更新，愿新岁平安喜乐、阖家团圆、诸事顺遂",
  除夕: "除夕快乐，辞旧迎新，愿灯火可亲、家人围坐、岁岁平安",
  元宵节: "元宵喜乐，愿花好月圆人团圆，日子甜甜蜜蜜",
  清明节: "清明时节，愿春风送暖、山河清明，珍惜当下好春光",
  端午节: "端午安康，愿粽叶飘香带来好运，平安顺遂常伴左右",
  七夕节: "七夕快乐，愿所爱之人常相伴，岁岁年年情意相通",
  中秋节: "中秋快乐，愿月圆人圆事事圆，千里共婵娟、家家有欢笑",
  重阳节: "重阳安康，愿登高望远心怀敞亮，长辈康健、福寿绵长",
  教师节: "教师节快乐，感谢悉心教导与点亮前路，愿桃李芬芳、身体康健",
  国庆节: "国庆快乐，愿山河锦绣、国泰民安，假期自在、笑口常开",
  元旦: "元旦快乐，新年新起点，愿万事可期、所行皆坦途",
  圣诞节: "圣诞快乐，愿圣诞灯火照亮心愿，温暖与惊喜常在",
  冬至: "冬至安康，冬至大如年，愿有热汤暖胃、有灯火暖心、有人相伴",
  小寒: "小寒安康，岁末天寒，愿你添衣保暖、心有暖阳",
  大寒: "大寒安康，寒冬将尽、春色可期，愿保重身体、静候新春",
  立春: "立春快乐，万物复苏，愿新的四季生机盎然、开局顺利",
  雨水: "雨水时节，愿春风化雨润万物，日子蒸蒸日上",
  惊蛰: "惊蛰安康，春雷唤醒万物，愿你活力满满、向上生长",
  春分: "春分快乐，昼夜均分春色好，愿生活张弛有度、丰盈自在",
  谷雨: "谷雨安康，雨生百谷，愿所有努力都在春天扎根",
  立夏: "立夏快乐，夏木成荫，愿心中有热爱、日子有清风",
  小满: "小满安康，人生小满胜万全，愿收获渐丰、知足常乐",
  芒种: "芒种安康，忙有所得、种有所获，耕耘皆有回响",
  夏至: "夏至安康，白昼最长、日光最盛，愿心怀热忱、清凉常伴",
  小暑: "小暑安康，盛夏伊始，愿你心静自然凉、闲时有清风",
  大暑: "大暑安康，酷热当头，愿你防暑有方、心有清凉",
  立秋: "立秋快乐，一叶知秋，愿暑去凉来、收获满满",
  处暑: "处暑安康，暑气渐退，愿清风拂面、烦恼渐消",
  白露: "白露安康，露从今夜白，愿早晚添衣、秋日胜春朝",
  秋分: "秋分快乐，平分秋色，愿收获与美好各占一半",
  寒露: "寒露安康，露气渐凉，愿你珍重身体、心怀暖意",
  霜降: "霜降安康，秋末冬初，愿你柿柿如意、平安顺遂",
  立冬: "立冬安康，万物收藏，愿你藏住温暖、积蓄力量",
  小雪: "小雪安康，初雪将至，愿你三冬温暖、万事胜意",
  大雪: "大雪安康，瑞雪兆丰年，愿你围炉有暖、前路有光",
};

function pick<T>(list: T[], seed: number): T {
  return list[Math.abs(seed) % list.length];
}

function hashSeed(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

export function buildLocalBlessingText(
  input: Omit<BlessingPayload, "previous_text"> & { previous_text?: string },
): string {
  const hasCustom = Boolean(
    input.recipient.trim()
    || input.recipient_role.trim()
    || input.traits.trim()
    || input.hobbies.trim()
    || input.memories.trim(),
  );
  if (!hasCustom) {
    return buildGenericLocalBlessingText(input);
  }
  const seed = hashSeed(`${input.kind}|${input.name}|${input.style}|${input.length}|${input.recipient}|${input.recipient_role}|${input.hobbies}|${input.memories}|${input.previous_text || ""}|${Date.now()}`);
  const role = input.recipient_role.trim();
  const salutation = input.recipient.trim() || (input.kind === "birthday" ? input.name : role);
  const tailPool = input.style === "formal"
    ? ["祝您身体康健，工作顺心，有空多休息。", "祝您平安顺遂，日子过得舒心自在。", "感谢您一直以来的关照，祝您身体健康、诸事顺心。"]
    : ["别太累着自己，累了就歇一歇，想吃啥就去吃。", "希望你天天睡得好、笑口常开，烦心事都绕道走。", "新的一年顺顺利利的，有啥好事别忘了跟我分享。", "日子慢慢过，平平安安就挺好，遇到好事记得多犒劳自己。"];
  const tail = pick(tailPool, seed);
  const detailBits: string[] = [];
  if (input.memories.trim()) detailBits.push(`想起${input.memories.trim()}，到现在还觉得挺开心的。`);
  if (input.hobbies.trim()) detailBits.push(`也祝你${input.hobbies.trim()}玩得尽兴、每次都有好心情。`);

  if (input.kind === "holiday" && input.length === "short") {
    const map: Record<string, string> = {
      春节: "新年快乐！祝您和家人身体健康、团团圆圆！",
      中秋节: "中秋快乐！记得吃月饼，祝您和家人平平安安、和和美美！",
      端午节: "端午安康！记得吃粽子，最近天热注意身体。",
      冬至: "冬至快乐！今天记得吃饺子或汤圆，天冷多穿点！",
      教师节: "老师节日快乐！谢谢您一直以来的教导，祝您身体健康、少操心！",
    };
    const base = map[input.name] || `${input.name}快乐！祝你好好休息、吃好玩好！`;
    const out = input.recipient.trim() ? `${input.recipient.trim()}，${base}` : base;
    return input.emoji ? `${out} 😊` : out;
  }

  if (input.kind === "birthday") {
    const head = `${salutation || input.name}，生日快乐！`;
    if (input.length === "short") return decorate(input, `${head}祝你新的一岁吃嘛嘛香、天天开心，少点烦恼多点惊喜！`);
    if (input.length === "medium") return decorate(input, `${head}又长大一岁啦，今年也辛苦你了。${tail}${detailBits[0] || ""}`);
    return decorate(input, `${head}又长大一岁啦，今年也辛苦你了。${tail}${detailBits.slice(0, 2).join("")}\n\n以后有什么想做的就大胆去试，身边有朋友给你撑腰。`);
  }
  if (input.kind === "anniversary") {
    const head = `${salutation && salutation !== input.name ? `${salutation}，` : ""}${input.name}快乐！`;
    const timeText = input.elapsed_days ? `算下来已经一起走过 ${input.elapsed_days} 天了，` : "";
    if (input.length === "short") return decorate(input, `${head}谢谢你一直在我身边，往后的日子也请多关照！`);
    if (input.length === "medium") return decorate(input, `${head}${timeText}回头看这段时间，最开心的就是大事小事都有人分享。${detailBits[0] || ""}`);
    return decorate(input, `${head}${timeText}谢谢你一直以来的包容和陪伴，跟你在一起的日子都很踏实。${detailBits.join("")}\n\n以后也继续一起好好吃饭、好好生活，遇到什么事都一起商量着来。`);
  }
  const head = `${salutation ? `${salutation}，` : ""}${input.name}快乐！`;
  if (input.length === "short") return decorate(input, `${salutation ? `${salutation}，` : ""}${input.name}快乐，祝你这几天好好放松，吃好玩好！`);
  if (input.length === "medium") return decorate(input, `${head}${input.name}到了，也该好好歇一歇啦。${tail}${detailBits[0] || ""}`);
  return decorate(input, `${head}${tail}${detailBits.join("")}\n\n趁着${input.name}的好日子，约上想见的人好好聚一聚。祝你天天都有好心情！`);
}

function buildGenericLocalBlessingText(input: Omit<BlessingPayload, "previous_text"> & { previous_text?: string }): string {
  const seed = hashSeed(`generic|${input.kind}|${input.name}|${input.style}|${input.length}|${input.previous_text || ""}|${Date.now()}`);
  if (input.kind === "holiday") {
    const shortMap: Record<string, string> = {
      春节: "新春快乐！祝你新的一年平安顺遂、团团圆圆，日子越过越红火！",
      中秋节: "中秋快乐！愿月圆人安，团团圆圆，假期舒心自在！",
      冬至: "冬至快乐！记得吃点热乎的饺子或汤圆，天冷了注意保暖，平安顺遂！",
      端午节: "端午安康！愿粽香带来好运气，假期好好休息，平安顺遂！",
    };
    if (input.length === "short") {
      return decorate(input, shortMap[input.name] || `${input.name}快乐！祝你平安顺遂、舒心自在，每天都有好心情！`);
    }
    const core = FESTIVAL_WISH_MAP[input.name] || `${input.name}快乐，愿你平安康健、心情舒畅`;
    if (input.length === "long") {
      return decorate(input, `${core}。\n\n节日的好意头，就是图个平安喜乐、心里踏实。愿这段日子有好的风景、好的心情，把日子过得从容又充实。`);
    }
    return decorate(input, `${core}。愿你在这个美好的时节里，平安康健、心情舒畅，把日子过得温暖而有滋味。`);
  }
  if (input.kind === "birthday") {
    const shortPool = ["生日快乐！祝你新的一岁平安顺遂、喜乐常伴，天天都有好心情。", "生日快乐！愿新的一岁吃好睡好、少点烦恼、多点开心！"];
    if (input.length === "short") return decorate(input, pick(shortPool, seed));
    const basePool: Record<BlessingStyle, string[]> = {
      warm: ["生日快乐！祝新的一岁平平安安、顺顺利利，日子有滋有味，天天都有小开心。", "生日快乐！愿你新的一岁吃得香、睡得好，烦恼少一点，开心多一点。"],
      formal: ["生日快乐！祝您新的一岁身体健康、诸事顺遂，生活舒心自在，工作从容有序。"],
      lively: ["生日快乐！祝你新的一岁快乐不打折、好运不断线，想吃就吃、想歇就歇！"],
      literary: ["生日快乐！新的一岁，愿晨昏有暖意、四季有清欢，日子干净明朗，步步都有新风景。"],
      humorous: ["生日快乐！祝你新的一岁怎么吃都不胖、熬夜也不困，工资悄悄涨、烦恼全跑光！"],
      classic: ["生辰吉乐，顺颂时宜。愿新岁康宁常伴，诸事清安。"],
    };
    const base = pick(basePool[input.style] || basePool.warm, seed);
    if (input.length === "long") {
      return decorate(input, `${base}\n\n新的一岁不用给自己太大压力，按自己的节奏慢慢来。愿你身边常有善意与温暖，想要的都慢慢实现，每一天都过得踏实又开心。`);
    }
    return decorate(input, base);
  }
  if (input.length === "short") {
    return decorate(input, "纪念日快乐！值得纪念的一天，愿往后的日子平安顺遂、常有欢喜。");
  }
  const base = pick([
    "纪念日快乐！值得纪念的一天，值得好好庆祝。愿往后的日子平安顺心、常有欢喜，把平凡的小日子过得有滋有味。",
    "纪念日快乐！每一个值得记住的日子，都是生活里的小确幸。祝往后的日子顺顺利利、温暖常在。",
  ], seed);
  if (input.length === "long") {
    return decorate(input, `${base}\n\n值得纪念的日子，也值得把这份好心情延续下去。愿往后的时光不慌不忙、有滋有味，每一步都走得踏实，每一天都有新的期待。`);
  }
  return decorate(input, base);
}

function decorate(input: { kind: BlessingKind; emoji: boolean }, text: string): string {
  if (!input.emoji) return text;
  const suffix = input.kind === "birthday" ? " 🎂" : input.kind === "anniversary" ? " 💕" : " 😊";
  return `${text}${suffix}`;
}
