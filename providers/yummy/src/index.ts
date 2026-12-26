import { defineProvider } from "@zenith-anime/sdk/provider";
import { loadHtml } from "@zenith-anime/sdk/dom";
import {
  classifyTranslationType,
  cleanForSearch,
  extractQueryCandidates,
  getNumericExternalId,
  normalizeBaseUrl,
  parseFloatSafe,
  parseIntSafe,
  parseYear,
  resolveApiKey,
  resolveUrl,
  runProbe,
  runTest,
  titleSimilarity,
  type CatalogMediaDetails,
  type CatalogMediaItem,
  type CatalogSearchResult,
  type CatalogSection,
  type FetchInit,
  type FilterGroup,
  type MediaRef,
  type ProviderContext,
  type ProviderEpisode,
  type ProviderMediaStream,
  type ProviderVideoSource,
} from "@zenith-anime/sdk";
import {
  extractAksorStreams,
  extractCvhStreams,
  extractKodikStreams,
  extractSibnetStreams,
} from "./extractors.js";

declare const __ZENITH_YUMMY_PUBLIC_TOKEN__: string | undefined;
declare const __ZENITH_YUMMY_PRIVATE_TOKEN__: string | undefined;

export type YummyProviderMode = "API_BUILTIN" | "API_CUSTOM" | "SCRAPING";

export const DEFAULT_PUBLIC_TOKEN =
  typeof __ZENITH_YUMMY_PUBLIC_TOKEN__ !== "undefined" ? __ZENITH_YUMMY_PUBLIC_TOKEN__ : "";
export const DEFAULT_PRIVATE_TOKEN =
  typeof __ZENITH_YUMMY_PRIVATE_TOKEN__ !== "undefined" ? __ZENITH_YUMMY_PRIVATE_TOKEN__ : "";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

const PLAYER_PREFIX_REGEX = /^(?:Плеер\s+)?(?:Kodik|Sibnet|CVH|Aksor|Alloha|Плеер)\s*/i;
const CLEANING_REGEX = /(?:^|[\s(])(?:Озвучка|Дубляж|Dub|Dubbing|Voice|Voiceover|VO)(?:[\s)]|$)/gi;

export async function getProviderMode(context: ProviderContext): Promise<YummyProviderMode> {
  const mode = (await context.getSetting("providerMode"))?.trim();
  if (mode === "SCRAPING") return "SCRAPING";
  if (mode === "API_CUSTOM") return "API_CUSTOM";
  return "API_BUILTIN";
}

export async function getBaseUrl(context: ProviderContext): Promise<string> {
  const configured = (await context.getSetting("domain"))?.trim();
  if (configured && configured.startsWith("http")) {
    return `${normalizeBaseUrl(configured)}/`;
  }
  return "https://api.yani.tv/";
}

export async function getPublicToken(context: ProviderContext): Promise<string> {
  const { key } = await resolveApiKey(context, {
    settingKey: "public_token",
    builtinKey: DEFAULT_PUBLIC_TOKEN,
    modeKey: "providerMode",
    customModeValue: "API_CUSTOM",
  });
  return key;
}

export async function getPrivateToken(context: ProviderContext): Promise<string> {
  const { key } = await resolveApiKey(context, {
    settingKey: "private_token",
    builtinKey: DEFAULT_PRIVATE_TOKEN,
    modeKey: "providerMode",
    customModeValue: "API_CUSTOM",
  });
  return key;
}

const ALLOWED_YUMMY_SORTS = new Set([
  "title",
  "year",
  "rating",
  "rating_counters",
  "views",
  "top",
  "random",
  "id",
]);

const YUMMY_SORT_ALIASES: Record<string, string> = {
  popular: "top",
  popularity: "top",
  popularity_desc: "top",
  trending_desc: "top",
  ranked: "rating",
  score: "rating",
  score_desc: "rating",
  rating_desc: "rating",
  aired_on: "year",
  start_date_desc: "year",
  year_desc: "year",
  name: "title",
  title_romaji: "title",
  updates: "id",
  updated: "id",
  fresh_at_desc: "id",
};

