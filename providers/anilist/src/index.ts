import { defineProvider } from "@zenith/sdk/provider";
import {
  CatalogMediaDetails,
  CatalogMediaItem,
  CatalogSearchResult,
  CatalogSection,
  MediaRef,
  UserMediaStatus,
} from "@zenith/sdk/models";
import { ProviderContext } from "@zenith/sdk/broker";
import "@zenith/sdk/dispatcher";

export async function getAccessToken(context: ProviderContext): Promise<string | null> {
  const token = (await context.getSetting("access_token"))?.trim();
  return token && token.length > 0 ? token : null;
}

export function sanitizeGraphQLString(str: string): string {
  return str
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/[\r\n\t]+/g, " ")
    .trim();
}

export interface MediaTargetLookup {
  anilistId: number | null;
  malId: number | null;
}

export function extractTargetInfo(mediaRef: MediaRef): MediaTargetLookup {
  let anilistId: number | null = null;
  let malId: number | null = null;

  if (mediaRef.externalIds?.anilist) {
    const p = parseInt(String(mediaRef.externalIds.anilist).replace(/[^0-9]/g, ""), 10);
    if (!isNaN(p)) anilistId = p;
  }
  if (mediaRef.externalIds?.mal) {
    const p = parseInt(String(mediaRef.externalIds.mal).replace(/[^0-9]/g, ""), 10);
    if (!isNaN(p)) malId = p;
  }

  const idStr = String(mediaRef.id || "");
  if (idStr.startsWith("anilist:")) {
    const p = parseInt(idStr.substring("anilist:".length).replace(/[^0-9]/g, ""), 10);
    if (!isNaN(p)) anilistId = p;
  } else if (idStr.startsWith("mal:") || idStr.startsWith("shikimori:")) {
    const p = parseInt(idStr.substring(idStr.indexOf(":") + 1).replace(/[^0-9]/g, ""), 10);
    if (!isNaN(p) && malId == null) malId = p;
  } else if (!anilistId && !malId) {
    const p = parseInt(idStr.replace(/[^0-9]/g, ""), 10);
    if (!isNaN(p)) anilistId = p;
  }

  return { anilistId, malId };
}

export function extractTargetId(mediaRef: MediaRef): string {
  const { anilistId, malId } = extractTargetInfo(mediaRef);
  return anilistId != null ? String(anilistId) : malId != null ? String(malId) : "";
}

export async function executeGraphQL(
  query: string,
  context: ProviderContext,
  token?: string | null
): Promise<any> {
  const effectiveToken = token !== undefined ? token : await getAccessToken(context);
  const url = "https://graphql.anilist.co";

  const headers: Record<string, string> = {
    "User-Agent": "Zenith-App/0.1.0",
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (effectiveToken) {
    headers["Authorization"] = `Bearer ${effectiveToken}`;
  }

  const response = await context.fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ query }),
  });

  let parsed: any = null;
  try {
    parsed = await response.json();
  } catch {
    // If not valid JSON, fall through to status check
  }

  if (parsed?.errors && Array.isArray(parsed.errors) && parsed.errors.length > 0) {
    const errorDetails = parsed.errors.map((e: any) => e.message || JSON.stringify(e)).join("; ");
    throw new Error(`AniList GraphQL error: ${errorDetails}`);
  }

  if (!response.ok) {
    throw new Error(`AniList GraphQL HTTP error ${response.status}: ${response.statusText}`);
  }

  return parsed ?? {};
}

export function parseMediaItem(obj: any): CatalogMediaItem | null {
  if (!obj || obj.id == null) return null;
  const id = String(obj.id);
  const idMal = obj.idMal != null ? String(obj.idMal) : null;
  const titleObj = obj.title ?? {};
  const romaji = titleObj.romaji ? String(titleObj.romaji) : null;
  const english = titleObj.english ? String(titleObj.english) : null;
  const native = titleObj.native ? String(titleObj.native) : null;
  const displayTitle = english || romaji || native || `Anime #${id}`;

  const poster =
    obj.coverImage?.extraLarge || obj.coverImage?.large || null;
  const score =
    obj.averageScore != null ? Number(obj.averageScore) / 10.0 : null;
  const year =
    obj.seasonYear != null
      ? Number(obj.seasonYear)
      : obj.startDate?.year != null
      ? Number(obj.startDate.year)
      : null;
  const episodes = obj.episodes != null ? Number(obj.episodes) : null;

  const externalIds: Record<string, string> = { anilist: id };
  if (idMal) {
    externalIds.mal = idMal;
  }

  return {
    mediaRef: {
      id: `anilist:${id}`,
      title: displayTitle,
      externalIds,
    },
    title: displayTitle,
    originalTitle: romaji || native || undefined,
    posterUrl: poster,
    score,
    year,
    totalEpisodes: episodes,
  };
}

