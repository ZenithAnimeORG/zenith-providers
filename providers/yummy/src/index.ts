import { defineProvider } from "@zenith/sdk/provider";
import { loadHtml } from "@zenith/sdk/dom";
import {
  CatalogMediaDetails,
  CatalogMediaItem,
  CatalogSearchResult,
  CatalogSection,
  MediaRef,
  ProviderEpisode,
  ProviderMediaStream,
  ProviderTranslationType,
  ProviderVideoSource,
} from "@zenith/sdk/models";
import { ProviderContext } from "@zenith/sdk/broker";
import "@zenith/sdk/dispatcher";

declare const __ZENITH_YUMMY_PUBLIC_TOKEN__: string | undefined;
declare const __ZENITH_YUMMY_PRIVATE_TOKEN__: string | undefined;

export type YummyProviderMode = "API_BUILTIN" | "API_CUSTOM" | "SCRAPING";

export async function getProviderMode(context: ProviderContext): Promise<YummyProviderMode> {
  const mode = (await context.getSetting("providerMode"))?.trim();
  if (mode === "SCRAPING") return "SCRAPING";
  if (mode === "API_CUSTOM") return "API_CUSTOM";
  return "API_BUILTIN";
}

export const DEFAULT_PUBLIC_TOKEN =
  typeof __ZENITH_YUMMY_PUBLIC_TOKEN__ !== "undefined" ? __ZENITH_YUMMY_PUBLIC_TOKEN__ : "";
export const DEFAULT_PRIVATE_TOKEN =
  typeof __ZENITH_YUMMY_PRIVATE_TOKEN__ !== "undefined" ? __ZENITH_YUMMY_PRIVATE_TOKEN__ : "";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const PLAYER_PREFIX_REGEX = /^(?:Плеер\s+)?(?:Kodik|Sibnet|CVH|Aksor|Alloha|Плеер)\s*/i;
const CLEANING_REGEX = /(?:^|[\s(])(?:Озвучка|Дубляж|Dub|Dubbing|Voice|Voiceover|VO)(?:[\s)]|$)/gi;

export async function getBaseUrl(context: ProviderContext): Promise<string> {
  const configured = (await context.getSetting("domain"))?.trim();
  if (configured && configured.startsWith("http")) {
    return configured.endsWith("/") ? configured : `${configured}/`;
  }
  return "https://api.yani.tv/";
}

export async function getPublicToken(context: ProviderContext): Promise<string> {
  const mode = await getProviderMode(context);
  const configured = (await context.getSetting("public_token"))?.trim();
  if (mode === "API_CUSTOM") {
    return configured && configured.length > 0 ? configured : "";
  }
  return configured && configured.length > 0 ? configured : DEFAULT_PUBLIC_TOKEN;
}

export async function getPrivateToken(context: ProviderContext): Promise<string> {
  const mode = await getProviderMode(context);
  const configured = (await context.getSetting("private_token"))?.trim();
  if (mode === "API_CUSTOM") {
    return configured && configured.length > 0 ? configured : "";
  }
  return configured && configured.length > 0 ? configured : DEFAULT_PRIVATE_TOKEN;
}