export function normalizeYummySort(rawSort: unknown): string {
  if (typeof rawSort !== "string") return "top";
  const normalized = rawSort.trim().toLowerCase();
  if (!normalized) return "top";
  const mapped = YUMMY_SORT_ALIASES[normalized] ?? normalized;
  return ALLOWED_YUMMY_SORTS.has(mapped) ? mapped : "top";
}

export function parseSearchResults(data: any): any[] {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  if (typeof data === "object") {
    const list = data.response ?? data.results ?? data.data;
    if (Array.isArray(list)) return list;
  }
  return [];
}

export function parseVideosPayload(data: any): any[] {
  return parseSearchResults(data);
}

export function cleanTranslationName(rawName: string): string {
  let cleaned = rawName
    .replace(PLAYER_PREFIX_REGEX, "")
    .replace(/\(\)/g, "")
    .trim()
    .replace(/^\((.+)\)$/, "$1");

  cleaned = cleaned.replace(CLEANING_REGEX, " ").replace(/\s+/g, " ").trim();
  return cleaned || "Оригинал";
}

function normalizePosterUrl(rawPoster: unknown): string | null {
  return typeof rawPoster === "string" ? resolveUrl("https://static.yani.tv", rawPoster) : null;
}

function mapYummyItem(r: any): CatalogMediaItem {
  const animeId = String(r.anime_id ?? r.id ?? "");
  const title = String(r.title ?? r.name ?? "");
  const posterUrl = normalizePosterUrl(
    r.poster?.big || r.poster?.fullsize || r.poster?.huge || r.poster?.medium || r.poster_url,
  );
  const rawScore = r.rating?.average ?? r.rating ?? r.score;
  const externalIds: Record<string, string> = {};
  const shiki = r.remote_ids?.shikimori_id ?? r.remote_ids?.shikimori;
  if (shiki) externalIds.shikimori = String(shiki);
  const mal = r.remote_ids?.mal_id ?? r.remote_ids?.myanimelist_id;
  if (mal) externalIds.mal = String(mal);

  return {
    mediaRef: {
      id: animeId,
      title,
      ...(Object.keys(externalIds).length > 0 ? { externalIds } : {}),
      alternateTitles: [r.title_orig, r.title_romaji, r.title_en].filter(
        (x: unknown): x is string => typeof x === "string" && x.trim().length > 0,
      ),
    },
    title,
    originalTitle: r.title_orig || r.title_romaji || null,
    posterUrl,
    score: parseFloatSafe(rawScore),
    year: parseYear(r.year),
    totalEpisodes: parseIntSafe(r.episodes?.count ?? r.episodes_count),
  };
}

function pickBestYummyMatch(results: any[], mediaRef: MediaRef, shikimoriId: number | null): any | null {
  if (results.length === 0) return null;
  const candidateShikiId =
    shikimoriId ??
    (/^\d+$/.test(String(mediaRef.id || "")) && !mediaRef.externalIds?.anilist
      ? Number.parseInt(String(mediaRef.id), 10)
      : null);

  if (candidateShikiId != null && !Number.isNaN(candidateShikiId)) {
    const byShiki = results.find(
      (r: any) =>
        Number(r.remote_ids?.shikimori_id) === candidateShikiId ||
        Number(r.remote_ids?.shikimori) === candidateShikiId ||
        Number(r.remote_ids?.myanimelist_id) === candidateShikiId,
    );
    if (byShiki) return byShiki;
  }

  const targetTitle = mediaRef.title || "";
  let best = results[0];
  let bestScore = -1;
  for (const r of results) {
    const candidates = [r.title, r.title_orig, r.title_romaji, r.title_en].filter(
      (v: unknown): v is string => typeof v === "string" && v.length > 0,
    );
    const score = candidates.reduce((max, c) => Math.max(max, titleSimilarity(targetTitle, c)), 0);
    if (score > bestScore) {
      bestScore = score;
      best = r;
    }
  }
  return best;
}

