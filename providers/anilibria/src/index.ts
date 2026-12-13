import { defineProvider } from "@zenith-anime/sdk/provider";
import type {
  CatalogMediaDetails,
  CatalogMediaItem,
  CatalogSearchResult,
  CatalogSection,
  FilterGroup,
  MediaRef,
  ProviderContext,
  ProviderEpisode,
  ProviderMediaStream,
  ProviderTorrentSource,
  ProviderVideoSource,
} from "@zenith-anime/sdk";
import "@zenith-anime/sdk/dispatcher";
import { runProbe, runTest } from "../../../shared/probe.js";
import { parseIntSafe, parseYear } from "../../../shared/media.js";
import { titleSimilarity } from "../../../shared/text.js";

const USER_AGENT = "Zenith-App/1.1.0";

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
  trackers: string[] = DEFAULT_ANILIBRIA_TRACKERS,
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

export const DEFAULT_API_MIRRORS = [
  "https://anilibria.top/api/v1/",
  "https://aniliberty.top/api/v1/",
] as const;

export async function getBaseApiUrls(context: ProviderContext): Promise<string[]> {
  const configured = (await context.getSetting("base_url"))?.trim();
  const list: string[] = [];
  if (configured && configured.startsWith("http")) {
    list.push(configured.endsWith("/") ? configured : `${configured}/`);
  }
  for (const m of DEFAULT_API_MIRRORS) {
    if (!list.includes(m)) list.push(m);
  }
  return list;
}

export async function getBaseApiUrl(context: ProviderContext): Promise<string> {
  const urls = await getBaseApiUrls(context);
  return urls[0] ?? DEFAULT_API_MIRRORS[0];
}

async function fetchApiWithFallback(
  path: string,
  context: ProviderContext,
): Promise<{ res: Awaited<ReturnType<ProviderContext["fetch"]>>; baseApi: string; baseDomain: string }> {
  const mirrors = await getBaseApiUrls(context);
  let lastRes: Awaited<ReturnType<ProviderContext["fetch"]>> | null = null;
  let lastBase = mirrors[0] ?? DEFAULT_API_MIRRORS[0];
  let lastErr: unknown = null;

  for (const baseApi of mirrors) {
    lastBase = baseApi;
    try {
      const res = await context.fetch(`${baseApi}${path.replace(/^\/+/, "")}`, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      });
      if (res.ok) {
        return { res, baseApi, baseDomain: getBaseDomain(baseApi) };
      }
      lastRes = res;
      if (res.status < 500 && res.status !== 410 && res.status !== 403) {
        return { res, baseApi, baseDomain: getBaseDomain(baseApi) };
      }
    } catch (err) {
      lastErr = err;
    }
  }

  if (lastRes) {
    return { res: lastRes, baseApi: lastBase, baseDomain: getBaseDomain(lastBase) };
  }
  throw lastErr ?? new Error("All AniLibria/AniLiberty API mirrors failed");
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
    russian?: string;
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
  description?: string;
  season?: { year?: number | string };
  year?: number | string;
  episodes_total?: number | string;
  genres?: Array<string | { name?: string }>;
  status?: { code?: string; description?: string };
  is_ongoing?: boolean;
  is_in_production?: boolean;
  shikimori?: number | string | { id?: number | string; rating?: number | string } | null;
  mal?: number | string | { id?: number | string; rating?: number | string } | null;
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
  if (
    typeof json === "object" &&
    (json.id != null || json.code || json.name || json.names || json.episodes || json.torrents)
  ) {
    return [json];
  }
  return [];
}

function extractReleasePoster(rel: AniLibriaRelease, baseDomain: string): string | null {
  const rawPoster =
    rel.poster?.optimized?.preview ||
    rel.poster?.preview ||
    rel.poster?.src ||
    rel.posters?.original?.url ||
    rel.posters?.medium?.url;
  return normalizeUrl(rawPoster, baseDomain);
}

function extractReleaseTitle(rel: AniLibriaRelease): string {
  return rel.name?.russian || rel.name?.main || rel.names?.ru || rel.name?.english || rel.names?.en || rel.code || "";
}