export function cleanForSearch(query: string): string {
  return query
    .replace(/[()[\]{}«»"']/g, " ")
    .replace(/\s*:\s*/g, " ")
    .replace(/\s*-\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function classifyTranslationType(name: string): ProviderTranslationType {
  const lower = name.toLowerCase();
  if (lower.includes("субтитр") || /\bsub\b/i.test(name)) {
    return "SUB";
  }
  if (lower.includes("дубляж") || /\bdub\b/i.test(name)) {
    return "DUB";
  }
  return "VO";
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
  if (!data) return [];
  if (Array.isArray(data)) return data;
  if (typeof data === "object") {
    const list = data.response ?? data.results ?? data.data;
    if (Array.isArray(list)) return list;
  }
  return [];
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

export function extractShikimoriId(mediaRef: MediaRef): number | null {
  if (mediaRef.externalIds?.shikimori) {
    const p = parseInt(String(mediaRef.externalIds.shikimori), 10);
    if (!isNaN(p)) return p;
  }
  const idStr = String(mediaRef.id || "");
  if (idStr.startsWith("shikimori:")) {
    const p = parseInt(idStr.substring("shikimori:".length).replace(/[^0-9]/g, ""), 10);
    if (!isNaN(p)) return p;
  }
  return null;
}

async function fetchYummy(
  endpointPath: string,
  context: ProviderContext,
  init?: any
): Promise<any> {
  const base = await getBaseUrl(context);
  const pub = await getPublicToken(context);
  const priv = await getPrivateToken(context);

  const cleanPath = endpointPath.replace(/^\/+/, "");
  const url = `${base}${cleanPath}`;

  const headers: Record<string, string> = {
    "User-Agent": USER_AGENT,
    Accept: "application/json",
    ...(init?.headers || {}),
  };

  if (pub) {
    headers["X-Application-Token"] = pub;
  }
  if (priv) {
    headers["Authorization"] = `Bearer ${priv}`;
  }

  const response = await context.fetch(url, { ...init, headers });
  if (!response.ok) {
    throw new Error(`YummyAnime HTTP ${response.status}: ${response.statusText}`);
  }
  return response.json();
}

export default defineProvider({
  async test(context) {
    const start = Date.now();
    try {
      const results = await fetchYummy("search?q=Horimiya", context);
      const items = parseSearchResults(results);
      const latency = Date.now() - start;
      return {
        success: true,
        message: `YummyAnime API активен. Найдено результатов: ${items.length}`,
        latencyMs: latency,
      };
    } catch (e: any) {
      return {
        success: false,
        error: `Ошибка доступа к YummyAnime API: ${e?.message || String(e)}`,
        latencyMs: Date.now() - start,
      };
    }
  },

  async probeStatus(context) {
    const start = Date.now();
    const base = await getBaseUrl(context);
    return {
      status: "OK",
      isOperational: true,
      details: { domain: base },
      latencyMs: Date.now() - start,
    };
  },

  async executeAction(actionId, context) {
    if (actionId === "ping") {
      const base = await getBaseUrl(context);
      return `YummyAnime domain reachable: ${base}`;
    }
    throw new Error(`Unsupported action: ${actionId}`);
  },

  async getSources(mediaRef, context) {
    const animeName = mediaRef.title || "";
    if (!animeName.trim()) return [];

    const shikimoriId = extractShikimoriId(mediaRef);

    const cleanTitle = cleanForSearch(animeName);
    const queries = Array.from(new Set([animeName, cleanTitle].filter(Boolean)));

    let matchedAnime: any = null;

    for (const q of queries) {
      try {
        const searchRes = await fetchYummy(`search?q=${encodeURIComponent(q)}`, context);
        const results = parseSearchResults(searchRes);
        if (results.length > 0) {
          if (shikimoriId != null) {
            matchedAnime = results.find(
              (r: any) =>
                r.remote_ids?.shikimori_id === shikimoriId ||
                r.remote_ids?.shikimori === shikimoriId
            );
          }
          if (!matchedAnime) {
            matchedAnime =
              results.find((r: any) =>
                String(r.title || "").toLowerCase().includes(animeName.toLowerCase())
              ) || results[0];
          }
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

    const translationMap: Record<string, ProviderEpisode[]> = {};

    for (const video of videos) {
      const embed = (video.iframe_url || video.url || "").trim();
      if (!embed) continue;

      let dubbing = "По умолчанию";
      if (typeof video.author === "string" && video.author.trim()) {
        dubbing = video.author.trim();
      } else if (typeof video.author === "object" && video.author) {
        dubbing = video.author.name || video.author.title || dubbing;
      } else if (video.data?.dubbing) {
        dubbing = String(video.data.dubbing).trim();
      }

      const player = (video.player || video.data?.player || "Плеер").trim();
      const groupKey = `${player} (${dubbing})`;

      const embedUrl = embed.startsWith("//") ? `https:${embed}` : embed;
      let epNum =
        typeof video.number === "number"
          ? video.number
          : parseInt(String(video.number ?? 1), 10);
      if (isNaN(epNum)) epNum = 1;

      if (!translationMap[groupKey]) {
        translationMap[groupKey] = [];
      }

      translationMap[groupKey].push({
        number: epNum,
        url: embedUrl,
      });
    }

    const sources: ProviderVideoSource[] = [];

    for (const [groupKey, epList] of Object.entries(translationMap)) {
      const isKodik = groupKey.toLowerCase().includes("kodik");
      const providerName = isKodik ? "Kodik (Yummy)" : groupKey.split(" ")[0] || "Плеер";
      const translationName = cleanTranslationName(groupKey);
      const tType = classifyTranslationType(groupKey);

      sources.push({
        name: providerName,
        translationName,
        translationType: tType,
        episodes: epList.sort((a, b) => a.number - b.number),
      });
    }

    return sources;
  },

  async resolveEpisode(episode, context) {
    const url = episode.url;

    // Handle Sibnet video streams
    if (url.includes("video.sibnet.ru") || url.includes("sibnet.ru")) {
      try {
        const fullUrl = url.startsWith("//") ? `https:${url}` : url;
        const res = await context.fetch(fullUrl, {
          headers: {
            "User-Agent": USER_AGENT,
            Referer: "https://video.sibnet.ru/",
          },
        });

        if (res.ok) {
          const html = await res.text();
          const match =
            /src:\s*['"]((?:https?:\/\/[^'"]+)?\/v\/[^'"]+)['"]/.exec(html) ||
            /['"](\/v\/[^'"]+\.mp4)['"]/.exec(html);
          if (match && match[1]) {
            const directPath = match[1];
            const directUrl = directPath.startsWith("http")
              ? directPath
              : `https://video.sibnet.ru${directPath}`;
            return [
              {
                url: directUrl,
                quality: "Auto",
                isHls: directUrl.includes(".m3u8"),
                headers: { Referer: "https://video.sibnet.ru/" },
              },
            ];
          }
        }
      } catch {
        // Fall back to returning player url
      }
    }

    // Handle Kodik video embeds
    if (url.includes("kodik.info") || url.includes("kodik.biz")) {
      const directUrl = url.startsWith("//") ? `https:${url}` : url;
      return [
        {
          url: directUrl,
          quality: "Auto",
          isHls: directUrl.includes(".m3u8"),
          headers: { Referer: "https://kodik.info/" },
        },
      ];
    }

    return [
      {
        url,
        quality: "Auto",
        isHls: url.includes(".m3u8"),
      },
    ];
  },

  async getSearch(query, page, pageSize, context) {
    const cleanQuery = cleanForSearch(query || "");
    if (!cleanQuery) return { items: [], hasNextPage: false };

    const mode = await getProviderMode(context);
    if (mode === "SCRAPING") {
      try {
        const searchUrl = `https://yummyanime.tv/search?word=${encodeURIComponent(cleanQuery)}`;
        const res = await context.fetch(searchUrl, {
          headers: { "User-Agent": USER_AGENT },
        });
        if (res.ok) {
          const html = await res.text();
          const $ = loadHtml(html);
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
              const posterUrl = poster ? (poster.startsWith("http") ? poster : `https://yummyanime.tv${poster}`) : null;
              scrapedItems.push({
                mediaRef: { id: idMatch[1], title },
                title,
                posterUrl,
              });
            }
          });
          if (scrapedItems.length > 0) {
            return {
              items: scrapedItems.slice(0, pageSize),
              hasNextPage: scrapedItems.length > pageSize,
            };
          }
        }
      } catch (e: any) {
        context.logger?.warn?.(`YummyAnime scraping fallback: ${e?.message || e}`);
      }
    }

    try {
      const searchRes = await fetchYummy(`search?q=${encodeURIComponent(cleanQuery)}`, context);
      const results = parseSearchResults(searchRes);
      const items: CatalogMediaItem[] = results.map((r: any) => {
        const animeId = String(r.anime_id ?? r.id ?? "");
        const title = String(r.title ?? r.name ?? "");
        const rawPoster = r.poster?.big || r.poster?.fullsize || r.poster?.medium || r.poster_url || null;
        const posterUrl = rawPoster && rawPoster.startsWith("//") ? `https:${rawPoster}` : rawPoster;
        const score = typeof r.rating === "number" ? r.rating : (r.score != null ? parseFloat(String(r.score)) : null);
        const year = r.year != null ? parseInt(String(r.year), 10) : null;
        const totalEpisodes = r.episodes_count != null ? parseInt(String(r.episodes_count), 10) : null;
        return {
          mediaRef: {
            id: animeId,
            title,
            externalIds: {
              ...(r.remote_ids?.shikimori_id ? { shikimori: String(r.remote_ids.shikimori_id) } : {}),
              ...(r.remote_ids?.shikimori ? { shikimori: String(r.remote_ids.shikimori) } : {}),
              ...(r.remote_ids?.mal_id ? { mal: String(r.remote_ids.mal_id) } : {}),
            },
            alternateTitles: [r.title_orig, r.title_romaji, r.title_en].filter(Boolean),
          },
          title,
          originalTitle: r.title_orig || r.title_romaji || null,
          posterUrl,
          score: isNaN(score as number) ? null : score,
          year: isNaN(year as number) ? null : year,
          totalEpisodes: isNaN(totalEpisodes as number) ? null : totalEpisodes,
        };
      });
      return {
        items,
        hasNextPage: items.length >= pageSize,
      };
    } catch {
      return { items: [], hasNextPage: false };
    }
  },

  async getDetails(mediaRef, context) {
    let animeId = mediaRef.id;
    const shikimoriId = extractShikimoriId(mediaRef);
    let data: any = null;

    if (animeId && !animeId.startsWith("shikimori:") && !isNaN(parseInt(animeId, 10))) {
      try {
        data = await fetchYummy(`anime/${animeId}`, context);
      } catch {
        data = null;
      }
    }

    if (!data) {
      const title = cleanForSearch(mediaRef.title || "");
      if (title) {
        try {
          const searchRes = await fetchYummy(`search?q=${encodeURIComponent(title)}`, context);
          const results = parseSearchResults(searchRes);
          let match: any = null;
          if (shikimoriId != null) {
            match = results.find(
              (r: any) =>
                r.remote_ids?.shikimori_id === shikimoriId ||
                r.remote_ids?.shikimori === shikimoriId
            );
          }
          if (!match && results.length > 0) {
            match = results[0];
          }
          if (match?.anime_id) {
            try {
              data = await fetchYummy(`anime/${match.anime_id}`, context);
            } catch {
              data = match;
            }
          } else {
            data = match;
          }
        } catch {
          data = null;
        }
      }
    }

    const title = data?.title || mediaRef.title || "";
    const rawPoster = data?.poster?.big || data?.poster?.fullsize || data?.poster?.medium || null;
    const posterUrl = rawPoster && rawPoster.startsWith("//") ? `https:${rawPoster}` : rawPoster;
    const rawBanner = data?.banner?.big || data?.banner?.fullsize || data?.banner || null;
    const bannerUrl = rawBanner && rawBanner.startsWith("//") ? `https:${rawBanner}` : rawBanner;
    const score = typeof data?.rating === "number" ? data.rating : (data?.score != null ? parseFloat(String(data.score)) : null);
    const year = data?.year != null ? parseInt(String(data.year), 10) : null;
    const episodesCount = data?.episodes_count != null ? parseInt(String(data.episodes_count), 10) : null;
    const genres = Array.isArray(data?.genres) ? data.genres.map((g: any) => typeof g === "string" ? g : (g.name || g.title || "")).filter(Boolean) : [];
    const studios = Array.isArray(data?.studios) ? data.studios.map((s: any) => typeof s === "string" ? s : (s.name || s.title || "")).filter(Boolean) : [];

    return {
      mediaRef: {
        ...mediaRef,
        id: String(data?.anime_id || mediaRef.id),
        title,
      },
      title,
      originalTitle: data?.title_orig || data?.title_romaji || null,
      description: data?.description || data?.synopsis || null,
      posterUrl,
      bannerUrl,
      score: isNaN(score as number) ? null : score,
      year: isNaN(year as number) ? null : year,
      episodesCount: isNaN(episodesCount as number) ? null : episodesCount,
      genres,
      studios,
      status: data?.status || null,
    };
  },

  async getHomeSections(context) {
    const [popular, latest] = await Promise.all([
      this.getPopular!(1, 10, context).catch(() => []),
      this.getLatest!(1, 10, context).catch(() => []),
    ]);
    const sections: CatalogSection[] = [];
    if (popular.length > 0) {
      sections.push({ title: "Популярное на YummyAnime", items: popular });
    }
    if (latest.length > 0) {
      sections.push({ title: "Новые серии", items: latest });
    }
    return sections;
  },

  async getPopular(page, pageSize, context) {
    try {
      const res = await fetchYummy(`anime?sort=popular&page=${page}&limit=${pageSize}`, context);
      const results = parseSearchResults(res);
      if (results.length > 0) {
        return results.map((r: any) => {
          const rawPoster = r.poster?.big || r.poster?.medium || null;
          return {
            mediaRef: { id: String(r.anime_id || r.id), title: r.title },
            title: r.title,
            posterUrl: rawPoster && rawPoster.startsWith("//") ? `https:${rawPoster}` : rawPoster,
            score: r.rating ?? r.score ?? null,
            year: r.year ?? null,
          };
        });
      }
    } catch {}

    try {
      const fallback = await fetchYummy("search?q=Horimiya", context);
      return parseSearchResults(fallback).slice(0, pageSize).map((r: any) => {
        const rawPoster = r.poster?.big || r.poster?.medium || null;
        return {
          mediaRef: { id: String(r.anime_id || r.id), title: r.title },
          title: r.title,
          posterUrl: rawPoster && rawPoster.startsWith("//") ? `https:${rawPoster}` : rawPoster,
          score: r.rating ?? null,
        };
      });
    } catch {
      return [];
    }
  },

  async getLatest(page, pageSize, context) {
    try {
      const res = await fetchYummy(`anime?sort=updates&page=${page}&limit=${pageSize}`, context);
      const results = parseSearchResults(res);
      return results.map((r: any) => {
        const rawPoster = r.poster?.big || r.poster?.medium || null;
        return {
          mediaRef: { id: String(r.anime_id || r.id), title: r.title },
          title: r.title,
          posterUrl: rawPoster && rawPoster.startsWith("//") ? `https:${rawPoster}` : rawPoster,
          score: r.rating ?? r.score ?? null,
          year: r.year ?? null,
        };
      });
    } catch {
      return [];
    }
  },

  async getPoster(mediaRef, context) {
    const title = cleanForSearch(mediaRef.title || "");
    if (!title) return null;

    const shikimoriId = extractShikimoriId(mediaRef);

    try {
      const searchRes = await fetchYummy(`search?q=${encodeURIComponent(title)}`, context);
      const results = parseSearchResults(searchRes);
      if (results.length === 0) return null;

      let match: any = null;
      if (shikimoriId != null) {
        match = results.find(
          (r: any) =>
            r.remote_ids?.shikimori_id === shikimoriId ||
            r.remote_ids?.shikimori === shikimoriId
        );
      }
      if (!match) {
        match = results[0];
      }

      const poster = match?.poster;
      const rawPoster = poster?.big || poster?.fullsize || poster?.medium || null;
      if (!rawPoster) return null;
      if (rawPoster.startsWith("//")) return `https:${rawPoster}`;
      return rawPoster;
    } catch {
      return null;
    }
  },
});