async function fetchYummy(endpointPath: string, context: ProviderContext, init?: FetchInit): Promise<any> {
  const base = await getBaseUrl(context);
  const pub = await getPublicToken(context);
  const priv = await getPrivateToken(context);

  const cleanPath = endpointPath.replace(/^\/+/, "");
  const headers: Record<string, string> = {
    "User-Agent": USER_AGENT,
    Accept: "application/json",
    ...(init?.headers ?? {}),
  };

  if (pub) headers["X-Application-Token"] = pub;
  if (priv) headers.Authorization = `Bearer ${priv}`;

  const response = await context.fetch(`${base}${cleanPath}`, { ...init, headers });
  if (!response.ok) {
    throw new Error(`YummyAnime HTTP ${response.status}: ${response.statusText}`);
  }
  return response.json();
}

export function formatYummyPlayerName(rawPlayer: string, sampleUrl = ""): string {
  const cleaned = rawPlayer.trim().replace(/^(?:плеер|player)\s+/i, "").trim();
  const lowName = cleaned.toLowerCase();
  const lowUrl = sampleUrl.toLowerCase();

  if (lowName.includes("kodik") || lowUrl.includes("kodik")) return "Kodik (Yummy)";
  if (lowName.includes("cvh") || lowUrl.includes("iframecvh") || lowUrl.includes("cdnvideohub")) return "CVH (Yummy)";
  if (lowName.includes("aksor") || lowUrl.includes("aksor")) return "Aksor (Yummy)";
  if (lowName.includes("alloha") || lowUrl.includes("alloha")) return "Alloha (Yummy)";
  if (lowName.includes("sibnet") || lowUrl.includes("sibnet.ru")) return "Sibnet";
  if (lowName === "вк" || lowName === "vk" || lowUrl.includes("vk.com") || lowUrl.includes("vkvideo")) return "VK (Yummy)";
  if (cleaned && lowName !== "плеер" && lowName !== "player") return `${cleaned} (Yummy)`;
  return "YummyAnime";
}

