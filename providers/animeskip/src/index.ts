import { defineProvider } from "@zenith-anime/sdk/provider";
import {
  getNumericExternalId,
  parseIntSafe,
  resolveApiKey,
  runProbe,
  runTest,
  type MediaRef,
  type ProviderContext,
  type SkipInterval,
} from "@zenith-anime/sdk";

declare const __ZENITH_ANIME_SKIP_CLIENT_ID__: string | undefined;

const GRAPHQL_ENDPOINT = "https://api.anime-skip.com/graphql";
const ANIZIP_MAPPINGS_URL = "https://api.ani.zip/mappings";
const USER_AGENT = "Zenith-App/0.1.0";
const MAPPING_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const PING_QUERY = `query ($serviceId: String!) {
  findShowsByExternalId(service: ANILIST, serviceId: $serviceId) {
    id
  }
}`;

const SKIP_TIMES_QUERY = `query ($serviceId: String!) {
  findShowsByExternalId(service: ANILIST, serviceId: $serviceId) {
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
}`;

export const DEFAULT_ANIME_SKIP_CLIENT_ID =
  typeof __ZENITH_ANIME_SKIP_CLIENT_ID__ !== "undefined" ? __ZENITH_ANIME_SKIP_CLIENT_ID__ : "";

export async function getClientId(context: ProviderContext): Promise<string> {
  const { key } = await resolveApiKey(context, {
    settingKey: "client_id",
    builtinKey: DEFAULT_ANIME_SKIP_CLIENT_ID,
    modeKey: "providerMode",
    customModeValue: "API_CUSTOM",
  });
  return key;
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
  return getNumericExternalId(mediaRef, ["mal", "myanimelist", "shikimori"], { allowBareId: true });
}

export async function resolveAniListId(
  mediaRef: MediaRef,
  context: ProviderContext,
): Promise<number | null> {
  const directId = getNumericExternalId(mediaRef, "anilist");
  if (directId) return directId;

  const malId = extractMalId(mediaRef);
  if (!malId) return null;

  const cacheKey = `anizip:mal:${malId}`;
  const cached = await context.cache.get(cacheKey);
  const cachedId = parseIntSafe(cached);
  if (cachedId && cachedId > 0) return cachedId;

  try {
    const data = await context.fetchJson<{ mappings?: { anilist_id?: number | string } }>(ANIZIP_MAPPINGS_URL, {
      params: { mal_id: malId },
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
      },
    });
    const aniListId = parseIntSafe(data?.mappings?.anilist_id);
    if (aniListId && aniListId > 0) {
      await context.cache.set(cacheKey, String(aniListId), MAPPING_CACHE_TTL_MS);
      return aniListId;
    }
  } catch {
    // Graceful fallback when AniZip is unavailable.
  }

  return null;
}

async function queryAnimeSkip<T>(
  query: string,
  serviceId: number,
  context: ProviderContext,
): Promise<T> {
  const token = await getClientId(context);
  return context.fetchGraphQL<T>(
    GRAPHQL_ENDPOINT,
    query,
    { serviceId: String(serviceId) },
    {
      headers: {
        "X-Client-ID": token,
        "User-Agent": USER_AGENT,
      },
    },
  );
}

export default defineProvider({
  async test(context) {
    return runTest(async () => {
      const aniListId = 153518;
      await queryAnimeSkip(PING_QUERY, aniListId, context);
      return { ok: true, message: `AnimeSkip сопоставлен (AniList ID: ${aniListId})` };
    });
  },

  async probeStatus(context) {
    return runProbe(async () => {
      await queryAnimeSkip(PING_QUERY, 153518, context);
      return {
        ok: true,
        status: "OK",
        details: { service: "AnimeSkip GraphQL" },
      };
    });
  },

  async getSkipTimes(mediaRef, episodeNumber, episodeLength, _translationName, context) {
    const aniListId = await resolveAniListId(mediaRef, context);
    if (!aniListId) return [];

    try {
      const data = await queryAnimeSkip<{ findShowsByExternalId?: any[] }>(SKIP_TIMES_QUERY, aniListId, context);
      const shows = data?.findShowsByExternalId;
      if (!Array.isArray(shows)) return [];

      const targetEpisodeStr = String(episodeNumber).trim();
      let matchedEpisode: any = null;

      for (const show of shows) {
        if (!Array.isArray(show?.episodes)) continue;
        const found = show.episodes.find((ep: any) => String(ep?.number).trim() === targetEpisodeStr);
        if (found) {
          matchedEpisode = found;
          break;
        }
      }

      if (!matchedEpisode || !Array.isArray(matchedEpisode.timestamps)) {
        return [];
      }

      const timestamps = matchedEpisode.timestamps
        .filter((t: any) => typeof t?.at === "number" && Number.isFinite(t.at) && t?.type?.name)
        .sort((a: any, b: any) => a.at - b.at);

      const intervals: SkipInterval[] = [];

      for (let i = 0; i < timestamps.length; i++) {
        const current = timestamps[i];
        const next = timestamps[i + 1];
        const skipType = mapAnimeSkipType(current.type.name);

        if (skipType) {
          const fallbackEnd =
            episodeLength != null && Number.isFinite(episodeLength) && episodeLength > current.at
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
});
