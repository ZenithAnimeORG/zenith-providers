import { defineProvider } from "@zenith-anime/sdk/provider";
import {
  getExternalId,
  getNumericExternalId,
  parseIntSafe,
  resolveApiKey,
  runProbe,
  runTest,
  type MediaRef,
  type ProviderContext,
  type SkipInterval,
} from "@zenith-anime/sdk";

declare const __ZENITH_THEINTRODB_API_KEY__: string | undefined;

const BUILTIN_THEINTRODB_API_KEY =
  typeof __ZENITH_THEINTRODB_API_KEY__ !== "undefined" ? __ZENITH_THEINTRODB_API_KEY__ : "";

const BASE_HEADERS = {
  "User-Agent": "Zenith-App/0.1.0",
  Accept: "application/json",
};

export interface MediaIdentifiers {
  tmdbId?: number | null;
  imdbId?: string | null;
}

export async function getApiKey(context: ProviderContext): Promise<string | null> {
  const { key } = await resolveApiKey(context, {
    settingKey: "api_key",
    builtinKey: BUILTIN_THEINTRODB_API_KEY,
    modeKey: "providerMode",
    customModeValue: "API_CUSTOM",
  });
  return key || null;
}

export function extractMalId(mediaRef: MediaRef): number | null {
  return getNumericExternalId(mediaRef, ["mal", "myanimelist", "shikimori"], { allowBareId: true });
}

export async function resolveIdentifiers(
  mediaRef: MediaRef,
  context: ProviderContext,
): Promise<MediaIdentifiers> {
  const tmdbId = getNumericExternalId(mediaRef, ["tmdb", "themoviedb"]);
  if (tmdbId) return { tmdbId };

  const imdbId = getExternalId(mediaRef, "imdb");
  if (imdbId) return { imdbId };

  const malId = extractMalId(mediaRef);
  if (malId) {
    try {
      const res = await context.fetch("https://api.ani.zip/mappings", {
        params: { mal_id: malId },
        headers: BASE_HEADERS,
      });
      if (res.ok) {
        const json = await res.json();
        const mappedTmdb = parseIntSafe(json?.mappings?.themoviedb_id);
        if (mappedTmdb && mappedTmdb > 0) return { tmdbId: mappedTmdb };
        const mappedImdb = typeof json?.mappings?.imdb_id === "string" ? json.mappings.imdb_id.trim() : "";
        if (mappedImdb) return { imdbId: mappedImdb };
      }
    } catch {
      // AniZip lookup is best-effort
    }
  }

  return {};
}

async function buildHeaders(context: ProviderContext): Promise<Record<string, string>> {
  const apiKey = await getApiKey(context);
  return apiKey ? { ...BASE_HEADERS, Authorization: `Bearer ${apiKey}` } : { ...BASE_HEADERS };
}

export default defineProvider({
  async test(context) {
    return runTest(async () => {
      const res = await context.fetch("https://api.theintrodb.org/v4/media", {
        params: { tmdb_id: 1, season: 1, episode: 1 },
        headers: await buildHeaders(context),
      });
      if (res.ok) {
        return { ok: true, message: "TheIntroDB сервис готов к работе" };
      }
      if (res.status === 401) {
        return { ok: true, message: "TheIntroDB API активен (требуется авторизация)" };
      }
      return {
        ok: false,
        message: `TheIntroDB HTTP error ${res.status}: ${res.statusText || "Request failed"}`,
      };
    });
  },

  async probeStatus() {
    return runProbe(async () => ({
      ok: true,
      status: "OK",
      details: { service: "TheIntroDB REST v4" },
    }));
  },

  async getSkipTimes(mediaRef, episodeNumber, episodeLength, _translationName, context) {
    const ids = await resolveIdentifiers(mediaRef, context);
    if (!ids.tmdbId && !ids.imdbId) return [];

    const seasonCandidate = parseIntSafe(
      mediaRef.externalIds?.season ?? mediaRef.externalIds?.seasonNumber,
    );
    const season = seasonCandidate && seasonCandidate > 0 ? seasonCandidate : 1;

    try {
      const response = await context.fetch("https://api.theintrodb.org/v4/media", {
        params: {
          tmdb_id: ids.tmdbId ?? undefined,
          imdb_id: ids.tmdbId ? undefined : ids.imdbId ?? undefined,
          season,
          episode: episodeNumber,
        },
        headers: await buildHeaders(context),
      });

      if (!response.ok) return [];

      const json = await response.json();
      if (!json || typeof json !== "object") return [];

      const intervals: SkipInterval[] = [];

      const processSegments = (segments: unknown, skipType: string) => {
        if (!Array.isArray(segments)) return;
        for (const seg of segments) {
          const startMs = seg?.start_ms;
          const endMs = seg?.end_ms;
          if (typeof startMs === "number") {
            const startSec = startMs / 1000.0;
            const endSec =
              typeof endMs === "number" && endMs > startMs
                ? endMs / 1000.0
                : episodeLength != null && episodeLength > startSec
                  ? episodeLength
                  : startSec + 90.0;
            intervals.push({
              startTime: startSec,
              endTime: endSec,
              skipType,
              episodeLength: episodeLength ?? null,
            });
          }
        }
      };

      processSegments(json.intro || json.intros, "op");
      processSegments(json.credits || json.outros || json.outro, "ed");
      processSegments(json.recap || json.recaps, "recap");
      processSegments(json.preview || json.previews, "preview");

      return intervals;
    } catch {
      return [];
    }
  },
});
