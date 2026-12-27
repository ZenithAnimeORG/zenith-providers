import { defineProvider } from "@zenith-anime/sdk/provider";
import {
  buildMirrorList,
  classifyTranslationType,
  cleanForSearch,
  extractQueryCandidates,
  fetchWithMirrors,
  normalizeBaseUrl,
  parseIntSafe,
  runProbe,
  runTest,
  titleSimilarity,
  type FetchInit,
  type ProviderContext,
  type ProviderEpisode,
  type ProviderSubtitle,
  type ProviderVideoSource,
} from "@zenith-anime/sdk";

export const BASIC_AUTH_HEADER = "Basic bGlmdDE6bGlmdDE=";
const DEFAULT_BASE_URL = "https://api.liftw.ws";

export const CANDIDATE_MIRRORS = [
  "https://api.liftw.ws",
  "https://api.embandr.ws",
  "https://api.niteface.ws",
  "https://api.lateremb.ws",
  "https://api.faphz.com",
  "https://api.twemd.ws",
];

export async function getBaseUrl(context: ProviderContext): Promise<string> {
  const configured = (await context.getSetting("base_url"))?.trim();
  if (configured && configured.startsWith("http")) {
    return normalizeBaseUrl(configured);
  }
  return DEFAULT_BASE_URL;
}

export function scoreCandidate(
  query: string,
  candidate: { name?: string | null; origin_name?: string | null } | null | undefined
): number {
  if (!candidate) return 0;
  const cleanQ = cleanForSearch(query);
  return Math.max(
    titleSimilarity(cleanQ, candidate.name || ""),
    titleSimilarity(cleanQ, candidate.origin_name || "")
  );
}

export function detectLanguage(name: string): string {
  const lower = name.toLowerCase();
  if (lower.includes("рус") || lower.includes("rus") || lower.includes("russian")) return "ru";
  if (lower.includes("eng") || lower.includes("анг") || lower.includes("english")) return "en";
  if (lower.includes("jap") || lower.includes("яп") || lower.includes("japanese")) return "ja";
  return "ru";
}

