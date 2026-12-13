import { defineProvider } from "@zenith-anime/sdk/provider";
import type { MediaRef, ProviderContext, SkipInterval } from "@zenith-anime/sdk";
import "@zenith-anime/sdk/dispatcher";

declare const __ZENITH_THEINTRODB_API_KEY__: string | undefined;

const BUILTIN_THEINTRODB_API_KEY =
  typeof __ZENITH_THEINTRODB_API_KEY__ !== "undefined" ? __ZENITH_THEINTRODB_API_KEY__ : "";

export type TheIntroDbMode = "API_BUILTIN" | "API_CUSTOM";

export async function getProviderMode(context: ProviderContext): Promise<TheIntroDbMode> {
  const mode = (await context.getSetting("providerMode"))?.trim();
  return mode === "API_CUSTOM" ? "API_CUSTOM" : "API_BUILTIN";
}

export async function getApiKey(context: ProviderContext): Promise<string | null> {
  const mode = await getProviderMode(context);
  const customKey = (await context.getSetting("api_key"))?.trim();
  if (mode === "API_CUSTOM") {
    return customKey && customKey.length > 0 ? customKey : null;
  }
  if (customKey && customKey.length > 0) return customKey;
  return BUILTIN_THEINTRODB_API_KEY.length > 0 ? BUILTIN_THEINTRODB_API_KEY : null;
}

export function extractMalId(mediaRef: MediaRef): number | null {
  const candidate =
    mediaRef.externalIds?.mal ??
    mediaRef.externalIds?.myanimelist ??
    mediaRef.externalIds?.shikimori;
  if (candidate) {
    const parsed = parseInt(String(candidate), 10);
    if (!isNaN(parsed) && parsed > 0) return parsed;
  }
  const idStr = String(mediaRef.id || "");
  const match = idStr.match(/\d+/);
  if (match) {
    const parsed = parseInt(match[0], 10);
    if (!isNaN(parsed) && parsed > 0) return parsed;
  }
  return null;
}

export interface MediaIdentifiers {
  tmdbId?: number | null;
  imdbId?: string | null;
}

export async function resolveIdentifiers(
  mediaRef: MediaRef,
  context: ProviderContext
): Promise<MediaIdentifiers> {
  const tmdbCandidate = mediaRef.externalIds?.tmdb || mediaRef.externalIds?.themoviedb;
  if (tmdbCandidate) {
    const parsed = parseInt(String(tmdbCandidate), 10);
    if (!isNaN(parsed) && parsed > 0) {
      return { tmdbId: parsed };
    }
  }

  const imdbCandidate = mediaRef.externalIds?.imdb;
  if (imdbCandidate && String(imdbCandidate).trim().length > 0) {
    return { imdbId: String(imdbCandidate).trim() };
  }

  const malId = extractMalId(mediaRef);
  if (malId) {
    try {
      const res = await context.fetch(`https://api.ani.zip/mappings?mal_id=${malId}`, {
        headers: {
          "User-Agent": "Zenith-App/0.1.0",
          Accept: "application/json",
        },
      });

      if (res.ok) {
        const json = await res.json();
        const tmdbRaw = json?.mappings?.themoviedb_id;
        if (tmdbRaw) {
          const parsed = parseInt(String(tmdbRaw), 10);
          if (!isNaN(parsed) && parsed > 0) {
            return { tmdbId: parsed };
          }
        }
        const imdbRaw = json?.mappings?.imdb_id;
        if (imdbRaw && String(imdbRaw).trim().length > 0) {
          return { imdbId: String(imdbRaw).trim() };
        }
      }
    } catch {
      // Fall through gracefully
    }
  }

  return {};
}

export default defineProvider({
  async test(context) {
    const start = Date.now();
    try {
      const apiKey = await getApiKey(context);
      const headers: Record<string, string> = {
        "User-Agent": "Zenith-App/0.1.0",
        Accept: "application/json",
      };
      if (apiKey) {
        headers["Authorization"] = `Bearer ${apiKey}`;
      }

      const res = await context.fetch("https://api.theintrodb.org/v4/media?tmdb_id=1&season=1&episode=1", {
        headers,
      });

      const latencyMs = Date.now() - start;
      if (res.ok) {
        return {
          success: true,
          message: "TheIntroDB сервис готов к работе",
          latencyMs,
        };
      } else if (res.status === 401) {
        return {
          success: true,
          message: "TheIntroDB API активен (требуется авторизация)",
          latencyMs,
        };
      } else {
        return {
          success: false,
          error: `TheIntroDB HTTP error ${res.status}: ${res.statusText || "Request failed"}`,
          latencyMs,
        };
      }
    } catch (e: any) {
      return {
        success: false,
        error: `Ошибка подключения к TheIntroDB: ${e?.message || String(e)}`,
        latencyMs: Date.now() - start,
      };
    }
  },

  async probeStatus(context) {
    const start = Date.now();
    return {
      status: "OK",
      isOperational: true,
      details: { service: "TheIntroDB REST v4" },
      latencyMs: Date.now() - start,
    };
  },

  async getSkipTimes(mediaRef, episodeNumber, episodeLength, translationName, context) {
    const ids = await resolveIdentifiers(mediaRef, context);
    if (!ids.tmdbId && !ids.imdbId) {
      return [];
    }

    const queryParts: string[] = [];
    if (ids.tmdbId) {
      queryParts.push(`tmdb_id=${encodeURIComponent(String(ids.tmdbId))}`);
    } else if (ids.imdbId) {
      queryParts.push(`imdb_id=${encodeURIComponent(ids.imdbId)}`);
    }
    const seasonCandidate =
      mediaRef.externalIds?.season || mediaRef.externalIds?.seasonNumber;
    const seasonNumber = seasonCandidate ? parseInt(String(seasonCandidate), 10) : 1;
    const validSeason = !isNaN(seasonNumber) && seasonNumber > 0 ? seasonNumber : 1;

    queryParts.push(`season=${encodeURIComponent(String(validSeason))}`);
    queryParts.push(`episode=${encodeURIComponent(String(episodeNumber))}`);

    const url = `https://api.theintrodb.org/v4/media?${queryParts.join("&")}`;
    const apiKey = await getApiKey(context);

    const headers: Record<string, string> = {
      "User-Agent": "Zenith-App/0.1.0",
      Accept: "application/json",
    };
    if (apiKey) {
      headers["Authorization"] = `Bearer ${apiKey}`;
    }

    try {
      const response = await context.fetch(url, { headers });

      if (response.status === 404) {
        return [];
      }

      if (!response.ok) {
        return [];
      }

      const json = await response.json();
      if (!json || typeof json !== "object") {
        return [];
      }

      const intervals: SkipInterval[] = [];

      const processSegments = (segments: any[], skipType: string) => {
        if (!Array.isArray(segments)) return;
        for (const seg of segments) {
          const startMs = seg?.start_ms;
          const endMs = seg?.end_ms;
          if (typeof startMs === "number") {
            const startSec = startMs / 1000.0;
            const endSec = typeof endMs === "number" && endMs > startMs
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

  async getSkipTimings(mediaRef, episodeNumber, context) {
    return this.getSkipTimes!(mediaRef, episodeNumber, null, null, context);
  },
});