function extractExternalId(val: AniLibriaRelease["shikimori"]): string | null {
  if (val == null) return null;
  if (typeof val === "number" || typeof val === "string") {
    const s = String(val).trim();
    return s || null;
  }
  if (typeof val === "object" && val.id != null) {
    const s = String(val.id).trim();
    return s || null;
  }
  return null;
}

function extractExternalScore(rel: AniLibriaRelease | null | undefined): number | null {
  if (!rel) return null;
  const raw =
    (typeof rel.shikimori === "object" && rel.shikimori ? rel.shikimori.rating : null) ??
    (typeof rel.mal === "object" && rel.mal ? rel.mal.rating : null);
  if (raw == null) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function mapReleaseToCatalogItem(rel: AniLibriaRelease, baseDomain: string): CatalogMediaItem {
  const id = String(rel.id ?? rel.code ?? "");
  const title = extractReleaseTitle(rel);
  const originalTitle = rel.name?.english || rel.names?.en || null;
  const year = parseYear(rel.year ?? rel.season?.year) ?? null;
  const totalEpisodes = parseIntSafe(rel.episodes_total) ?? null;

  const externalIds: Record<string, string> = {};
  const shikiId = extractExternalId(rel.shikimori);
  const malId = extractExternalId(rel.mal);
  if (shikiId) externalIds.shikimori = shikiId;
  if (malId) externalIds.mal = malId;

  return {
    mediaRef: {
      id,
      title,
      ...(Object.keys(externalIds).length > 0 ? { externalIds } : {}),
      alternateTitles: [rel.code, rel.alias, rel.name?.english, rel.names?.en].filter(
        (x): x is string => typeof x === "string" && x.length > 0,
      ),
    },
    title,
    originalTitle,
    posterUrl: extractReleasePoster(rel, baseDomain),
    score: extractExternalScore(rel),
    year,
    totalEpisodes,
  };
}

function rankReleases(releases: AniLibriaRelease[], queryTitle: string): AniLibriaRelease[] {
  if (releases.length <= 1 || !queryTitle.trim()) return releases;
  return [...releases].sort((a, b) => {
    const scoreOf = (r: AniLibriaRelease) => {
      const names = [r.name?.main, r.name?.russian, r.name?.english, r.names?.ru, r.names?.en].filter(
        (x): x is string => typeof x === "string" && x.length > 0,
      );
      return names.reduce((max, n) => Math.max(max, titleSimilarity(queryTitle, n)), 0);
    };
    return scoreOf(b) - scoreOf(a);
  });
}

export function mapEpisodesToVideoSource(
  release: AniLibriaRelease,
  baseDomain: string,
): ProviderVideoSource | null {
  const episodes: ProviderEpisode[] = [];

  if (Array.isArray(release.episodes) && release.episodes.length > 0) {
    for (const ep of release.episodes) {
      const parsedNum = typeof ep.ordinal === "number" ? ep.ordinal : Number.parseInt(String(ep.ordinal ?? ""), 10);
      const num = !Number.isNaN(parsedNum) ? parsedNum : 1;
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

  if (episodes.length === 0 && release.player?.list) {
    for (const [key, ep] of Object.entries(release.player.list)) {
      const parsedKey = Number.parseInt(key, 10);
      const num = ep.episode ?? (!Number.isNaN(parsedKey) ? parsedKey : 1);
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
  _baseDomain: string,
): ProviderTorrentSource[] {
  if (!Array.isArray(release.torrents) || release.torrents.length === 0) {
    return [];
  }

  const releaseTitle = extractReleaseTitle(release) || "AniLibria";
  const sources: ProviderTorrentSource[] = [];

  for (const t of release.torrents) {
    const seriesDesc = t.series?.description || t.series?.value || t.series?.string || "Релиз";
    const qualityStr = t.quality?.description || t.quality?.value || t.quality?.string || "1080p";
    const title = `${releaseTitle} [${seriesDesc}] (${qualityStr})`;
    const infoHash = t.hash?.toLowerCase() || null;
    const magnetUri = t.magnet || (infoHash ? buildAniLibriaMagnet(infoHash, title) : null);

    sources.push({
      title,
      infoHash,
      magnetUri,
      size: t.size || t.total_size || 0,
      seeders: t.seeders || 0,
      leechers: t.leechers || 0,
      quality: qualityStr.includes("720") ? "720p" : "1080p",
      trackerName: "AniLibria",
      translationName: "AniLibria",
      translationType: "DUB",
    });
  }

  return sources;
}

function collectQueries(mediaRef: MediaRef): string[] {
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
  return queries;
}

export default defineProvider({
  async test(context) {
    return runTest(async () => {
      const { res, baseApi } = await fetchApiWithFallback("app/search/releases?query=Bocchi&limit=1", context);
      if (res.status >= 200 && res.status < 400) {
        const json = await res.json().catch(() => null);
        const count = parseReleasesPayload(json).length;
        return { ok: true, message: `AniLibria API активен (${getBaseDomain(baseApi)}, найдено релизов: ${count})` };
      }
      return { ok: false, message: `AniLibria вернул статус HTTP ${res.status}` };
    });
  },

  async probeStatus(context) {
    return runProbe(async () => {
      const { res, baseApi } = await fetchApiWithFallback("anime/releases/latest?limit=1", context);
      if (res.ok) {
        return { ok: true, status: "OK", details: { baseUrl: baseApi } };
      }
      return { ok: false, status: "ERROR", details: { baseUrl: baseApi }, message: `HTTP ${res.status}` };
    });
  },

  async getContentPolicy(context) {
    const en = context?.locale?.toLowerCase().startsWith("en") === true;
    return {
      supportsAgeRating: false,
      ratingTiers: [],
      supportsAdultToggle: false,
      unsupportedReason: en
        ? "AniLibria API does not support age-rating or 18+ catalog filtering."
        : "API AniLibria не поддерживает фильтрацию по возрастному рейтингу или 18+.",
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
            options: ["fresh_at_desc", "rating_desc", "year_desc"],
            optionLabels: en
              ? { fresh_at_desc: "Recently updated", rating_desc: "By rating", year_desc: "By year" }
              : { fresh_at_desc: "Недавно обновлённые", rating_desc: "По рейтингу", year_desc: "По году" },
            defaultIndex: 0,
          },
        ],
      },
    ];
  },

  async getSources(mediaRef, context, episodeNumber): Promise<ProviderVideoSource[]> {
    const queries = collectQueries(mediaRef);
    const baseApi = await getBaseApiUrl(context);
    const baseDomain = getBaseDomain(baseApi);

    for (const query of queries) {
      try {
        const res = await context.fetch(`${baseApi}app/search/releases?query=${encodeURIComponent(query)}&limit=5`, {
          headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        });
        if (!res.ok) continue;

        const releases = rankReleases(parseReleasesPayload(await res.json()), mediaRef.title || query);
        for (let release of releases) {
          if (!release.episodes?.length && !release.player?.list) {
            try {
              const fullRes = await context.fetch(`${baseApi}anime/releases/${release.id}`, {
                headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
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
              // proceed with partial release
            }
          }

          const videoSource = mapEpisodesToVideoSource(release, baseDomain);
          if (videoSource) {
            if (episodeNumber != null) {
              const filtered = videoSource.episodes.filter((e: ProviderEpisode) => e.number === episodeNumber);
              if (filtered.length > 0) {
                return [{ ...videoSource, episodes: filtered }];
              }
            }
            return [videoSource];
          }
        }
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        context.logger.warn(`AniLibria search error for '${query}': ${msg}`);
      }
    }

    return [];
  },

  async resolveEpisode(episode, context): Promise<ProviderMediaStream[]> {
    const baseApi = await getBaseApiUrl(context);
    const baseDomain = getBaseDomain(baseApi);
    const headers = { Referer: `${baseDomain}/`, "User-Agent": USER_AGENT };

    const streams: ProviderMediaStream[] = [];
    if (episode.quality && typeof episode.quality === "object") {
      for (const [qual, rawUrl] of Object.entries(episode.quality)) {
        const url = typeof rawUrl === "string" ? rawUrl : "";
        if (url) {
          streams.push({
            url,
            quality: qual,
            isHls: url.includes(".m3u8"),
            headers,
          });
        }
      }
    }

    if (streams.length === 0 && episode.url) {
      streams.push({
        url: episode.url,
        quality: "Auto",
        isHls: episode.url.includes(".m3u8"),
        headers,
      });
    }

    streams.sort((a, b) => {
      const qa = Number.parseInt(a.quality?.replace(/\D/g, "") || "0", 10);
      const qb = Number.parseInt(b.quality?.replace(/\D/g, "") || "0", 10);
      return qb - qa;
    });

    return streams;
  },

  async searchTorrents(mediaRef, context): Promise<ProviderTorrentSource[]> {
    const queries = collectQueries(mediaRef);
    const baseApi = await getBaseApiUrl(context);
    const baseDomain = getBaseDomain(baseApi);
    const results: ProviderTorrentSource[] = [];
    const seenHashes = new Set<string>();

    for (const query of queries) {
      try {
        const res = await context.fetch(`${baseApi}app/search/releases?query=${encodeURIComponent(query)}&limit=5`, {
          headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        });
        if (!res.ok) continue;

        const releases = rankReleases(parseReleasesPayload(await res.json()), mediaRef.title || query);
        for (let release of releases) {
          if (!release.torrents?.length) {
            try {
              const fullRes = await context.fetch(`${baseApi}anime/releases/${release.id}`, {
                headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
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

          for (const t of mapTorrentsToSources(release, baseDomain)) {
            const key = t.infoHash || t.magnetUri || t.title;
            if (!seenHashes.has(key)) {
              seenHashes.add(key);
              results.push(t);
            }
          }
        }

        if (results.length > 0) break;
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        context.logger.warn(`AniLibria torrent search error for '${query}': ${msg}`);
      }
    }

    return results;
  },

  async getTorrentSources(mediaRef, _episodeNumber, context): Promise<ProviderTorrentSource[]> {
    return this.searchTorrents!(mediaRef, context);
  },

  async getSearch(query, page, pageSize, context, filters): Promise<CatalogSearchResult> {
    const cleanQuery = cleanForSearch(query || "");
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeSize = Math.max(1, Math.min(50, Math.floor(Number(pageSize) || 20)));
    const baseApi = await getBaseApiUrl(context);
    const baseDomain = getBaseDomain(baseApi);

    if (!cleanQuery) {
      const sort = typeof filters?.sort === "string" ? filters.sort : "fresh_at_desc";
      try {
        const res = await context.fetch(`${baseApi}anime/catalog/releases?sort=${encodeURIComponent(sort)}&page=${safePage}&limit=${safeSize}`, {
          headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        });
        if (!res.ok) return { items: [], hasNextPage: false };
        const items = parseReleasesPayload(await res.json()).map((rel) => mapReleaseToCatalogItem(rel, baseDomain));
        return { items, hasNextPage: items.length >= safeSize };
      } catch {
        return { items: [], hasNextPage: false };
      }
    }

    try {
      const res = await context.fetch(`${baseApi}app/search/releases?query=${encodeURIComponent(cleanQuery)}&limit=${safeSize}`, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      });
      if (!res.ok) return { items: [], hasNextPage: false };

      const items = parseReleasesPayload(await res.json()).map((rel) => mapReleaseToCatalogItem(rel, baseDomain));
      return { items, hasNextPage: items.length >= safeSize };
    } catch {
      return { items: [], hasNextPage: false };
    }
  },

  async getDetails(mediaRef, context): Promise<CatalogMediaDetails> {
    const baseApi = await getBaseApiUrl(context);
    const baseDomain = getBaseDomain(baseApi);

    let release: AniLibriaRelease | null = null;
    if (mediaRef.id && !Number.isNaN(Number.parseInt(mediaRef.id, 10))) {
      try {
        const res = await context.fetch(`${baseApi}anime/releases/${mediaRef.id}`, {
          headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        });
        if (res.ok) {
          const parsed = parseReleasesPayload(await res.json());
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
          const res = await context.fetch(`${baseApi}app/search/releases?query=${encodeURIComponent(q)}&limit=3`, {
            headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
          });
          if (res.ok) {
            const releases = rankReleases(parseReleasesPayload(await res.json()), mediaRef.title || q);
            if (releases.length > 0) release = releases[0];
          }
        } catch {
          release = null;
        }
      }
    }

    const title = release ? extractReleaseTitle(release) || mediaRef.title || "" : mediaRef.title || "";
    const posterUrl = release ? extractReleasePoster(release, baseDomain) : null;
    const year = parseYear(release?.year ?? release?.season?.year) ?? null;
    const episodesCount = parseIntSafe(release?.episodes_total) ?? null;
    const genres = Array.isArray(release?.genres)
      ? release.genres.map((g) => (typeof g === "string" ? g : g.name || "")).filter(Boolean)
      : [];

    const derivedStatus =
      release?.status?.code ||
      release?.status?.description ||
      (release?.is_ongoing ? "ONGOING" : release?.is_in_production ? "ANONS" : release ? "RELEASED" : null);

    const externalIds: Record<string, string> = { ...(mediaRef.externalIds || {}) };
    const shikiId = extractExternalId(release?.shikimori);
    const malId = extractExternalId(release?.mal);
    if (shikiId) externalIds.shikimori = shikiId;
    if (malId) externalIds.mal = malId;

    return {
      mediaRef: {
        ...mediaRef,
        id: String(release?.id || mediaRef.id),
        title,
        ...(Object.keys(externalIds).length > 0 ? { externalIds } : {}),
      },
      title,
      originalTitle: release?.name?.english || release?.names?.en || null,
      description: release?.description || null,
      posterUrl,
      score: extractExternalScore(release),
      year,
      episodesCount,
      genres,
      studios: ["AniLibria"],
      status: derivedStatus,
    };
  },

  async getHomeSections(context): Promise<CatalogSection[]> {
    const [latest, popular] = await Promise.all([
      this.getLatest!(1, 10, context).catch(() => []),
      this.getPopular!(1, 10, context).catch(() => []),
    ]);
    const sections: CatalogSection[] = [];
    if (latest.length > 0) sections.push({ title: "Свежие релизы AniLibria", items: latest });
    if (popular.length > 0) sections.push({ title: "Популярное на AniLibria", items: popular });
    return sections;
  },

  async getPopular(page, pageSize, context): Promise<CatalogMediaItem[]> {
    const baseApi = await getBaseApiUrl(context);
    const baseDomain = getBaseDomain(baseApi);
    try {
      const res = await context.fetch(`${baseApi}anime/catalog/releases?sort=fresh_at_desc&page=${page}&limit=${pageSize}`, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      });
      if (!res.ok) return [];
      return parseReleasesPayload(await res.json()).map((rel) => mapReleaseToCatalogItem(rel, baseDomain));
    } catch {
      return [];
    }
  },

  async getLatest(page, pageSize, context): Promise<CatalogMediaItem[]> {
    const baseApi = await getBaseApiUrl(context);
    const baseDomain = getBaseDomain(baseApi);
    try {
      const res = await context.fetch(`${baseApi}anime/releases/latest?limit=${pageSize}`, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      });
      if (res.ok) {
        const items = parseReleasesPayload(await res.json()).map((rel) => mapReleaseToCatalogItem(rel, baseDomain));
        if (items.length > 0) return items;
      }
    } catch {
      // Fall back to catalog endpoint
    }
    return this.getPopular!(page, pageSize, context);
  },

  async getPoster(mediaRef, context): Promise<string | null> {
    const queries = collectQueries(mediaRef);
    const baseApi = await getBaseApiUrl(context);
    const baseDomain = getBaseDomain(baseApi);

    for (const query of queries) {
      try {
        const res = await context.fetch(`${baseApi}app/search/releases?query=${encodeURIComponent(query)}&limit=3`, {
          headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        });
        if (!res.ok) continue;

        const releases = rankReleases(parseReleasesPayload(await res.json()), mediaRef.title || query);
        for (const rel of releases) {
          const poster = extractReleasePoster(rel, baseDomain);
          if (poster) return poster;
        }
      } catch {
        // proceed
      }
    }

    return null;
  },
});
