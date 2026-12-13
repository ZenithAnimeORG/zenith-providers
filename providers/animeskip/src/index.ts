import { defineProvider } from "@zenith-anime/sdk/provider";
import type { MediaRef, ProviderContext, SkipInterval } from "@zenith-anime/sdk";
import "@zenith-anime/sdk/dispatcher";

declare const __ZENITH_ANIME_SKIP_CLIENT_ID__: string | undefined;

export const DEFAULT_ANIME_SKIP_CLIENT_ID =
  typeof __ZENITH_ANIME_SKIP_CLIENT_ID__ !== "undefined" ? __ZENITH_ANIME_SKIP_CLIENT_ID__ : "";

export async function getClientId(context: ProviderContext): Promise<string> {
  const mode = (await context.getSetting("providerMode"))?.trim();
  const configured = (await context.getSetting("client_id"))?.trim();
  if (mode === "API_CUSTOM") {
    return configured && configured.length > 0 ? configured : "";
  }
  return configured && configured.length > 0 ? configured : DEFAULT_ANIME_SKIP_CLIENT_ID;
}

export function mapAnimeSkipType(name: string): string | null {
  switch (name.trim().toLowerCase()) {
    case "new intro":
    case "opening":
    case "op":
      return "op";
    case "new credits":
    case "ending":
    case "ed":
      return "ed";
    case "recap":
      return "recap";
    case "mixed opening":
    case "mixed-op":
      return "mixed-op";
    case "mixed ending":
    case "mixed-ed":
      return "mixed-ed";
    default:
      return null;
  }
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

export async function resolveAniListId(
  mediaRef: MediaRef,
  context: ProviderContext
): Promise<number | null> {
  if (mediaRef.externalIds?.anilist) {
    const parsed = parseInt(String(mediaRef.externalIds.anilist), 10);
    if (!isNaN(parsed) && parsed > 0) return parsed;
  }

  const malId = extractMalId(mediaRef);
  if (!malId) return null;

  try {
    const res = await context.fetch(`https://api.ani.zip/mappings?mal_id=${malId}`, {
      headers: {
        "User-Agent": "Zenith-App/0.1.0",
        Accept: "application/json",
      },
    });

    if (!res.ok) return null;

    const data = await res.json();
    const aniListId = data?.mappings?.anilist_id;
    if (typeof aniListId === "number" && aniListId > 0) {
      return aniListId;
    }
    if (typeof aniListId === "string") {
      const parsed = parseInt(aniListId, 10);
      if (!isNaN(parsed) && parsed > 0) return parsed;
    }
  } catch {
    // Graceful fallback
  }

  return null;
}

export default defineProvider({
  async test(context) {
    const start = Date.now();
    try {
      const token = await getClientId(context);
      const aniListId = 153518;
      const query = `
      {
        findShowsByExternalId(service: ANILIST, serviceId: "${aniListId}") {
          id
        }
      }
      `.trim();

      const res = await context.fetch("https://api.anime-skip.com/graphql", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Client-ID": token,
          "User-Agent": "Zenith-App/0.1.0",
        },
        body: JSON.stringify({ query }),
      });

      const latencyMs = Date.now() - start;
      if (res.ok) {
        return {
          success: true,
          message: `AnimeSkip сопоставлен (AniList ID: ${aniListId})`,
          latencyMs,
        };
      } else {
        return {
          success: false,
          error: `AnimeSkip HTTP ${res.status}: ${res.statusText}`,
          latencyMs,
        };
      }
    } catch (e: any) {
      return {
        success: false,
        error: `Ошибка доступа к AnimeSkip API: ${e?.message || String(e)}`,
        latencyMs: Date.now() - start,
      };
    }
  },

  async probeStatus(context) {
    const start = Date.now();
    return {
      status: "OK",
      isOperational: true,
      details: { service: "AnimeSkip GraphQL" },
      latencyMs: Date.now() - start,
    };
  },

  async getSkipTimes(mediaRef, episodeNumber, episodeLength, translationName, context) {
    const aniListId = await resolveAniListId(mediaRef, context);
    if (!aniListId) {
      return [];
    }

    const token = await getClientId(context);

    const query = `
    {
      findShowsByExternalId(service: ANILIST, serviceId: "${aniListId}") {
        id
        episodes {
          number
          timestamps {
            at
            type {
              name
            }
          }
        }
      }
    }
    `.trim();

    try {
      const response = await context.fetch("https://api.anime-skip.com/graphql", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Client-ID": token,
          "User-Agent": "Zenith-App/0.1.0",
        },
        body: JSON.stringify({ query }),
      });

      if (!response.ok) {
        return [];
      }

      const json = await response.json();
      const shows = json?.data?.findShowsByExternalId;
      if (!Array.isArray(shows)) {
        return [];
      }

      const targetEpisodeStr = String(episodeNumber).trim();
      let matchedEpisode: any = null;

      for (const show of shows) {
        if (!Array.isArray(show?.episodes)) continue;
        const found = show.episodes.find(
          (ep: any) => String(ep?.number).trim() === targetEpisodeStr
        );
        if (found) {
          matchedEpisode = found;
          break;
        }
      }

      if (!matchedEpisode || !Array.isArray(matchedEpisode.timestamps)) {
        return [];
      }

      const timestamps = matchedEpisode.timestamps
        .filter((t: any) => typeof t?.at === "number" && isFinite(t.at) && t?.type?.name)
        .sort((a: any, b: any) => a.at - b.at);

      const intervals: SkipInterval[] = [];

      for (let i = 0; i < timestamps.length; i++) {
        const current = timestamps[i];
        const next = timestamps[i + 1];
        const skipType = mapAnimeSkipType(current.type.name);

        if (skipType) {
          const fallbackEnd =
            episodeLength != null && isFinite(episodeLength) && episodeLength > current.at
              ? episodeLength
              : 9999.0;
          const endTime = next ? next.at : fallbackEnd;

          if (endTime > current.at) {
            intervals.push({
              startTime: current.at,
              endTime,
              skipType,
              episodeLength: episodeLength ?? null,
            });
          }
        }
      }

      return intervals;
    } catch {
      return [];
    }
  },

  async getSkipTimings(mediaRef, episodeNumber, context) {
    return this.getSkipTimes!(mediaRef, episodeNumber, null, null, context);
  },
});
