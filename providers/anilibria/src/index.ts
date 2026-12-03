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
  ProviderTorrentSource,
  ProviderVideoSource,
} from "@zenith/sdk/models";
import { ProviderContext } from "@zenith/sdk/broker";
import "@zenith/sdk/dispatcher";

export async function getProviderMode(context: ProviderContext): Promise<"API" | "SCRAPING"> {
  const mode = (await context.getSetting("providerMode"))?.trim();
  return mode === "SCRAPING" ? "SCRAPING" : "API";
}

export const DEFAULT_ANILIBRIA_TRACKERS = [
  "http://anilibria.top:6969/announce",
  "http://re-tracker.ru/announce",
  "http://tracker.anilibria.tv:6969/announce",
  "udp://tracker.opentrackr.org:1337/announce",
];

export function cleanForSearch(raw: string): string {
  return raw
    .replace(/[«»""''`]/g, "")
    .replace(/[:!?.,;()\[\]{}&/\\#*~\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeUrl(url: string | null | undefined, baseDomain: string): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return trimmed;
  const domain = baseDomain.replace(/\/+$/, "");
  const path = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return `${domain}${path}`;
}

export function buildAniLibriaMagnet(
  infoHash: string,
  displayName?: string,
  trackers: string[] = DEFAULT_ANILIBRIA_TRACKERS
): string {
  let uri = `magnet:?xt=urn:btih:${infoHash.toLowerCase()}`;
  if (displayName) {
    uri += `&dn=${encodeURIComponent(displayName)}`;
  }
  for (const tr of trackers) {
    uri += `&tr=${encodeURIComponent(tr)}`;
  }
  return uri;
}

export async function getBaseApiUrl(context: ProviderContext): Promise<string> {
  const configured = (await context.getSetting("base_url"))?.trim();
  if (configured && configured.startsWith("http")) {
    return configured.endsWith("/") ? configured : `${configured}/`;
  }
  return "https://anilibria.top/api/v1/";
}

export function getBaseDomain(apiUrl: string): string {
  try {
    const parsed = new URL(apiUrl);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return "https://anilibria.top";
  }
}

export interface AniLibriaRelease {
  id: number | string;
  name?: {
    main?: string;
    english?: string;
    alternative?: string;
  };
  names?: {
    ru?: string;
    en?: string;
    alternative?: string;
  };
  alias?: string;
  code?: string;
  poster?: {
    src?: string;
    preview?: string;
    thumbnail?: string;
    optimized?: {
      preview?: string;
      thumbnail?: string;
    };
  };
  posters?: {
    small?: { url?: string };
    medium?: { url?: string };
    original?: { url?: string };
  };
  episodes?: Array<{
    id?: string;
    name?: string;
    ordinal?: number | string;
    hls_1080?: string;
    hls_720?: string;
    hls_480?: string;
  }>;
  player?: {
    list?: Record<
      string,
      {
        episode?: number;
        name?: string;
        hls?: {
          fhd?: string;
          hd?: string;
          sd?: string;
        };
      }
    >;
  };
  torrents?: Array<{
    id?: number;
    hash?: string;
    magnet?: string;
    quality?: {
      value?: string;
      description?: string;
      string?: string;
    };
    series?: {
      value?: string;
      description?: string;
      string?: string;
    };
    size?: number;
    total_size?: number;
    seeders?: number;
    leechers?: number;
  }>;
}

export function parseReleasesPayload(json: any): AniLibriaRelease[] {
  if (!json) return [];
  if (Array.isArray(json)) return json;
  if (Array.isArray(json.data)) return json.data;
  if (Array.isArray(json.list)) return json.list;
  if (json.data && typeof json.data === "object" && !Array.isArray(json.data)) {
    return [json.data];
  }
  if (typeof json === "object" && (json.id != null || json.code || json.name || json.names || json.episodes || json.torrents)) {
    return [json];
  }
  return [];
}

export function mapEpisodesToVideoSource(
  release: AniLibriaRelease,
  baseDomain: string
): ProviderVideoSource | null {
  const episodes: ProviderEpisode[] = [];

  // 1. v1 format: release.episodes
  if (Array.isArray(release.episodes) && release.episodes.length > 0) {
    for (const ep of release.episodes) {
      const parsedNum = typeof ep.ordinal === "number" ? ep.ordinal : parseInt(String(ep.ordinal ?? ""), 10);
      const num = !isNaN(parsedNum) ? parsedNum : 1;
      const hls1080 = normalizeUrl(ep.hls_1080, baseDomain);
      const hls720 = normalizeUrl(ep.hls_720, baseDomain);
      const hls480 = normalizeUrl(ep.hls_480, baseDomain);

      const bestUrl = hls1080 || hls720 || hls480;
      if (!bestUrl) continue;

      const qualityMap: Record<string, string> = {};
      if (hls1080) qualityMap["1080p"] = hls1080;
      if (hls720) qualityMap["720p"] = hls720;
      if (hls480) qualityMap["480p"] = hls480;

      episodes.push({
        number: num,
        url: bestUrl,
        quality: qualityMap,
        providerId: "anilibria",
      });
    }
  }

  // 2. v3 format: release.player.list
  if (episodes.length === 0 && release.player?.list) {
    for (const [key, ep] of Object.entries(release.player.list)) {
      const parsedKey = parseInt(key, 10);
      const num = ep.episode ?? (!isNaN(parsedKey) ? parsedKey : 1);
      const fhd = normalizeUrl(ep.hls?.fhd, baseDomain);
      const hd = normalizeUrl(ep.hls?.hd, baseDomain);
      const sd = normalizeUrl(ep.hls?.sd, baseDomain);

      const bestUrl = fhd || hd || sd;
      if (!bestUrl) continue;

      const qualityMap: Record<string, string> = {};
      if (fhd) qualityMap["1080p"] = fhd;
      if (hd) qualityMap["720p"] = hd;
      if (sd) qualityMap["480p"] = sd;

      episodes.push({
        number: num,
        url: bestUrl,
        quality: qualityMap,
        providerId: "anilibria",
      });
    }
  }

  if (episodes.length === 0) return null;

  episodes.sort((a, b) => a.number - b.number);

  return {
    name: "AniLibria",
    translationName: "AniLibria",
    translationType: "DUB",
    episodes,
  };
}

export function mapTorrentsToSources(
  release: AniLibriaRelease,
  baseDomain: string
): ProviderTorrentSource[] {
  if (!Array.isArray(release.torrents) || release.torrents.length === 0) {
    return [];
  }

  const releaseTitle =
    release.name?.main || release.names?.ru || release.name?.english || release.names?.en || "AniLibria";

  const sources: ProviderTorrentSource[] = [];

  for (const t of release.torrents) {
    const seriesDesc =
      t.series?.description || t.series?.value || t.series?.string || "Релиз";
    const qualityStr =
      t.quality?.description || t.quality?.value || t.quality?.string || "1080p";

    const title = `${releaseTitle} [${seriesDesc}] (${qualityStr})`;
    const infoHash = t.hash?.toLowerCase() || null;
    const magnetUri =
      t.magnet || (infoHash ? buildAniLibriaMagnet(infoHash, title) : null);
    const size = t.size || t.total_size || 0;
    const seeders = t.seeders || 0;
    const leechers = t.leechers || 0;

    sources.push({
      title,
      infoHash,
      magnetUri,
      size,
      seeders,
      leechers,
      quality: qualityStr.includes("720") ? "720p" : "1080p",
      trackerName: "AniLibria",
      translationName: "AniLibria",
      translationType: "DUB",
    });
  }

  return sources;
}

export default defineProvider({
  async test(context) {
    const start = Date.now();
    try {
      const baseApi = await getBaseApiUrl(context);
      const url = `${baseApi}app/search/releases?query=Bocchi&limit=1`;
      const res = await context.fetch(url, {
        headers: {
          "User-Agent": "Zenith-App/0.1.0",
          Accept: "application/json",
        },
      });
      const latencyMs = Date.now() - start;
      if (res.status >= 200 && res.status < 400) {
        const json = await res.json().catch(() => null);
        const count = parseReleasesPayload(json).length;
        return {
          success: true,
          message: `AniLibria API активен (найдено релизов: ${count})`,
          latencyMs,
        };
      }
      return {
        success: false,
        error: `AniLibria вернул статус HTTP ${res.status}`,
        latencyMs,
      };
    } catch (e: any) {
      return {
        success: false,
        error: `Ошибка подключения к AniLibria: ${e?.message || String(e)}`,
        latencyMs: Date.now() - start,
      };
    }
  },

  async probeStatus(context) {
    const start = Date.now();
    const baseApi = await getBaseApiUrl(context);
    return {
      status: "OK",
      isOperational: true,
      details: { baseUrl: baseApi },
      latencyMs: Date.now() - start,
    };
  },

  async getSources(
    mediaRef: MediaRef,
    context: ProviderContext,
    episodeNumber?: number
  ): Promise<ProviderVideoSource[]> {
    const queries: string[] = [];
    if (mediaRef.title?.trim()) {
      queries.push(mediaRef.title.trim());
      const clean = cleanForSearch(mediaRef.title);
      if (clean && clean !== mediaRef.title) queries.push(clean);
    }
    if (Array.isArray(mediaRef.alternateTitles)) {
      for (const alt of mediaRef.alternateTitles) {
        if (alt?.trim() && !queries.includes(alt.trim())) {
          queries.push(alt.trim());
          const clean = cleanForSearch(alt);
          if (clean && !queries.includes(clean)) queries.push(clean);
        }
      }
    }

    const baseApi = await getBaseApiUrl(context);
    const baseDomain = getBaseDomain(baseApi);

    for (const query of queries) {
      try {
        const searchUrl = `${baseApi}app/search/releases?query=${encodeURIComponent(query)}&limit=5`;
        const res = await context.fetch(searchUrl, {
          headers: { "User-Agent": "Zenith-App/0.1.0", Accept: "application/json" },
        });
        if (!res.ok) continue;

        const releases = parseReleasesPayload(await res.json());
        for (let release of releases) {
          // If episodes are missing, fetch full release
          if (!release.episodes?.length && !release.player?.list) {
            try {
              const fullUrl = `${baseApi}anime/releases/${release.id}`;
              const fullRes = await context.fetch(fullUrl, {
                headers: { "User-Agent": "Zenith-App/0.1.0", Accept: "application/json" },
              });
              if (fullRes.ok) {
                const fullPayload = await fullRes.json();
                if (Array.isArray(fullPayload?.episodes)) {
                  release = { ...release, episodes: fullPayload.episodes };
                } else {
                  const parsed = parseReleasesPayload(fullPayload);
                  if (parsed.length > 0) release = { ...release, ...parsed[0] };
                }
              }
            } catch {
              // proceed
            }
          }

          const videoSource = mapEpisodesToVideoSource(release, baseDomain);
          if (videoSource) {
            if (episodeNumber != null) {
              const filtered = videoSource.episodes.filter((e) => e.number === episodeNumber);
              if (filtered.length > 0) {
                return [{ ...videoSource, episodes: filtered }];
              }
            }
            return [videoSource];
          }
        }
      } catch (e: any) {
        context.logger.warn(`AniLibria search error for '${query}': ${e?.message || e}`);
      }
    }

    return [];
  },

  async resolveEpisode(episode: ProviderEpisode, context: ProviderContext): Promise<ProviderMediaStream[]> {
    const baseApi = await getBaseApiUrl(context);
    const baseDomain = getBaseDomain(baseApi);

    const streams: ProviderMediaStream[] = [];
    if (episode.quality && typeof episode.quality === "object") {
      for (const [qual, url] of Object.entries(episode.quality)) {
        if (url) {
          streams.push({
            url,
            quality: qual,
            isHls: url.includes(".m3u8"),
            headers: {
              Referer: `${baseDomain}/`,
              "User-Agent": "Zenith-App/0.1.0",
            },
          });
        }
      }
    }

    if (streams.length === 0 && episode.url) {
      streams.push({
        url: episode.url,
        quality: "Auto",
        isHls: episode.url.includes(".m3u8"),
        headers: {
          Referer: `${baseDomain}/`,
          "User-Agent": "Zenith-App/0.1.0",
        },
      });
    }

    streams.sort((a, b) => {
      const qa = parseInt(a.quality?.replace(/\D/g, "") || "0", 10);
      const qb = parseInt(b.quality?.replace(/\D/g, "") || "0", 10);
      return qb - qa;
    });

    return streams;
  },

  async searchTorrents(mediaRef: MediaRef, context: ProviderContext): Promise<ProviderTorrentSource[]> {
    const queries: string[] = [];
    if (mediaRef.title?.trim()) {
      queries.push(mediaRef.title.trim());
      const clean = cleanForSearch(mediaRef.title);
      if (clean && clean !== mediaRef.title) queries.push(clean);
    }
    if (Array.isArray(mediaRef.alternateTitles)) {
      for (const alt of mediaRef.alternateTitles) {
        if (alt?.trim() && !queries.includes(alt.trim())) {
          queries.push(alt.trim());
        }
      }
    }

    const baseApi = await getBaseApiUrl(context);
    const baseDomain = getBaseDomain(baseApi);
    const results: ProviderTorrentSource[] = [];
    const seenHashes = new Set<string>();

    for (const query of queries) {
      try {
        const searchUrl = `${baseApi}app/search/releases?query=${encodeURIComponent(query)}&limit=5`;
        const res = await context.fetch(searchUrl, {
          headers: { "User-Agent": "Zenith-App/0.1.0", Accept: "application/json" },
        });
        if (!res.ok) continue;

        const releases = parseReleasesPayload(await res.json());
        for (let release of releases) {
          if (!release.torrents?.length) {
            try {
              const fullUrl = `${baseApi}anime/releases/${release.id}`;
              const fullRes = await context.fetch(fullUrl, {
                headers: { "User-Agent": "Zenith-App/0.1.0", Accept: "application/json" },
              });
              if (fullRes.ok) {
                const fullPayload = await fullRes.json();
                if (Array.isArray(fullPayload?.torrents)) {
                  release = { ...release, torrents: fullPayload.torrents };
                } else {
                  const parsed = parseReleasesPayload(fullPayload);
                  if (parsed.length > 0) release = { ...release, ...parsed[0] };
                }
              }
            } catch {
              // proceed
            }
          }

          const torrents = mapTorrentsToSources(release, baseDomain);
          for (const t of torrents) {
            const key = t.infoHash || t.magnetUri || t.title;
            if (!seenHashes.has(key)) {
              seenHashes.add(key);
              results.push(t);
            }
          }
        }

        if (results.length > 0) break;
      } catch (e: any) {
        context.logger.warn(`AniLibria torrent search error for '${query}': ${e?.message || e}`);
      }
    }

    return results;
  },

  async getTorrentSources(
    mediaRef: MediaRef,
    episodeNumber: number,
    context: ProviderContext
  ): Promise<ProviderTorrentSource[]> {
    return this.searchTorrents!(mediaRef, context);
  },

  async getSearch(query, page, pageSize, context) {
    const cleanQuery = cleanForSearch(query || "");
    if (!cleanQuery) return { items: [], hasNextPage: false };
    const baseApi = await getBaseApiUrl(context);
    const baseDomain = getBaseDomain(baseApi);

    const mode = await getProviderMode(context);
    if (mode === "SCRAPING") {
      try {
        const searchUrl = `${baseDomain}/pages/catalog.php?search=${encodeURIComponent(cleanQuery)}`;
        const res = await context.fetch(searchUrl, {
          headers: { "User-Agent": "Zenith-App/0.1.0" },
        });
        if (res.ok) {
          const html = await res.text();
          const $ = loadHtml(html);
          const scrapedItems: CatalogMediaItem[] = [];
          const seenIds = new Set<string>();
          const nodes = $(".good-item, .catalog-entry").length > 0 ? $(".good-item, .catalog-entry") : $("a[href*='/release/']");
          nodes.each((_, el) => {
            const link = $(el).is("a") ? $(el) : $(el).find("a[href*='/release/']").first();
            const href = link.attr("href") || "";
            const title = link.find(".title, .good-title, h4").text().trim() || link.text().trim();
            const poster = $(el).find("img").attr("src") || $(el).find("img").attr("data-src") || "";
            const idMatch = href.match(/\/release\/([^./]+)/);
            if (title && idMatch && !seenIds.has(idMatch[1])) {
              seenIds.add(idMatch[1]);
              scrapedItems.push({
                mediaRef: { id: idMatch[1], title },
                title,
                posterUrl: normalizeUrl(poster, baseDomain),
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
        context.logger?.warn?.(`AniLibria scraping search fallback: ${e?.message || e}`);
      }
    }

    try {
      const searchUrl = `${baseApi}app/search/releases?query=${encodeURIComponent(cleanQuery)}&limit=${pageSize}`;
      const res = await context.fetch(searchUrl, {
        headers: { "User-Agent": "Zenith-App/0.1.0", Accept: "application/json" },
      });
      if (!res.ok) return { items: [], hasNextPage: false };

      const releases = parseReleasesPayload(await res.json());
      const items: CatalogMediaItem[] = releases.map((rel: any) => {
        const id = String(rel.id ?? rel.code ?? "");
        const title = rel.name?.russian || rel.name?.main || rel.names?.ru || rel.code || "";
        const originalTitle = rel.name?.english || rel.names?.en || null;
        const rawPoster =
          rel.poster?.optimized?.preview ||
          rel.poster?.preview ||
          rel.poster?.src ||
          rel.posters?.original?.url ||
          rel.posters?.medium?.url;
        const posterUrl = normalizeUrl(rawPoster, baseDomain);
        const year = rel.season?.year != null ? parseInt(String(rel.season.year), 10) : null;
        const totalEpisodes = rel.episodes_total != null ? parseInt(String(rel.episodes_total), 10) : null;

        return {
          mediaRef: {
            id,
            title,
            alternateTitles: [rel.code, rel.name?.english, rel.names?.en].filter(Boolean),
          },
          title,
          originalTitle,
          posterUrl,
          score: null,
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
    const baseApi = await getBaseApiUrl(context);
    const baseDomain = getBaseDomain(baseApi);

    let release: any = null;
    if (mediaRef.id && !isNaN(parseInt(mediaRef.id, 10))) {
      try {
        const fullUrl = `${baseApi}anime/releases/${mediaRef.id}`;
        const res = await context.fetch(fullUrl, {
          headers: { "User-Agent": "Zenith-App/0.1.0", Accept: "application/json" },
        });
        if (res.ok) {
          const payload = await res.json();
          const parsed = parseReleasesPayload(payload);
          if (parsed.length > 0) release = parsed[0];
        }
      } catch {
        release = null;
      }
    }

    if (!release) {
      const q = cleanForSearch(mediaRef.title || "");
      if (q) {
        try {
          const searchUrl = `${baseApi}app/search/releases?query=${encodeURIComponent(q)}&limit=3`;
          const res = await context.fetch(searchUrl, {
            headers: { "User-Agent": "Zenith-App/0.1.0", Accept: "application/json" },
          });
          if (res.ok) {
            const releases = parseReleasesPayload(await res.json());
            if (releases.length > 0) release = releases[0];
          }
        } catch {
          release = null;
        }
      }
    }

    const title = release?.name?.russian || release?.name?.main || release?.names?.ru || mediaRef.title || "";
    const rawPoster =
      release?.poster?.optimized?.preview ||
      release?.poster?.preview ||
      release?.poster?.src ||
      release?.posters?.original?.url ||
      release?.posters?.medium?.url;
    const posterUrl = normalizeUrl(rawPoster, baseDomain);
    const year = release?.season?.year != null ? parseInt(String(release.season.year), 10) : null;
    const episodesCount = release?.episodes_total != null ? parseInt(String(release.episodes_total), 10) : null;
    const genres = Array.isArray(release?.genres)
      ? release.genres.map((g: any) => (typeof g === "string" ? g : (g.name || ""))).filter(Boolean)
      : [];

    return {
      mediaRef: {
        ...mediaRef,
        id: String(release?.id || mediaRef.id),
        title,
      },
      title,
      originalTitle: release?.name?.english || release?.names?.en || null,
      description: release?.description || null,
      posterUrl,
      score: null,
      year: isNaN(year as number) ? null : year,
      episodesCount: isNaN(episodesCount as number) ? null : episodesCount,
      genres,
      studios: ["AniLibria"],
      status: release?.status?.code || null,
    };
  },

  async getHomeSections(context) {
    const [popular, latest] = await Promise.all([
      this.getPopular!(1, 10, context).catch(() => []),
      this.getLatest!(1, 10, context).catch(() => []),
    ]);
    const sections: CatalogSection[] = [];
    if (popular.length > 0) {
      sections.push({ title: "Свежие релизы AniLibria", items: popular });
    }
    if (latest.length > 0) {
      sections.push({ title: "Обновления озвучки", items: latest });
    }
    return sections;
  },

  async getPopular(page, pageSize, context) {
    const baseApi = await getBaseApiUrl(context);
    const baseDomain = getBaseDomain(baseApi);
    try {
      const url = `${baseApi}anime/catalog/releases?sort=fresh_at_desc&limit=${pageSize}`;
      const res = await context.fetch(url, {
        headers: { "User-Agent": "Zenith-App/0.1.0", Accept: "application/json" },
      });
      if (!res.ok) return [];
      const releases = parseReleasesPayload(await res.json());
      return releases.map((rel: any) => {
        const id = String(rel.id ?? rel.code ?? "");
        const title = rel.name?.russian || rel.name?.main || rel.names?.ru || rel.code || "";
        const rawPoster =
          rel.poster?.optimized?.preview ||
          rel.poster?.preview ||
          rel.poster?.src ||
          rel.posters?.original?.url;
        return {
          mediaRef: { id, title },
          title,
          posterUrl: normalizeUrl(rawPoster, baseDomain),
          year: rel.season?.year ?? null,
        };
      });
    } catch {
      return [];
    }
  },

  async getLatest(page, pageSize, context) {
    return this.getPopular!(page, pageSize, context);
  },

  async getPoster(mediaRef: MediaRef, context: ProviderContext): Promise<string | null> {
    const queries: string[] = [];
    if (mediaRef.title?.trim()) queries.push(mediaRef.title.trim());
    if (Array.isArray(mediaRef.alternateTitles)) {
      for (const alt of mediaRef.alternateTitles) {
        if (alt?.trim() && !queries.includes(alt.trim())) queries.push(alt.trim());
      }
    }

    const baseApi = await getBaseApiUrl(context);
    const baseDomain = getBaseDomain(baseApi);

    for (const query of queries) {
      try {
        const searchUrl = `${baseApi}app/search/releases?query=${encodeURIComponent(query)}&limit=3`;
        const res = await context.fetch(searchUrl, {
          headers: { "User-Agent": "Zenith-App/0.1.0", Accept: "application/json" },
        });
        if (!res.ok) continue;

        const releases = parseReleasesPayload(await res.json());
        for (const rel of releases) {
          const rawPoster =
            rel.poster?.optimized?.preview ||
            rel.poster?.preview ||
            rel.poster?.src ||
            rel.posters?.original?.url ||
            rel.posters?.medium?.url;
          if (rawPoster) {
            return normalizeUrl(rawPoster, baseDomain);
          }
        }
      } catch {
        // proceed
      }
    }

    return null;
  },
});
