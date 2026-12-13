import {
  BalancedTranslation,
  BalancedTranslationItem,
  ProviderTranslationType,
  defineProvider,
} from "@zenith-anime/sdk";

interface StudioPreset {
  id: string;
  displayName: string;
  shortName: string;
  type: ProviderTranslationType;
  logoPath?: string;
  aliases: string[];
}

const PAREN_AND_BRACKETS_REGEX = /[\[(].*?[\])]/g;
const NOISE_SUFFIX_REGEX =
  /\b(озвучка|дубляж|субтитры|многоголосый|двухголосый|закадровый|полный дубляж|vo|sub|dub)\b/gi;
const COLLABORATION_SEPARATOR =
  /\s+(?:&|and|feat\.?|ft\.?|[xх]|(?<!https?:)\/|\+|и|при уч\.?|при участии|with)\s+|,\s*/i;

const PRESET_STUDIOS: StudioPreset[] = [
  {
    id: "anilibria",
    displayName: "AniLibria",
    shortName: "AL",
    type: "VO",
    logoPath: "assets/anilibria.svg",
    aliases: ["anilibria", "анилибрия", "anilib", "анилюбрия", "anilibria.tv"],
  },
  {
    id: "studio_band",
    displayName: "Studio Band",
    shortName: "СБ",
    type: "DUB",
    aliases: ["studio band", "studioband", "студийная банда", "студийнаябанда", "банда"],
  },
  {
    id: "crunchyroll",
    displayName: "Crunchyroll",
    shortName: "CR",
    type: "SUB",
    logoPath: "assets/crunchyroll.svg",
    aliases: ["crunchyroll", "кранчиролл", "кранчи", "cr"],
  },
  {
    id: "dream_cast",
    displayName: "Dream Cast",
    shortName: "DC",
    type: "DUB",
    aliases: ["dream cast", "dreamcast", "дрим каст", "дримкаст"],
  },
  {
    id: "shiza_project",
    displayName: "SHIZA Project",
    shortName: "SP",
    type: "VO",
    aliases: ["shiza project", "shizaproject", "shiza", "шиза", "шиза проджект", "шизапроджект"],
  },
  {
    id: "anidub",
    displayName: "AniDUB",
    shortName: "AD",
    type: "VO",
    logoPath: "assets/anidub.svg",
    aliases: ["anidub", "анидаб"],
  },
  {
    id: "animedia",
    displayName: "AniMedia",
    shortName: "AM",
    type: "VO",
    aliases: ["animedia", "анимедиа"],
  },
  {
    id: "anistar",
    displayName: "AniStar",
    shortName: "AS",
    type: "VO",
    aliases: ["anistar", "анистар"],
  },
  {
    id: "sovet_romantica",
    displayName: "Sovet Romantica",
    shortName: "SR",
    type: "VO",
    logoPath: "assets/sovet_romantica.svg",
    aliases: ["sovet romantica", "sovetromantica", "совет романтика", "советов"],
  },
  {
    id: "hdrezka",
    displayName: "HDRezka Studio",
    shortName: "HR",
    type: "DUB",
    logoPath: "assets/hdrezka.svg",
    aliases: ["hdrezka", "hdrezka studio", "резка", "rezka"],
  },
  {
    id: "deep",
    displayName: "DEEP",
    shortName: "DP",
    type: "DUB",
    aliases: ["deep", "дип", "руссрекордс", "russrecords"],
  },
  {
    id: "reanimedia",
    displayName: "Reanimedia",
    shortName: "RM",
    type: "DUB",
    aliases: ["reanimedia", "реанимедиа"],
  },
  {
    id: "wakanim",
    displayName: "Wakanim",
    shortName: "WK",
    type: "SUB",
    logoPath: "assets/wakanim.svg",
    aliases: ["wakanim", "ваканим"],
  },
  {
    id: "lostfilm",
    displayName: "LostFilm",
    shortName: "LF",
    type: "DUB",
    aliases: ["lostfilm", "лостфильм", "lost film"],
  },
  {
    id: "red_head_sound",
    displayName: "Red Head Sound",
    shortName: "RHS",
    type: "DUB",
    logoPath: "assets/red_head_sound.svg",
    aliases: ["red head sound", "redheadsound", "rhs", "ред хед саунд"],
  },
  {
    id: "flarrow_films",
    displayName: "Flarrow Films",
    shortName: "FF",
    type: "DUB",
    aliases: ["flarrow films", "flarrowfilms", "флэрроу"],
  },
  {
    id: "cyber_cat",
    displayName: "Cyber Cat Studio",
    shortName: "CC",
    type: "VO",
    aliases: ["cyber cat", "cyber cat studio", "cybercat", "кибер кот"],
  },
  {
    id: "amazing_dubbing",
    displayName: "Amazing Dubbing",
    shortName: "AD",
    type: "DUB",
    aliases: ["amazing dubbing", "amazingdubbing"],
  },
  {
    id: "younet_translate",
    displayName: "YouNet Translate",
    shortName: "YN",
    type: "VO",
    aliases: ["younet", "younet translate", "юнет"],
  },
  {
    id: "anibaza",
    displayName: "AniBaza",
    shortName: "AB",
    type: "VO",
    aliases: ["anibaza", "анибаза"],
  },
  {
    id: "kansai",
    displayName: "Kansai Studio",
    shortName: "KS",
    type: "VO",
    aliases: ["kansai", "kansai studio", "кансай"],
  },
  {
    id: "animevost",
    displayName: "AnimeVost",
    shortName: "AV",
    type: "VO",
    logoPath: "assets/animevost.svg",
    aliases: ["animevost", "vost", "анимевост", "вост"],
  },
  {
    id: "jam_club",
    displayName: "JAM CLUB",
    shortName: "JC",
    type: "VO",
    aliases: ["jam club", "jam", "джем", "джем клуб"],
  },
  {
    id: "persona99",
    displayName: "Persona99",
    shortName: "P99",
    type: "VO",
    aliases: ["persona99", "персона99"],
  },
  {
    id: "kubik_v_kube",
    displayName: "Кубик в Кубе",
    shortName: "КВК",
    type: "DUB",
    logoPath: "assets/kubik_v_kube.svg",
    aliases: ["кубик в кубе", "kubik v kube", "kubik"],
  },
  {
    id: "tvshows",
    displayName: "TVShows",
    shortName: "TVS",
    type: "DUB",
    aliases: ["tvshows", "твшоус"],
  },
  {
    id: "newstudio",
    displayName: "NewStudio",
    shortName: "NS",
    type: "DUB",
    logoPath: "assets/newstudio.svg",
    aliases: ["newstudio", "ньюстудио"],
  },
  {
    id: "alexfilm",
    displayName: "AlexFilm",
    shortName: "AF",
    type: "DUB",
    aliases: ["alexfilm", "алексфильм"],
  },
  {
    id: "sundub",
    displayName: "SunDub",
    shortName: "SD",
    type: "VO",
    aliases: ["sundub", "сандаб"],
  },
  {
    id: "vox_s",
    displayName: "VOX-S",
    shortName: "VX",
    type: "VO",
    aliases: ["vox-s", "vox s", "voxs", "вокс-с", "вокс с", "воксс", "vox", "вокс"],
  },
  {
    id: "subtitles",
    displayName: "Субтитры",
    shortName: "CC",
    type: "SUB",
    aliases: ["субтитры", "сабы", "subtitles", "subs", "sub"],
  },
  {
    id: "original",
    displayName: "Оригинал",
    shortName: "RAW",
    type: "ORIGINAL",
    aliases: ["оригинал", "original", "raw", "японский", "jap", "japanese"],
  },
  {
    id: "dubbing",
    displayName: "Дубляж",
    shortName: "DUB",
    type: "DUB",
    aliases: ["дубляж", "полный дубляж", "dubbing", "dub"],
  },
];

