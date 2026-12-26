import { defineProvider } from "@zenith-anime/sdk/provider";
import {
  buildMagnetUri,
  buildMirrorList,
  cleanForSearch,
  detectQuality,
  extractQueryCandidates,
  fetchWithMirrors,
  parseIntSafe,
  parseYear,
  resolveUrl,
  runProbe,
  runTest,
  safeJson,
  titleSimilarity,
  type CatalogMediaDetails,
  type CatalogMediaItem,
  type CatalogSearchResult,
  type CatalogSection,
  type FetchInit,
  type FetchResponse,
  type FilterGroup,
  type MediaRef,
  type ProviderContext,
  type ProviderEpisode,
  type ProviderMediaStream,
  type ProviderTorrentSource,
  type ProviderVideoSource,
} from "@zenith-anime/sdk";

export { cleanForSearch };

const USER_AGENT = "Zenith-App/1.1.0";

export const DEFAULT_ANILIBRIA_TRACKERS = [
  "http://anilibria.top:6969/announce",
  "http://re-tracker.ru/announce",
  "http://tracker.anilibria.tv:6969/announce",
  "udp://tracker.opentrackr.org:1337/announce",
];

export const DEFAULT_API_MIRRORS = [
  "https://anilibria.top/api/v1/",
  "https://aniliberty.top/api/v1/",
] as const;

export function normalizeUrl(url: string | null | undefined, baseDomain: string): string | null {
  return resolveUrl(baseDomain, url);
}

export function buildAniLibriaMagnet(
  infoHash: string,
  displayName?: string,
  trackers: readonly string[] = DEFAULT_ANILIBRIA_TRACKERS,
): string {
  return buildMagnetUri(infoHash, displayName, trackers);
}

export async function getBaseApiUrls(context: ProviderContext): Promise<string[]> {
  const configured = (await context.getSetting("base_url"))?.trim();
  return buildMirrorList(configured, DEFAULT_API_MIRRORS).map((mirror) => `${mirror}/`);
}

export async function getBaseApiUrl(context: ProviderContext): Promise<string> {
  const urls = await getBaseApiUrls(context);
  return urls[0] ?? DEFAULT_API_MIRRORS[0];
}

export function getBaseDomain(apiUrl: string): string {
  try {
    const parsed = new URL(apiUrl);
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return "https://anilibria.top";
  }
}

class MirrorHttpError extends Error {
  constructor(
    readonly status: number,
    readonly res: FetchResponse,
    readonly baseApi: string,
  ) {
    super(`HTTP ${status}`);
  }
}

function isRetryableStatus(status: number): boolean {
  return status >= 500 || status === 410 || status === 403;
}

async function fetchApiWithFallback(
  path: string,
  context: ProviderContext,
  params?: FetchInit["params"],
): Promise<{ res: FetchResponse; baseApi: string; baseDomain: string }> {
  const mirrors = await getBaseApiUrls(context);
  const cleanPath = path.replace(/^\/+/, "");

  try {
    const { mirror, result } = await fetchWithMirrors(
      mirrors,
      async (baseApi) => {
        const res = await context.fetch(`${baseApi}${cleanPath}`, {
          headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
          params,
        });
        if (!res.ok) {
          throw new MirrorHttpError(res.status, res, baseApi);
        }
        return res;
      },
      {
        logger: context.logger,
        shouldRetry: (err) => !(err instanceof MirrorHttpError) || isRetryableStatus(err.status),
      },
    );
    return { res: result, baseApi: mirror, baseDomain: getBaseDomain(mirror) };
  } catch (err) {
    if (err instanceof MirrorHttpError) {
      return { res: err.res, baseApi: err.baseApi, baseDomain: getBaseDomain(err.baseApi) };
    }
    throw err;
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
  return resolveUrl(baseDomain, rawPoster);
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
      const num = parseIntSafe(ep.ordinal) ?? 1;
      const hls1080 = resolveUrl(baseDomain, ep.hls_1080);
      const hls720 = resolveUrl(baseDomain, ep.hls_720);
      const hls480 = resolveUrl(baseDomain, ep.hls_480);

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
      const num = ep.episode ?? parseIntSafe(key) ?? 1;
      const fhd = resolveUrl(baseDomain, ep.hls?.fhd);
      const hd = resolveUrl(baseDomain, ep.hls?.hd);
      const sd = resolveUrl(baseDomain, ep.hls?.sd);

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
      quality: detectQuality(qualityStr, "1080p") ?? "1080p",
      trackerName: "AniLibria",
      translationName: "AniLibria",
      translationType: "DUB",
    });
  }

  return sources;
}

async function fetchFullRelease(
  release: AniLibriaRelease,
  context: ProviderContext,
): Promise<AniLibriaRelease> {
  try {
    const { res } = await fetchApiWithFallback(`anime/releases/${release.id}`, context);
    if (!res.ok) return release;
    const payload = await safeJson<any>(res);
    if (!payload) return release;
    if (Array.isArray(payload.episodes) || Array.isArray(payload.torrents)) {
      return { ...release, ...payload };
    }
    const parsed = parseReleasesPayload(payload);
    return parsed.length > 0 ? { ...release, ...parsed[0] } : release;
  } catch {
    return release;
  }
}