async function fetchFromMirrors<T = any>(
  endpointPath: string,
  context: ProviderContext,
  params?: FetchInit["params"]
): Promise<T> {
  const activeBase = await getBaseUrl(context);
  const mirrors = buildMirrorList(activeBase, CANDIDATE_MIRRORS);
  const cleanPath = endpointPath.replace(/^\/+/, "");

  const { result } = await fetchWithMirrors(
    mirrors,
    async (mirror) => {
      const res = await context.fetch(`${mirror}/${cleanPath}`, {
        params,
        headers: {
          Authorization: BASIC_AUTH_HEADER,
          Accept: "application/json",
          "User-Agent": "Zenith-App/0.1.0",
        },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json<T>();
      if (!data) {
        throw new Error(`Empty response from ${mirror}`);
      }
      return data;
    },
    context.logger
  );

  return result;
}

async function findBestCandidate(
  queries: readonly string[],
  context: ProviderContext
): Promise<any | null> {
  for (const query of queries) {
    const searchRes = await fetchFromMirrors<{ items?: any[] }>("search", context, { q: query });
    const candidates = searchRes?.items;
    if (!Array.isArray(candidates) || candidates.length === 0) continue;

    const best = candidates
      .slice()
      .sort((a, b) => scoreCandidate(query, b) - scoreCandidate(query, a))[0];
    if (best) return best;
  }
  return null;
}

function pickStreamUrl(streams: { hls?: unknown; dash_vp9?: unknown } | undefined): string | null {
  if (typeof streams?.hls === "string" && streams.hls.trim().length > 0) {
    return streams.hls;
  }
  if (typeof streams?.dash_vp9 === "string" && streams.dash_vp9.trim().length > 0) {
    return streams.dash_vp9;
  }
  return null;
}

export function parsePlaylistToSources(playlist: any, targetSeason = 1): ProviderVideoSource[] {
  const seasons = playlist.seasons;

  if (Array.isArray(seasons) && seasons.length > 0) {
    const selectedSeason =
      seasons.find(
        (s: any) => s.season === targetSeason && Array.isArray(s.episodes) && s.episodes.length > 0
      ) ||
      seasons.find((s: any) => s.season === targetSeason) ||
      seasons[targetSeason - 1] ||
      seasons[0];

    const episodes: any[] = Array.isArray(selectedSeason?.episodes) ? selectedSeason.episodes : [];
    if (episodes.length === 0) return [];

    const trackNames = Array.from(
      new Set<string>(
        episodes
          .flatMap((ep: any) => ep.audio?.names || [])
          .filter((n: unknown): n is string => typeof n === "string" && n.trim().length > 0)
      )
    );
    const effectiveTracks = trackNames.length > 0 ? trackNames : ["Lift"];

    const sources: ProviderVideoSource[] = [];
    for (const trackName of effectiveTracks) {
      const episodeSources: ProviderEpisode[] = [];
      episodes.forEach((ep: any, index: number) => {
        const epNumber = parseIntSafe(ep.episode) ?? index + 1;
        const streamUrl = pickStreamUrl(ep.streams);
        if (streamUrl) {
          episodeSources.push({ number: epNumber, url: streamUrl });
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

  const rootStream = pickStreamUrl(playlist.streams);
  if (rootStream) {
    const trackNames = (playlist.audio?.names || []).filter(
      (n: unknown): n is string => typeof n === "string" && n.trim().length > 0
    );
    const effectiveTracks: string[] = trackNames.length > 0 ? trackNames : ["Lift"];

    return effectiveTracks.map((trackName) => ({
      name: "Lift",
      translationName: trackName,
      translationType: classifyTranslationType(trackName),
      episodes: [{ number: 1, url: rootStream }],
    }));
  }

  return [];
}

export default defineProvider({
  async test(context) {
    return runTest(async () => {
      const searchRes = await fetchFromMirrors<{ items?: any[] }>("search", context, {
        q: "Horimiya",
      });
      const count = Array.isArray(searchRes?.items) ? searchRes.items.length : 0;
      return `Lift API активен. Найдено релизов: ${count}`;
    });
  },

  async probeStatus(context) {
    return runProbe(async () => ({
      ok: true,
      details: { mirror: await getBaseUrl(context) },
    }));
  },

  async executeAction(actionId, context) {
    if (actionId === "ping") {
      const base = await getBaseUrl(context);
      return `Lift mirror reachable: ${base}`;
    }
    throw new Error(`Unsupported action: ${actionId}`);
  },

  async getSources(mediaRef, context) {
    const queries = extractQueryCandidates(mediaRef, { includeCleaned: true });
    if (queries.length === 0) return [];

    const bestCandidate = await findBestCandidate(queries, context);
    if (!bestCandidate?.id) return [];

    const playlist = await fetchFromMirrors("playlist", context, { id: bestCandidate.id });
    if (!playlist) return [];

    return parsePlaylistToSources(playlist);
  },

  async resolveEpisode(episode) {
    return [
      {
        url: episode.url,
        quality: "Auto",
        isHls: episode.url.includes(".m3u8"),
        headers: {
          Authorization: BASIC_AUTH_HEADER,
          "User-Agent": "Zenith-App/0.1.0",
        },
      },
    ];
  },

  async searchSubtitles(query, languages, episodeNumber, seasonNumber, context) {
    const trimmed = query.trim();
    if (!trimmed) return [];

    try {
      const bestCandidate = await findBestCandidate([trimmed], context);
      if (!bestCandidate?.id) return [];

      const playlist = await fetchFromMirrors("playlist", context, { id: bestCandidate.id });
      if (!playlist) return [];

      const targetEp = episodeNumber ?? 1;
      const targetSeason = seasonNumber ?? 1;

      let subDtos: any[] = [];
      if (Array.isArray(playlist.seasons) && playlist.seasons.length > 0) {
        const seasonObj =
          playlist.seasons.find((s: any) => s.season === targetSeason && Array.isArray(s.episodes)) ||
          playlist.seasons[0];
        const epObj = (seasonObj?.episodes || []).find((ep: any, idx: number) => {
          const epNum = parseIntSafe(ep.episode) ?? idx + 1;
          return epNum === targetEp;
        });

        if (Array.isArray(epObj?.cc) && epObj.cc.length > 0) {
          subDtos = epObj.cc;
        }
      }

      if (subDtos.length === 0 && Array.isArray(playlist.cc)) {
        subDtos = playlist.cc;
      }

      const allowedLangs = new Set(
        (languages || "")
          .split(",")
          .map((l) => l.trim().toLowerCase())
          .filter(Boolean)
      );

      const subtitles: ProviderSubtitle[] = [];
      for (const sub of subDtos) {
        const subUrl = sub?.url;
        if (!subUrl || typeof subUrl !== "string") continue;

        const subName = sub.name || "Субтитры";
        const language = detectLanguage(subName);
        if (allowedLangs.size > 0 && !allowedLangs.has(language)) continue;

        subtitles.push({
          fileId: subUrl,
          language,
          releaseName: `Lift: ${subName}`,
          directUrl: subUrl,
        });
      }

      return subtitles;
    } catch {
      return [];
    }
  },

  async getSubtitleDownloadLink(fileId) {
    return fileId || null;
  },

  async getPoster(mediaRef, context) {
    const queries = extractQueryCandidates(mediaRef, { includeCleaned: true });
    if (queries.length === 0) return null;

    try {
      const bestCandidate = await findBestCandidate(queries, context);
      if (!bestCandidate) return null;

      const candidatePoster =
        bestCandidate.poster ||
        bestCandidate.poster_url ||
        bestCandidate.image ||
        bestCandidate.cover;
      if (candidatePoster) return candidatePoster;

      if (bestCandidate.id) {
        const playlist = await fetchFromMirrors("playlist", context, { id: bestCandidate.id });
        return (
          playlist?.poster ||
          playlist?.poster_url ||
          playlist?.image ||
          playlist?.cover ||
          null
        );
      }

      return null;
    } catch {
      return null;
    }
  },
});