function isAliasMatch(normalized: string, alias: string): boolean {
  if (normalized === alias) return true;
  if (alias.length >= 4) {
    if (
      normalized.startsWith(`${alias} `) ||
      normalized.endsWith(` ${alias}`) ||
      normalized.includes(` ${alias} `)
    ) {
      return true;
    }
  }
  return false;
}

function generateMonogram(name: string): string {
  const words = name.split(/[\s\-_/]+/).filter((w) => w.length > 0);
  if (words.length === 0) return "VO";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0].slice(0, 1) + words[1].slice(0, 1)).toUpperCase();
}

function inferTypeFromRaw(raw: string): ProviderTranslationType {
  const lower = raw.toLowerCase();
  if (/\b(субтитры|сабы|subtitles|subs|sub)\b/.test(lower)) return "SUB";
  if (/\b(оригинал|original|raw|japanese|jap)\b/.test(lower)) return "ORIGINAL";
  if (/\b(дубляж|dubbing|dub)\b/.test(lower)) return "DUB";
  return "VO";
}

function balanceSingle(rawName: string): BalancedTranslation {
  const trimmed = rawName.trim();
  if (!trimmed) {
    return {
      studios: [{ id: "unknown", displayName: "Озвучка", shortName: "VO", type: "VO" }],
    };
  }

  const inferredType = inferTypeFromRaw(trimmed);
  const cleanName = trimmed
    .replace(PAREN_AND_BRACKETS_REGEX, " ")
    .replace(NOISE_SUFFIX_REGEX, " ")
    .trim();

  const tokens = cleanName
    ? cleanName
        .split(COLLABORATION_SEPARATOR)
        .map((t) => t.trim())
        .filter((t) => t.length > 0)
    : [trimmed];

  const studios: BalancedTranslationItem[] = [];
  const seenIds = new Set<string>();

  for (const token of tokens) {
    const normalized = token.toLowerCase().trim();
    const matched = PRESET_STUDIOS.find((preset) =>
      preset.aliases.some((alias) => isAliasMatch(normalized, alias))
    );
    if (matched) {
      if (!seenIds.has(matched.id)) {
        seenIds.add(matched.id);
        studios.push({
          id: matched.id,
          displayName: matched.displayName,
          shortName: matched.shortName,
          type: matched.type === "SUB" || matched.type === "ORIGINAL" ? matched.type : inferredType === "SUB" ? "SUB" : matched.type,
          logoPath: matched.logoPath,
        });
      }
    } else {
      const slug = `custom_${normalized.replace(/[^a-zа-я0-9_]/g, "_")}`;
      if (!seenIds.has(slug)) {
        seenIds.add(slug);
        studios.push({
          id: slug,
          displayName: token,
          shortName: generateMonogram(token),
          type: inferredType,
        });
      }
    }
  }

  return { studios };
}

export default defineProvider({
  async test() {
    return {
      success: true,
      message: "Zenith Official Balancer ready",
      latencyMs: 0,
    };
  },

  async probeStatus() {
    return {
      status: "OK",
      isOperational: true,
      details: { mode: "offline-rules" },
      latencyMs: 0,
    };
  },

  async resolveTranslations(rawNames) {
    const result: Record<string, BalancedTranslation> = {};
    for (const raw of rawNames) {
      result[raw] = balanceSingle(raw);
    }
    return result;
  },
});
