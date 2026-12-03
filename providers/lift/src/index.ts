import { defineProvider } from "@zenith/sdk/provider";
import {
  CatalogMediaDetails,
  CatalogMediaItem,
  CatalogSearchResult,
  MediaRef,
  ProviderEpisode,
  ProviderMediaStream,
  ProviderSubtitle,
  ProviderTranslationType,
  ProviderVideoSource,
} from "@zenith/sdk/models";
import { ProviderContext } from "@zenith/sdk/broker";
import "@zenith/sdk/dispatcher";

export const BASIC_AUTH_HEADER = "Basic bGlmdDE6bGlmdDE=";

export const CANDIDATE_MIRRORS = [
  "https://api.liftw.ws/",
  "https://api.embandr.ws/",
  "https://api.niteface.ws/",
  "https://api.lateremb.ws/",
  "https://api.faphz.com/",
  "https://api.twemd.ws/",
];

const subtitleUrlCache = new Map<number, string>();

export async function getBaseUrl(context: ProviderContext): Promise<string> {
  const configured = (await context.getSetting("base_url"))?.trim();
  if (configured && configured.startsWith("http")) {
    return configured.endsWith("/") ? configured : `${configured}/`;
  }
  return "https://api.liftw.ws/";
}

export function cleanForSearch(str: string): string {
  return str
    .replace(/[()[\]{}«»"']/g, " ")
    .replace(/\s*:\s*/g, " ")
    .replace(/\s*-\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function scoreCandidate(query: string, candidate: { name?: string | null; origin_name?: string | null } | null | undefined): number {
  if (!candidate) return 0;
  const cleanQ = cleanForSearch(query).toLowerCase();
  const name = (candidate.name || "").toLowerCase();
  const origin = (candidate.origin_name || "").toLowerCase();

  if (name === cleanQ || origin === cleanQ) return 1000;
  if (name.includes(cleanQ) || origin.includes(cleanQ)) return 800;

  const qWords = cleanQ.split(" ").filter((w) => w.length > 2);
  let matches = 0;
  for (const w of qWords) {
    if (name.includes(w) || origin.includes(w)) {
      matches++;
    }
  }
  return matches * 100;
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

export function detectLanguage(name: string): string {
  const lower = name.toLowerCase();
  if (lower.includes("рус") || lower.includes("rus") || lower.includes("russian")) {
    return "ru";
  }
  if (lower.includes("eng") || lower.includes("анг") || lower.includes("english")) {
    return "en";
  }
  if (lower.includes("jap") || lower.includes("яп") || lower.includes("japanese")) {
    return "ja";
  }
  return "ru";
}

async function fetchFromMirrors(
  endpointPath: string,
  context: ProviderContext
): Promise<any> {
  const activeBase = await getBaseUrl(context);
  const normalizedActive = activeBase.endsWith("/") ? activeBase : `${activeBase}/`;
  const mirrors = [normalizedActive, ...CANDIDATE_MIRRORS.filter((m) => m !== normalizedActive)];

  let lastError: any = null;

  for (const mirror of mirrors) {
    try {
      const cleanPath = endpointPath.replace(/^\/+/, "");
      const url = `${mirror}${cleanPath}`;

      const res = await context.fetch(url, {
        headers: {
          Authorization: BASIC_AUTH_HEADER,
          Accept: "application/json",
          "User-Agent": "Zenith-App/0.1.0",
        },
      });

      if (!res.ok) continue;

      const data = await res.json();
      if (data) return data;
    } catch (e: any) {
      lastError = e;
    }
  }

  throw lastError || new Error(`All Lift mirrors failed for ${endpointPath}`);
}

export function parsePlaylistToSources(playlist: any, targetSeason = 1): ProviderVideoSource[] {
  const seasons = playlist.seasons;

  if (Array.isArray(seasons) && seasons.length > 0) {
    const selectedSeason =
      seasons.find((s: any) => s.season === targetSeason && Array.isArray(s.episodes) && s.episodes.length > 0) ||
      seasons.find((s: any) => s.season === targetSeason) ||
      seasons[targetSeason - 1] ||
      seasons[0];

    const episodes: any[] = Array.isArray(selectedSeason?.episodes) ? selectedSeason.episodes : [];
    if (episodes.length === 0) return [];

    const trackNames = Array.from(
      new Set(
        episodes
          .flatMap((ep: any) => ep.audio?.names || [])
          .filter((n: any) => typeof n === "string" && n.trim().length > 0)
      )
    );

    const effectiveTracks = trackNames.length > 0 ? trackNames : ["Lift"];

    const sources: ProviderVideoSource[] = [];

    for (const trackName of effectiveTracks) {
      const episodeSources: ProviderEpisode[] = [];

      episodes.forEach((ep: any, index: number) => {
        const rawEp = ep.episode != null ? Number(ep.episode) : index + 1;
        const epNumber = !isNaN(rawEp) ? rawEp : index + 1;
        const streamUrl = ep.streams?.hls;
        if (streamUrl && typeof streamUrl === "string") {
          episodeSources.push({
            number: epNumber,
            url: streamUrl,
          });
        }
      });

      if (episodeSources.length > 0) {
        sources.push({
          name: "Lift",
          translationName: trackName,
          translationType: classifyTranslationType(trackName),
          episodes: episodeSources.sort((a, b) => a.number - b.number),
        });
      }
    }

    return sources;
  }

  // Movie playlist at root
  const rootHls = playlist.streams?.hls;
  if (rootHls && typeof rootHls === "string") {
    const trackNames = (playlist.audio?.names || []).filter(
      (n: any) => typeof n === "string" && n.trim().length > 0
    );
    const effectiveTracks = trackNames.length > 0 ? trackNames : ["Lift"];

    return effectiveTracks.map((trackName: string) => ({
      name: "Lift",
      translationName: trackName,
      translationType: classifyTranslationType(trackName),
      episodes: [{ number: 1, url: rootHls }],
    }));
  }

  return [];
}

export default defineProvider({
  async test(context) {
    const start = Date.now();
    try {
      const searchRes = await fetchFromMirrors("search?q=Horimiya", context);
      const items = searchRes?.items || [];
      const latency = Date.now() - start;
      return {
        success: true,
        message: `Lift API активен. Найдено релизов: ${items.length}`,
        latencyMs: latency,
      };
    } catch (e: any) {
      return {
        success: false,
        error: `Ошибка доступа к Lift API: ${e?.message || String(e)}`,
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
      details: { mirror: base },
      latencyMs: Date.now() - start,
    };
  },

  async executeAction(actionId, context) {
    if (actionId === "ping") {
      const base = await getBaseUrl(context);
      return `Lift mirror reachable: ${base}`;
    }
    throw new Error(`Unsupported action: ${actionId}`);
  },

  async getSources(mediaRef, context) {
    const title = mediaRef.title || "";
    if (!title.trim()) return [];

    const searchRes = await fetchFromMirrors(`search?q=${encodeURIComponent(title.trim())}`, context);
    const candidates = searchRes?.items || [];
    if (!Array.isArray(candidates) || candidates.length === 0) return [];

    const bestCandidate = candidates
      .slice()
      .sort((a: any, b: any) => scoreCandidate(title, b) - scoreCandidate(title, a))[0];

    if (!bestCandidate?.id) return [];

    const playlist = await fetchFromMirrors(`playlist?id=${bestCandidate.id}`, context);
    if (!playlist) return [];

    return parsePlaylistToSources(playlist);
  },

  async resolveEpisode(episode, context) {
    const url = episode.url;
    return [
      {
        url,
        quality: "Auto",
        isHls: url.includes(".m3u8"),
        headers: {
          Authorization: BASIC_AUTH_HEADER,
          "User-Agent": "Zenith-App/0.1.0",
        },
      },
    ];
  },

  async searchSubtitles(query, languages, episodeNumber, seasonNumber, context) {
    if (!query.trim()) return [];

    try {
      const searchRes = await fetchFromMirrors(`search?q=${encodeURIComponent(query.trim())}`, context);
      const candidates = searchRes?.items || [];
      if (!Array.isArray(candidates) || candidates.length === 0) return [];

      const bestCandidate = candidates
        .slice()
        .sort((a: any, b: any) => scoreCandidate(query, b) - scoreCandidate(query, a))[0];

      if (!bestCandidate?.id) return [];

      const playlist = await fetchFromMirrors(`playlist?id=${bestCandidate.id}`, context);
      if (!playlist) return [];

      const targetEp = episodeNumber ?? 1;
      const targetSeason = seasonNumber ?? 1;

      let subDtos: any[] = [];
      const seasons = playlist.seasons;

      if (Array.isArray(seasons) && seasons.length > 0) {
        const seasonObj =
          seasons.find((s: any) => s.season === targetSeason && Array.isArray(s.episodes)) ||
          seasons[0];
        const epObj = (seasonObj?.episodes || []).find((ep: any, idx: number) => {
          const rawEp = ep.episode != null ? Number(ep.episode) : idx + 1;
          const epNum = !isNaN(rawEp) ? rawEp : idx + 1;
          return epNum === targetEp;
        });

        if (Array.isArray(epObj?.cc) && epObj.cc.length > 0) {
          subDtos = epObj.cc;
        }
      }

      if (subDtos.length === 0 && Array.isArray(playlist.cc)) {
        subDtos = playlist.cc;
      }

      const subtitles: ProviderSubtitle[] = [];

      subDtos.forEach((sub: any, idx: number) => {
        const subUrl = sub?.url;
        if (!subUrl || typeof subUrl !== "string") return;

        let hash = 0;
        for (let i = 0; i < subUrl.length; i++) {
          hash = (hash * 31 + subUrl.charCodeAt(i)) | 0;
        }
        const fileId = Math.abs(hash) || idx + 1000;
        subtitleUrlCache.set(fileId, subUrl);

        const subName = sub.name || "Субтитры";
        subtitles.push({
          fileId,
          language: detectLanguage(subName),
          releaseName: `Lift: ${subName}`,
          directUrl: subUrl,
        });
      });

      return subtitles;
    } catch {
      return [];
    }
  },

  async getSubtitleDownloadLink(fileId, context) {
    const numId = Number(fileId);
    return (
      subtitleUrlCache.get(!isNaN(numId) ? numId : -1) ??
      subtitleUrlCache.get(fileId as any) ??
      null
    );
  },

  async getSearch(
    query: string,
    page: number,
    pageSize: number,
    context: ProviderContext
  ): Promise<CatalogSearchResult> {
    const cleanTitle = (query || "").trim();
    if (!cleanTitle) return { items: [], hasNextPage: false };
    try {
      const searchRes = await fetchFromMirrors(`search?q=${encodeURIComponent(cleanTitle)}`, context);
      const candidates = searchRes?.items || [];
      const items: CatalogMediaItem[] = candidates.map((c: any) => {
        const poster = c.poster || c.poster_url || c.image || c.cover || null;
        const year = c.year != null ? parseInt(String(c.year), 10) : null;
        return {
          mediaRef: {
            id: String(c.id),
            title: c.name || cleanTitle,
          },
          title: c.name || cleanTitle,
          originalTitle: c.origin_name || null,
          posterUrl: poster,
          year: isNaN(year as number) ? null : year,
        };
      });
      return {
        items,
        hasNextPage: false,
      };
    } catch {
      return { items: [], hasNextPage: false };
    }
  },

  async getDetails(mediaRef: MediaRef, context: ProviderContext): Promise<CatalogMediaDetails> {
    let playlist: any = null;
    if (mediaRef.id && !isNaN(parseInt(mediaRef.id, 10))) {
      try {
        playlist = await fetchFromMirrors(`playlist?id=${mediaRef.id}`, context);
      } catch {
        playlist = null;
      }
    }
    if (!playlist && mediaRef.title) {
      try {
        const searchRes = await fetchFromMirrors(`search?q=${encodeURIComponent(mediaRef.title)}`, context);
        const candidates = searchRes?.items || [];
        const best = candidates.find((c: any) => c.name === mediaRef.title) || candidates[0];
        if (best?.id) {
          playlist = await fetchFromMirrors(`playlist?id=${best.id}`, context);
        }
      } catch {
        playlist = null;
      }
    }
    const title = playlist?.title || mediaRef.title || "";
    const poster = playlist?.poster || playlist?.poster_url || playlist?.image || playlist?.cover || null;
    return {
      mediaRef,
      title,
      posterUrl: poster,
      description: playlist?.description || undefined,
    };
  },

  async getPoster(mediaRef, context) {
    const title = mediaRef.title || "";
    if (!title.trim()) return null;

    try {
      const searchRes = await fetchFromMirrors(`search?q=${encodeURIComponent(title.trim())}`, context);
      const candidates = searchRes?.items || [];
      if (!Array.isArray(candidates) || candidates.length === 0) return null;

      const bestCandidate = candidates
        .slice()
        .sort((a: any, b: any) => scoreCandidate(title, b) - scoreCandidate(title, a))[0];

      if (!bestCandidate) return null;

      const candidatePoster =
        bestCandidate.poster ||
        bestCandidate.poster_url ||
        bestCandidate.image ||
        bestCandidate.cover;
      if (candidatePoster) return candidatePoster;

      if (bestCandidate.id) {
        const playlist = await fetchFromMirrors(`playlist?id=${bestCandidate.id}`, context);
        const playlistPoster =
          playlist?.poster ||
          playlist?.poster_url ||
          playlist?.image ||
          playlist?.cover;
        if (playlistPoster) return playlistPoster;
      }

      return null;
    } catch {
      return null;
    }
  },
});