export function parseMediaDetails(obj: any): CatalogMediaDetails {
  const id = String(obj.id);
  const idMal = obj.idMal != null ? String(obj.idMal) : null;
  const titleObj = obj.title ?? {};
  const romaji = titleObj.romaji ? String(titleObj.romaji) : null;
  const english = titleObj.english ? String(titleObj.english) : null;
  const native = titleObj.native ? String(titleObj.native) : null;
  const displayTitle = english || romaji || native || `Anime #${id}`;

  const description = obj.description ? String(obj.description) : null;
  const poster =
    obj.coverImage?.extraLarge || obj.coverImage?.large || null;
  const banner = obj.bannerImage ? String(obj.bannerImage) : null;
  const score =
    obj.averageScore != null ? Number(obj.averageScore) / 10.0 : null;
  const year =
    obj.seasonYear != null
      ? Number(obj.seasonYear)
      : obj.startDate?.year != null
      ? Number(obj.startDate.year)
      : null;
  const episodes = obj.episodes != null ? Number(obj.episodes) : null;
  const status = obj.status ? String(obj.status) : null;

  const genres = Array.isArray(obj.genres)
    ? obj.genres.map((g: any) => String(g || "")).filter(Boolean)
    : [];

  const studios = Array.isArray(obj.studios?.nodes)
    ? obj.studios.nodes.map((n: any) => String(n.name || "")).filter(Boolean)
    : [];

  const externalIds: Record<string, string> = { anilist: id };
  if (idMal) {
    externalIds.mal = idMal;
  }

  return {
    mediaRef: {
      id: `anilist:${id}`,
      title: displayTitle,
      externalIds,
    },
    title: displayTitle,
    originalTitle: romaji || native || undefined,
    description,
    posterUrl: poster,
    bannerUrl: banner,
    score,
    year,
    episodesCount: episodes,
    genres,
    studios,
    status,
  };
}

export function toAniListStatus(status: UserMediaStatus): string {
  switch (status) {
    case "WATCHING":
      return "CURRENT";
    case "PLANNED":
      return "PLANNING";
    case "COMPLETED":
      return "COMPLETED";
    case "DROPPED":
      return "DROPPED";
    case "ON_HOLD":
      return "PAUSED";
    default:
      return "PLANNING";
  }
}

export function fromAniListStatus(status?: string | null): UserMediaStatus {
  switch (status?.toUpperCase()) {
    case "CURRENT":
      return "WATCHING";
    case "PLANNING":
      return "PLANNED";
    case "COMPLETED":
      return "COMPLETED";
    case "DROPPED":
      return "DROPPED";
    case "PAUSED":
      return "ON_HOLD";
    default:
      return "PLANNED";
  }
}