export default defineProvider({
  async test(context) {
    return runTest(async () => {
      const { res, baseDomain } = await fetchApiWithFallback("app/search/releases", context, {
        query: "Bocchi",
        limit: 1,
      });
      if (res.status >= 200 && res.status < 400) {
        const json = await safeJson(res);
        const count = parseReleasesPayload(json).length;
        return { ok: true, message: `AniLibria API активен (${baseDomain}, найдено релизов: ${count})` };
      }
      return { ok: false, message: `AniLibria вернул статус HTTP ${res.status}` };
    });
  },

  async probeStatus(context) {
    return runProbe(async () => {
      const { res, baseApi } = await fetchApiWithFallback("anime/releases/latest", context, { limit: 1 });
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
    const queries = extractQueryCandidates(mediaRef, { preferRussian: true, includeCleaned: true });

    for (const query of queries) {
      try {
        const { res, baseDomain } = await fetchApiWithFallback("app/search/releases", context, {
          query,
          limit: 5,
        });
        if (!res.ok) continue;

        const releases = rankReleases(parseReleasesPayload(await safeJson(res)), mediaRef.title || query);
        for (let release of releases) {
          if (!release.episodes?.length && !release.player?.list) {
            release = await fetchFullRelease(release, context);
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
    const baseDomain = getBaseDomain(await getBaseApiUrl(context));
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
      const qa = parseIntSafe(a.quality?.replace(/\D/g, "")) ?? 0;
      const qb = parseIntSafe(b.quality?.replace(/\D/g, "")) ?? 0;
      return qb - qa;
    });

    return streams;
  },

  async searchTorrents(mediaRef, context): Promise<ProviderTorrentSource[]> {
    const queries = extractQueryCandidates(mediaRef, { preferRussian: true, includeCleaned: true });
    const results: ProviderTorrentSource[] = [];
    const seenHashes = new Set<string>();

    for (const query of queries) {
      try {
        const { res, baseDomain } = await fetchApiWithFallback("app/search/releases", context, {
          query,
          limit: 5,
        });
        if (!res.ok) continue;

        const releases = rankReleases(parseReleasesPayload(await safeJson(res)), mediaRef.title || query);
        for (let release of releases) {
          if (!release.torrents?.length) {
            release = await fetchFullRelease(release, context);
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

  async getSearch(query, page, pageSize, context, filters): Promise<CatalogSearchResult> {
    const cleanQuery = cleanForSearch(query || "");
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeSize = Math.max(1, Math.min(50, Math.floor(Number(pageSize) || 20)));

    try {
      const { res, baseDomain } = cleanQuery
        ? await fetchApiWithFallback("app/search/releases", context, { query: cleanQuery, limit: safeSize })
        : await fetchApiWithFallback("anime/catalog/releases", context, {
            sort: typeof filters?.sort === "string" ? filters.sort : "fresh_at_desc",
            page: safePage,
            limit: safeSize,
          });
      if (!res.ok) return { items: [], hasNextPage: false };

      const items = parseReleasesPayload(await safeJson(res)).map((rel) => mapReleaseToCatalogItem(rel, baseDomain));
      return { items, hasNextPage: items.length >= safeSize };
    } catch {
      return { items: [], hasNextPage: false };
    }
  },

  async getDetails(mediaRef, context): Promise<CatalogMediaDetails> {
    let release: AniLibriaRelease | null = null;
    let baseDomain = getBaseDomain(await getBaseApiUrl(context));

    if (mediaRef.id && parseIntSafe(mediaRef.id) != null) {
      try {
        const fetched = await fetchApiWithFallback(`anime/releases/${mediaRef.id}`, context);
        baseDomain = fetched.baseDomain;
        if (fetched.res.ok) {
          const parsed = parseReleasesPayload(await safeJson(fetched.res));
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
          const fetched = await fetchApiWithFallback("app/search/releases", context, { query: q, limit: 3 });
          baseDomain = fetched.baseDomain;
          if (fetched.res.ok) {
            const releases = rankReleases(parseReleasesPayload(await safeJson(fetched.res)), mediaRef.title || q);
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
    const fetchPopular = async (): Promise<CatalogMediaItem[]> => {
      try {
        const { res, baseDomain } = await fetchApiWithFallback("anime/catalog/releases", context, {
          sort: "fresh_at_desc",
          page: 1,
          limit: 10,
        });
        if (!res.ok) return [];
        return parseReleasesPayload(await safeJson(res)).map((rel) => mapReleaseToCatalogItem(rel, baseDomain));
      } catch {
        return [];
      }
    };
    const fetchLatest = async (): Promise<CatalogMediaItem[]> => {
      try {
        const { res, baseDomain } = await fetchApiWithFallback("anime/releases/latest", context, { limit: 10 });
        if (res.ok) {
          const items = parseReleasesPayload(await safeJson(res)).map((rel) => mapReleaseToCatalogItem(rel, baseDomain));
          if (items.length > 0) return items;
        }
      } catch {
        // Fall back to catalog endpoint when latest is unavailable.
      }
      return fetchPopular();
    };
    const [latest, popular] = await Promise.all([fetchLatest(), fetchPopular()]);
    const sections: CatalogSection[] = [];
    if (latest.length > 0) sections.push({ title: "Свежие релизы AniLibria", items: latest });
    if (popular.length > 0) sections.push({ title: "Популярное на AniLibria", items: popular });
    return sections;
  },

  async getPoster(mediaRef, context): Promise<string | null> {
    const queries = extractQueryCandidates(mediaRef, { preferRussian: true, includeCleaned: true });

    for (const query of queries) {
      try {
        const { res, baseDomain } = await fetchApiWithFallback("app/search/releases", context, {
          query,
          limit: 3,
        });
        if (!res.ok) continue;

        const releases = rankReleases(parseReleasesPayload(await safeJson(res)), mediaRef.title || query);
        for (const rel of releases) {
          const poster = extractReleasePoster(rel, baseDomain);
          if (poster) return poster;
        }
      } catch {
        // Try next query candidate.
      }
    }

    return null;
  },
});