export default defineProvider({
  async test(context) {
    return runTest(async () => {
      const results = await fetchYummy("search", context, { params: { q: "Horimiya" } });
      const items = parseSearchResults(results);
      return {
        ok: true,
        message: `YummyAnime API активен. Найдено результатов: ${items.length}`,
      };
    });
  },

  async probeStatus(context) {
    return runProbe(async () => {
      const base = await getBaseUrl(context);
      await fetchYummy("search", context, { params: { q: "Horimiya", limit: 1 } });
      return {
        ok: true,
        status: "OK",
        details: { domain: base },
      };
    });
  },

  async executeAction(actionId, context) {
    if (actionId === "ping") {
      const base = await getBaseUrl(context);
      await fetchYummy("search", context, { params: { q: "Horimiya", limit: 1 } });
      return `YummyAnime domain reachable: ${base}`;
    }
    throw new Error(`Unsupported action: ${actionId}`);
  },

  async getContentPolicy(context) {
    const en = context?.locale?.toLowerCase().startsWith("en") === true;
    return {
      supportsAgeRating: false,
      ratingTiers: [],
      supportsAdultToggle: false,
      unsupportedReason: en
        ? "YummyAnime does not support age-rating or 18+ catalog filtering."
        : "YummyAnime не поддерживает фильтрацию по возрастному рейтингу или 18+.",
    };
  },

  async getFilters(context): Promise<FilterGroup[]> {
    const en = context?.locale?.toLowerCase().startsWith("en") === true;
    return [
      {
        name: en ? "Catalog" : "Каталог",
        filters: [
          {
            type: "select",
            id: "sort",
            name: en ? "Sort" : "Сортировка",
            options: ["top", "rating", "views", "year"],
            optionLabels: en
              ? { top: "Popular", rating: "By rating", views: "Most viewed", year: "By year" }
              : { top: "Популярное", rating: "По рейтингу", views: "По просмотрам", year: "По году" },
            defaultIndex: 0,
          },
        ],
      },
    ];
  },

  async getSources(mediaRef, context, episodeNumber) {
    const queries = extractQueryCandidates(mediaRef, {
      preferRussian: true,
      includeCleaned: true,
    });
    if (queries.length === 0) return [];

    const shikimoriId = getNumericExternalId(mediaRef, "shikimori");
    let matchedAnime: any = null;

    for (const q of queries) {
      try {
        const searchRes = await fetchYummy("search", context, { params: { q } });
        const results = parseSearchResults(searchRes);
        if (results.length > 0) {
          matchedAnime = pickBestYummyMatch(results, mediaRef, shikimoriId);
          if (matchedAnime) break;
        }
      } catch {
        // Try next query
      }
    }

    if (!matchedAnime?.anime_id) return [];

    let videosRaw: any;
    try {
      videosRaw = await fetchYummy(`anime/${matchedAnime.anime_id}/videos`, context);
    } catch {
      return [];
    }

    const videos = parseVideosPayload(videosRaw);
    if (videos.length === 0) return [];

    const translationMap: Record<string, { player: string; dubbing: string; episodes: ProviderEpisode[] }> = {};

    for (const video of videos) {
      const embed = (video.iframe_url || video.url || "").trim();
      if (!embed) continue;
      // Skip protected iframe-only players without an extractor (e.g. Alloha) so they don't fail playback.
      if (embed.toLowerCase().includes("alloha.")) continue;

      let dubbing = "";
      if (typeof video.data?.dubbing === "string" && video.data.dubbing.trim()) {
        dubbing = video.data.dubbing.trim();
      } else if (typeof video.author === "string" && video.author.trim()) {
        dubbing = video.author.trim();
      } else if (typeof video.author === "object" && video.author) {
        dubbing = (video.author.name || video.author.title || "").trim();
      }
      if (!dubbing) dubbing = "По умолчанию";

      const player = (video.player || video.data?.player || "").trim();
      const groupKey = `${player} (${dubbing})`;

      const embedUrl = embed.startsWith("//") ? `https:${embed}` : embed;
      const epNum = parseIntSafe(video.number) ?? 1;

      if (episodeNumber != null && epNum !== episodeNumber) continue;

      if (!translationMap[groupKey]) {
        translationMap[groupKey] = { player, dubbing, episodes: [] };
      }

      translationMap[groupKey].episodes.push({ number: epNum, url: embedUrl });
    }

    const sources: ProviderVideoSource[] = [];

    for (const [groupKey, entry] of Object.entries(translationMap)) {
      const sortedEpisodes = entry.episodes.sort((a, b) => a.number - b.number);
      const providerName = formatYummyPlayerName(entry.player, sortedEpisodes[0]?.url ?? "");
      const translationName = cleanTranslationName(groupKey);
      const tType = classifyTranslationType(groupKey);

      sources.push({
        name: providerName,
        translationName,
        translationType: tType,
        episodes: sortedEpisodes,
      });
    }

    // Prioritize directly playable/extractable players: CVH (1080p MP4), Aksor (1080p DASH), Kodik (720p HLS), Sibnet
    const playerPriority = (src: ProviderVideoSource): number => {
      const sampleUrl = src.episodes[0]?.url?.toLowerCase() ?? "";
      const nameLow = src.name.toLowerCase();
      if (sampleUrl.includes("iframecvh") || sampleUrl.includes("cdnvideohub")) return 0;
      if (sampleUrl.includes("aksor")) return 1;
      if (nameLow.includes("kodik") || sampleUrl.includes("kodik")) return 2;
      if (nameLow.includes("sibnet") || sampleUrl.includes("sibnet.ru")) return 3;
      return 4;
    };
    sources.sort((a, b) => playerPriority(a) - playerPriority(b));

    return sources;
  },

  async resolveEpisode(episode, context): Promise<ProviderMediaStream[]> {
    const rawUrl = episode.url || "";
    const fullUrl = rawUrl.startsWith("//") ? `https:${rawUrl}` : rawUrl;
    const lowerUrl = fullUrl.toLowerCase();

    if (lowerUrl.includes("iframecvh.html") || lowerUrl.includes("cdnvideohub.com")) {
      const streams = await extractCvhStreams(fullUrl, episode.number, USER_AGENT, context);
      if (streams.length > 0) return streams;
    }

    if (lowerUrl.includes("aksor.tv") || lowerUrl.includes("aksor.net")) {
      const streams = await extractAksorStreams(fullUrl, USER_AGENT, context);
      if (streams.length > 0) return streams;
    }

    if (lowerUrl.includes("video.sibnet.ru") || lowerUrl.includes("sibnet.ru")) {
      const streams = await extractSibnetStreams(fullUrl, USER_AGENT, context);
      if (streams.length > 0) return streams;
    }

    if (
      lowerUrl.includes("kodik.info") ||
      lowerUrl.includes("kodik.biz") ||
      lowerUrl.includes("kodik.cc") ||
      lowerUrl.includes("kodikplayer.com")
    ) {
      const kodikStreams = await extractKodikStreams(fullUrl, USER_AGENT, context);
      if (kodikStreams.length > 0) return kodikStreams;
      return [
        {
          url: fullUrl,
          quality: "Auto",
          isHls: fullUrl.includes(".m3u8"),
          headers: { Referer: "https://yani.tv/" },
        },
      ];
    }

    return [
      {
        url: fullUrl,
        quality: "Auto",
        isHls: fullUrl.includes(".m3u8"),
      },
    ];
  },

  async getSearch(query, page, pageSize, context, filters): Promise<CatalogSearchResult> {
    const cleanQuery = cleanForSearch(query || "");
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeSize = Math.max(1, Math.min(50, Math.floor(Number(pageSize) || 20)));

    if (!cleanQuery) {
      const sort = normalizeYummySort(filters?.sort);
      try {
        const res = await fetchYummy("anime", context, {
          params: { sort, page: safePage, limit: safeSize },
        });
        const items = parseSearchResults(res).map(mapYummyItem);
        return { items, hasNextPage: items.length >= safeSize };
      } catch {
        return { items: [], hasNextPage: false };
      }
    }

    const mode = await getProviderMode(context);
    if (mode === "SCRAPING") {
      try {
        const res = await context.fetch("https://yummyanime.tv/search", {
          params: { word: cleanQuery },
          headers: { "User-Agent": USER_AGENT },
        });
        if (res.ok) {
          const $ = loadHtml(await res.text());
          const scrapedItems: CatalogMediaItem[] = [];
          const seenIds = new Set<string>();
          $(".anime-column, .movie-item, a[href*='/catalog/item/']").each((_, el) => {
            const link = $(el).is("a") ? $(el) : $(el).find("a[href*='/catalog/item/']").first();
            const href = link.attr("href") || "";
            const title = $(el).find(".anime-title, .movie-title, .title").text().trim() || link.attr("title") || "";
            const poster = $(el).find("img").attr("src") || $(el).find("img").attr("data-src") || "";
            const idMatch = href.match(/\/catalog\/item\/([^./?]+)/);
            if (title && idMatch && !seenIds.has(idMatch[1])) {
              seenIds.add(idMatch[1]);
              scrapedItems.push({
                mediaRef: { id: idMatch[1], title },
                title,
                posterUrl: resolveUrl("https://yummyanime.tv", poster),
              });
            }
          });
          if (scrapedItems.length > 0) {
            return {
              items: scrapedItems.slice(0, safeSize),
              hasNextPage: scrapedItems.length > safeSize,
            };
          }
        }
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        context.logger?.warn?.(`YummyAnime scraping fallback: ${msg}`);
      }
    }

    try {
      const searchRes = await fetchYummy("search", context, { params: { q: cleanQuery } });
      const items = parseSearchResults(searchRes).map(mapYummyItem);
      return {
        items,
        hasNextPage: items.length >= safeSize,
      };
    } catch {
      return { items: [], hasNextPage: false };
    }
  },

  async getDetails(mediaRef, context): Promise<CatalogMediaDetails> {
    const animeId = mediaRef.id;
    const shikimoriId = getNumericExternalId(mediaRef, "shikimori");
    let raw: any = null;

    if (animeId && !animeId.startsWith("shikimori:") && !Number.isNaN(Number.parseInt(animeId, 10))) {
      try {
        const res = await fetchYummy(`anime/${animeId}`, context);
        raw = res?.response ?? res;
      } catch {
        raw = null;
      }
    }

    if (!raw) {
      const title = cleanForSearch(mediaRef.title || "");
      if (title) {
        try {
          const searchRes = await fetchYummy("search", context, { params: { q: title } });
          const results = parseSearchResults(searchRes);
          const match = pickBestYummyMatch(results, mediaRef, shikimoriId);
          if (match?.anime_id) {
            try {
              const fullRes = await fetchYummy(`anime/${match.anime_id}`, context);
              raw = fullRes?.response ?? fullRes ?? match;
            } catch {
              raw = match;
            }
          } else {
            raw = match;
          }
        } catch {
          raw = null;
        }
      }
    }

    const title = raw?.title || mediaRef.title || "";
    const status =
      typeof raw?.anime_status?.title === "string"
        ? raw.anime_status.title
        : typeof raw?.status === "string"
          ? raw.status
          : null;

    return {
      mediaRef: {
        ...mediaRef,
        id: String(raw?.anime_id || mediaRef.id),
        title,
      },
      title,
      originalTitle: raw?.title_orig || raw?.title_romaji || null,
      description: raw?.description || raw?.synopsis || null,
      posterUrl: normalizePosterUrl(raw?.poster?.big || raw?.poster?.fullsize || raw?.poster?.medium),
      bannerUrl: normalizePosterUrl(raw?.banner?.big || raw?.banner?.fullsize || raw?.banner),
      score: parseFloatSafe(raw?.rating?.average ?? raw?.rating ?? raw?.score),
      year: parseYear(raw?.year),
      episodesCount: parseIntSafe(raw?.episodes?.count ?? raw?.episodes_count),
      genres: Array.isArray(raw?.genres)
        ? raw.genres.map((g: any) => (typeof g === "string" ? g : g.name || g.title || "")).filter(Boolean)
        : [],
      studios: Array.isArray(raw?.studios)
        ? raw.studios.map((s: any) => (typeof s === "string" ? s : s.name || s.title || "")).filter(Boolean)
        : [],
      status,
    };
  },

  async getHomeSections(context): Promise<CatalogSection[]> {
    const fetchPopular = async (): Promise<CatalogMediaItem[]> => {
      try {
        const res = await fetchYummy("anime", context, { params: { sort: "top", page: 1, limit: 10 } });
        return parseSearchResults(res).map(mapYummyItem);
      } catch {
        return [];
      }
    };
    const fetchLatest = async (): Promise<CatalogMediaItem[]> => {
      try {
        const feedRes = await fetchYummy("feed", context);
        const feedNew = feedRes?.response?.new;
        if (Array.isArray(feedNew) && feedNew.length > 0) {
          return feedNew.slice(0, 10).map(mapYummyItem);
        }
        const res = await fetchYummy("anime", context, { params: { sort: "id", page: 1, limit: 10 } });
        return parseSearchResults(res).map(mapYummyItem);
      } catch {
        return [];
      }
    };
    const [popular, latest] = await Promise.all([fetchPopular(), fetchLatest()]);
    const sections: CatalogSection[] = [];
    if (popular.length > 0) {
      sections.push({ title: "Популярное на YummyAnime", items: popular });
    }
    if (latest.length > 0) {
      sections.push({ title: "Новые серии", items: latest });
    }
    return sections;
  },

  async getPoster(mediaRef, context) {
    const title = cleanForSearch(mediaRef.title || "");
    if (!title) return null;

    const shikimoriId = getNumericExternalId(mediaRef, "shikimori");
    try {
      const searchRes = await fetchYummy("search", context, { params: { q: title } });
      const results = parseSearchResults(searchRes);
      const match = pickBestYummyMatch(results, mediaRef, shikimoriId);
      if (!match) return null;
      return normalizePosterUrl(match?.poster?.big || match?.poster?.fullsize || match?.poster?.medium);
    } catch {
      return null;
    }
  },
});