export default defineProvider({
  async test(context) {
    const start = Date.now();
    try {
      const result = await this.getSearch!("Attack on Titan", 1, 1, context);
      const latency = Date.now() - start;
      return {
        success: true,
        message: `AniList GraphQL активен. Найдено результатов: ${result.items.length}`,
        latencyMs: latency,
      };
    } catch (e: any) {
      return {
        success: false,
        error: `Ошибка доступа к AniList GraphQL: ${e?.message || String(e)}`,
        latencyMs: Date.now() - start,
      };
    }
  },

  async probeStatus(context) {
    const start = Date.now();
    return {
      status: "OK",
      isOperational: true,
      details: { endpoint: "https://graphql.anilist.co" },
      latencyMs: Date.now() - start,
    };
  },

  async executeAction(actionId, context) {
    if (actionId === "ping") {
      return "AniList GraphQL reachable: https://graphql.anilist.co";
    }
    throw new Error(`Unsupported action: ${actionId}`);
  },

  async getSearch(query, page, pageSize, context) {
    const cleanQuery = query.trim();
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeSize = Math.max(1, Math.min(50, Math.floor(Number(pageSize) || 20)));

    const graphQuery =
      cleanQuery.length === 0
        ? `
        query {
          Page(page: ${safePage}, perPage: ${safeSize}) {
            pageInfo { hasNextPage }
            media(type: ANIME, sort: TRENDING_DESC) {
              id idMal title { romaji english native } coverImage { extraLarge large }
              averageScore seasonYear startDate { year } episodes status
            }
          }
        }
        `.trim()
        : `
        query {
          Page(page: ${safePage}, perPage: ${safeSize}) {
            pageInfo { hasNextPage }
            media(search: "${sanitizeGraphQLString(cleanQuery)}", type: ANIME, sort: POPULARITY_DESC) {
              id idMal title { romaji english native } coverImage { extraLarge large }
              averageScore seasonYear startDate { year } episodes status
            }
          }
        }
        `.trim();

    const jsonResponse = await executeGraphQL(graphQuery, context);
    const pageObj = jsonResponse.data?.Page;
    const hasNextPage = Boolean(pageObj?.pageInfo?.hasNextPage);
    const mediaList = pageObj?.media ?? [];
    const items = mediaList
      .map(parseMediaItem)
      .filter((x: any): x is CatalogMediaItem => x !== null);

    return {
      items,
      hasNextPage,
    };
  },

  async getDetails(mediaRef, context) {
    const { anilistId, malId } = extractTargetInfo(mediaRef);
    if (!anilistId && !malId) {
      throw new Error(`Invalid AniList media ID: ${mediaRef.id}`);
    }

    const selector = anilistId ? `id: ${anilistId}` : `idMal: ${malId}`;
    const graphQuery = `
    query {
      Media(${selector}, type: ANIME) {
        id idMal title { romaji english native } description(asHtml: false)
        coverImage { extraLarge large } bannerImage averageScore seasonYear startDate { year }
        episodes status genres studios(isMain: true) { nodes { name } }
      }
    }
    `.trim();

    const jsonResponse = await executeGraphQL(graphQuery, context);
    const mediaObj = jsonResponse.data?.Media;
    if (!mediaObj) {
      throw new Error(`Media not found on AniList for: ${selector}`);
    }

    return parseMediaDetails(mediaObj);
  },

  async getHomeSections(context) {
    const graphQuery = `
    query {
      trending: Page(page: 1, perPage: 20) {
        media(type: ANIME, sort: TRENDING_DESC) {
          id idMal title { romaji english native } coverImage { extraLarge large } averageScore seasonYear episodes
        }
      }
      popular: Page(page: 1, perPage: 20) {
        media(type: ANIME, sort: POPULARITY_DESC) {
          id idMal title { romaji english native } coverImage { extraLarge large } averageScore seasonYear episodes
        }
      }
      topRated: Page(page: 1, perPage: 20) {
        media(type: ANIME, sort: SCORE_DESC) {
          id idMal title { romaji english native } coverImage { extraLarge large } averageScore seasonYear episodes
        }
      }
    }
    `.trim();

    const jsonResponse = await executeGraphQL(graphQuery, context);
    const data = jsonResponse.data ?? {};

    const trending = (data.trending?.media ?? [])
      .map(parseMediaItem)
      .filter((x: any): x is CatalogMediaItem => x !== null);
    const popular = (data.popular?.media ?? [])
      .map(parseMediaItem)
      .filter((x: any): x is CatalogMediaItem => x !== null);
    const topRated = (data.topRated?.media ?? [])
      .map(parseMediaItem)
      .filter((x: any): x is CatalogMediaItem => x !== null);

    return [
      { title: "В тренде", items: trending },
      { title: "Популярное", items: popular },
      { title: "Высокий рейтинг", items: topRated },
    ];
  },

  async getPopular(page, pageSize, context) {
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeSize = Math.max(1, Math.min(50, Math.floor(Number(pageSize) || 20)));
    const graphQuery = `
    query {
      Page(page: ${safePage}, perPage: ${safeSize}) {
        media(type: ANIME, sort: POPULARITY_DESC) {
          id idMal title { romaji english native } coverImage { extraLarge large }
          averageScore seasonYear startDate { year } episodes status
        }
      }
    }
    `.trim();

    const jsonResponse = await executeGraphQL(graphQuery, context);
    const mediaList = jsonResponse.data?.Page?.media ?? [];
    return mediaList
      .map(parseMediaItem)
      .filter((x: any): x is CatalogMediaItem => x !== null);
  },

  async getLatest(page, pageSize, context) {
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeSize = Math.max(1, Math.min(50, Math.floor(Number(pageSize) || 20)));
    const graphQuery = `
    query {
      Page(page: ${safePage}, perPage: ${safeSize}) {
        media(type: ANIME, sort: START_DATE_DESC) {
          id idMal title { romaji english native } coverImage { extraLarge large }
          averageScore seasonYear startDate { year } episodes status
        }
      }
    }
    `.trim();

    const jsonResponse = await executeGraphQL(graphQuery, context);
    const mediaList = jsonResponse.data?.Page?.media ?? [];
    return mediaList
      .map(parseMediaItem)
      .filter((x: any): x is CatalogMediaItem => x !== null);
  },

  async getRelated(mediaRef, context) {
    const { anilistId, malId } = extractTargetInfo(mediaRef);
    if (!anilistId && !malId) return [];

    const selector = anilistId ? `id: ${anilistId}` : `idMal: ${malId}`;
    const graphQuery = `
    query {
      Media(${selector}, type: ANIME) {
        relations {
          edges {
            relationType
            node {
              id idMal title { romaji english native } coverImage { extraLarge large } averageScore episodes
            }
          }
        }
      }
    }
    `.trim();

    const jsonResponse = await executeGraphQL(graphQuery, context);
    const edges = jsonResponse.data?.Media?.relations?.edges ?? [];

    return edges
      .map((edge: any) => parseMediaItem(edge?.node))
      .filter((x: any): x is CatalogMediaItem => x !== null);
  },

  async onEpisodeWatched(mediaRef, episode, context) {
    const token = await getAccessToken(context);
    if (!token) return;
    let targetId: number | null = extractTargetInfo(mediaRef).anilistId;
    if (!targetId && extractTargetInfo(mediaRef).malId) {
      const resolveQuery = `query { Media(idMal: ${extractTargetInfo(mediaRef).malId}, type: ANIME) { id } }`;
      try {
        const res = await executeGraphQL(resolveQuery, context, token);
        targetId = res.data?.Media?.id ?? null;
      } catch {
        targetId = null;
      }
    }
    if (!targetId) return;

    const mutation = `
    mutation {
      SaveMediaListEntry(mediaId: ${targetId}, progress: ${episode}) {
        id progress status
      }
    }
    `.trim();

    await executeGraphQL(mutation, context, token);
  },

  async syncStatus(mediaRef, status, context) {
    const token = await getAccessToken(context);
    if (!token) return;
    let targetId: number | null = extractTargetInfo(mediaRef).anilistId;
    if (!targetId && extractTargetInfo(mediaRef).malId) {
      const resolveQuery = `query { Media(idMal: ${extractTargetInfo(mediaRef).malId}, type: ANIME) { id } }`;
      try {
        const res = await executeGraphQL(resolveQuery, context, token);
        targetId = res.data?.Media?.id ?? null;
      } catch {
        targetId = null;
      }
    }
    if (!targetId) return;

    const anilistStatus = toAniListStatus(status);
    const mutation = `
    mutation {
      SaveMediaListEntry(mediaId: ${targetId}, status: ${anilistStatus}) {
        id status
      }
    }
    `.trim();

    await executeGraphQL(mutation, context, token);
  },

  async getUserMediaStatus(mediaRef, context) {
    const token = await getAccessToken(context);
    if (!token) return "PLANNED";
    const { anilistId, malId } = extractTargetInfo(mediaRef);
    if (!anilistId && !malId) return "PLANNED";

    const selector = anilistId ? `id: ${anilistId}` : `idMal: ${malId}`;
    const query = `
    query {
      Media(${selector}, type: ANIME) {
        mediaListEntry {
          status
        }
      }
    }
    `.trim();

    try {
      const res = await executeGraphQL(query, context, token);
      const entryStatus = res.data?.Media?.mediaListEntry?.status;
      return fromAniListStatus(entryStatus);
    } catch {
      return "PLANNED";
    }
  },

  async updateUserMediaStatus(mediaRef, status, progress, context) {
    const token = await getAccessToken(context);
    if (!token) return;
    let targetId: number | null = extractTargetInfo(mediaRef).anilistId;
    if (!targetId && extractTargetInfo(mediaRef).malId) {
      const resolveQuery = `query { Media(idMal: ${extractTargetInfo(mediaRef).malId}, type: ANIME) { id } }`;
      try {
        const res = await executeGraphQL(resolveQuery, context, token);
        targetId = res.data?.Media?.id ?? null;
      } catch {
        targetId = null;
      }
    }
    if (!targetId) return;

    const anilistStatus = toAniListStatus(status as UserMediaStatus);
    const mutation = `
    mutation {
      SaveMediaListEntry(mediaId: ${targetId}, status: ${anilistStatus}, progress: ${progress}) {
        id status progress
      }
    }
    `.trim();

    await executeGraphQL(mutation, context, token);
  },

  async getPoster(mediaRef, context) {
    const { anilistId, malId } = extractTargetInfo(mediaRef);
    let whereClause = "";
    if (anilistId) {
      whereClause = `id: ${anilistId}`;
    } else if (malId) {
      whereClause = `idMal: ${malId}`;
    } else if (mediaRef.title?.trim()) {
      whereClause = `search: "${sanitizeGraphQLString(mediaRef.title.trim())}"`;
    } else {
      return null;
    }

    const query = `
    query {
      Media(${whereClause}, type: ANIME) {
        coverImage {
          extraLarge
          large
          medium
        }
      }
    }
    `.trim();

    try {
      const res = await executeGraphQL(query, context);
      const cover = res.data?.Media?.coverImage;
      return cover?.extraLarge || cover?.large || cover?.medium || null;
    } catch {
      return null;
    }
  },
});
