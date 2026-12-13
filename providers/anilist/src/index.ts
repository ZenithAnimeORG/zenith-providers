import { defineProvider } from "@zenith-anime/sdk/provider";
import type {
  CatalogMediaDetails,
  CatalogMediaItem,
  CatalogSearchResult,
  CatalogSection,
  FilterGroup,
  MediaRef,
  ProviderContext,
  UserMediaStatus,
} from "@zenith-anime/sdk";
import "@zenith-anime/sdk/dispatcher";
import { stripHtml } from "../../../shared/text.js";
import { runProbe, runTest } from "../../../shared/probe.js";

const GRAPHQL_ENDPOINT = "https://graphql.anilist.co";
const USER_AGENT = "Zenith-App/1.1.0";

const SORT_OPTIONS = ["POPULARITY_DESC", "TRENDING_DESC", "SCORE_DESC", "START_DATE_DESC", "FAVOURITES_DESC"] as const;
const STATUS_OPTIONS = ["ALL", "RELEASING", "FINISHED", "NOT_YET_RELEASED"] as const;
const FORMAT_OPTIONS = ["ALL", "TV", "MOVIE", "OVA", "ONA", "SPECIAL"] as const;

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
    const p = Number.parseInt(String(mediaRef.externalIds.anilist).replace(/[^0-9]/g, ""), 10);
    if (!Number.isNaN(p)) anilistId = p;
  }
  if (mediaRef.externalIds?.mal) {
    const p = Number.parseInt(String(mediaRef.externalIds.mal).replace(/[^0-9]/g, ""), 10);
    if (!Number.isNaN(p)) malId = p;
  }

  const idStr = String(mediaRef.id || "");
  if (idStr.startsWith("anilist:")) {
    const p = Number.parseInt(idStr.substring("anilist:".length).replace(/[^0-9]/g, ""), 10);
    if (!Number.isNaN(p)) anilistId = p;
  } else if (idStr.startsWith("mal:") || idStr.startsWith("shikimori:")) {
    const p = Number.parseInt(idStr.substring(idStr.indexOf(":") + 1).replace(/[^0-9]/g, ""), 10);
    if (!Number.isNaN(p) && malId == null) malId = p;
  } else if (!anilistId && !malId) {
    const p = Number.parseInt(idStr.replace(/[^0-9]/g, ""), 10);
    if (!Number.isNaN(p)) anilistId = p;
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
  token?: string | null,
): Promise<any> {
  const effectiveToken = token !== undefined ? token : await getAccessToken(context);

  const headers: Record<string, string> = {
    "User-Agent": USER_AGENT,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (effectiveToken) {
    headers["Authorization"] = `Bearer ${effectiveToken}`;
  }

  const response = await context.fetch(GRAPHQL_ENDPOINT, {
    method: "POST",
    headers,
    body: JSON.stringify({ query }),
  });

  let parsed: any = null;
  try {
    parsed = await response.json();
  } catch {
    // Non-JSON error body handled below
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

async function resolveAniListId(
  mediaRef: MediaRef,
  context: ProviderContext,
  token: string,
): Promise<number | null> {
  const { anilistId, malId } = extractTargetInfo(mediaRef);
  if (anilistId) return anilistId;
  if (!malId) return null;

  try {
    const res = await executeGraphQL(`query { Media(idMal: ${malId}, type: ANIME) { id } }`, context, token);
    return typeof res.data?.Media?.id === "number" ? res.data.Media.id : null;
  } catch {
    return null;
  }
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

  const poster = obj.coverImage?.extraLarge || obj.coverImage?.large || null;
  const score = obj.averageScore != null ? Number(obj.averageScore) / 10.0 : null;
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

  const rawDescription = obj.description ? stripHtml(String(obj.description)) : "";
  const description = rawDescription.length > 0 ? rawDescription : null;
  const poster = obj.coverImage?.extraLarge || obj.coverImage?.large || null;
  const banner = obj.bannerImage ? String(obj.bannerImage) : null;
  const score = obj.averageScore != null ? Number(obj.averageScore) / 10.0 : null;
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
    return runTest(async () => {
      const result = await this.getSearch!("Attack on Titan", 1, 1, context);
      return {
        ok: true,
        message: `AniList GraphQL активен. Найдено результатов: ${result.items.length}`,
      };
    });
  },

  async probeStatus(context) {
    return runProbe(async () => {
      await executeGraphQL("query { Page(page: 1, perPage: 1) { media(type: ANIME) { id } } }", context);
      return {
        ok: true,
        status: "OK",
        details: { endpoint: GRAPHQL_ENDPOINT },
      };
    });
  },

  async executeAction(actionId, context) {
    if (actionId === "ping") {
      await executeGraphQL("query { Page(page: 1, perPage: 1) { media(type: ANIME) { id } } }", context);
      return `AniList GraphQL reachable: ${GRAPHQL_ENDPOINT}`;
    }
    throw new Error(`Unsupported action: ${actionId}`);
  },

  async getContentPolicy(context) {
    const en = context?.locale?.toLowerCase().startsWith("en") === true;
    return {
      supportsAgeRating: false,
      ratingTiers: [],
      supportsAdultToggle: true,
      unsupportedReason: en
        ? "AniList does not support age-rating tiers; only the 18+ (isAdult) filter is available."
        : "AniList не поддерживает уровни возрастного рейтинга; доступен только фильтр 18+ (isAdult).",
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
            options: [...SORT_OPTIONS],
            optionLabels: en
              ? {
                  POPULARITY_DESC: "Popularity",
                  TRENDING_DESC: "Trending",
                  SCORE_DESC: "Score",
                  START_DATE_DESC: "Release date",
                  TITLE_ROMAJI: "Title",
                }
              : {
                  POPULARITY_DESC: "Популярность",
                  TRENDING_DESC: "В тренде",
                  SCORE_DESC: "Оценка",
                  START_DATE_DESC: "Дата выхода",
                  TITLE_ROMAJI: "Название",
                },
            defaultIndex: 0,
          },
          {
            type: "select",
            id: "status",
            name: en ? "Status" : "Статус",
            options: [...STATUS_OPTIONS],
            optionLabels: en
              ? { ALL: "All", RELEASING: "Airing", FINISHED: "Finished", NOT_YET_RELEASED: "Upcoming", CANCELLED: "Cancelled" }
              : { ALL: "Все", RELEASING: "Онгоинг", FINISHED: "Вышел", NOT_YET_RELEASED: "Анонс", CANCELLED: "Отменён" },
            defaultIndex: 0,
          },
          {
            type: "select",
            id: "format",
            name: en ? "Format" : "Формат",
            options: [...FORMAT_OPTIONS],
            optionLabels: en
              ? { ALL: "All", TV: "TV", MOVIE: "Movie", OVA: "OVA", ONA: "ONA", SPECIAL: "Special" }
              : { ALL: "Все", TV: "TV", MOVIE: "Фильм", OVA: "OVA", ONA: "ONA", SPECIAL: "Спешл" },
            defaultIndex: 0,
          },
        ],
      },
    ];
  },

  async getSearch(query, page, pageSize, context, filters): Promise<CatalogSearchResult> {
    const cleanQuery = query.trim();
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeSize = Math.max(1, Math.min(50, Math.floor(Number(pageSize) || 20)));

    const mediaArgs: string[] = ["type: ANIME"];
    if (cleanQuery.length > 0) {
      mediaArgs.push(`search: "${sanitizeGraphQLString(cleanQuery)}"`);
    }

    const sort =
      typeof filters?.sort === "string" && (SORT_OPTIONS as readonly string[]).includes(filters.sort)
        ? filters.sort
        : cleanQuery.length > 0
          ? "POPULARITY_DESC"
          : "TRENDING_DESC";
    mediaArgs.push(`sort: ${sort}`);

    if (typeof filters?.status === "string" && filters.status !== "ALL" && (STATUS_OPTIONS as readonly string[]).includes(filters.status)) {
      mediaArgs.push(`status: ${filters.status}`);
    }
    if (typeof filters?.format === "string" && filters.format !== "ALL" && (FORMAT_OPTIONS as readonly string[]).includes(filters.format)) {
      mediaArgs.push(`format: ${filters.format}`);
    }
    if (filters?.allowAdult === false || filters?.censored === true) {
      mediaArgs.push("isAdult: false");
    }

    const graphQuery = `query {
      Page(page: ${safePage}, perPage: ${safeSize}) {
        pageInfo { hasNextPage }
        media(${mediaArgs.join(", ")}) {
          id idMal title { romaji english native } coverImage { extraLarge large }
          averageScore seasonYear startDate { year } episodes status
        }
      }
    }`;

    const jsonResponse = await executeGraphQL(graphQuery, context);
    const pageObj = jsonResponse.data?.Page;
    const hasNextPage = Boolean(pageObj?.pageInfo?.hasNextPage);
    const items = (pageObj?.media ?? [])
      .map(parseMediaItem)
      .filter((x: CatalogMediaItem | null): x is CatalogMediaItem => x !== null);

    return { items, hasNextPage };
  },

  async getDetails(mediaRef, context) {
    const { anilistId, malId } = extractTargetInfo(mediaRef);
    if (!anilistId && !malId) {
      throw new Error(`Invalid AniList media ID: ${mediaRef.id}`);
    }

    const selector = anilistId ? `id: ${anilistId}` : `idMal: ${malId}`;
    const graphQuery = `query {
      Media(${selector}, type: ANIME) {
        id idMal title { romaji english native } description(asHtml: false)
        coverImage { extraLarge large } bannerImage averageScore seasonYear startDate { year }
        episodes status genres studios(isMain: true) { nodes { name } }
      }
    }`;

    const jsonResponse = await executeGraphQL(graphQuery, context);
    const mediaObj = jsonResponse.data?.Media;
    if (!mediaObj) {
      throw new Error(`Media not found on AniList for: ${selector}`);
    }

    return parseMediaDetails(mediaObj);
  },

  async getHomeSections(context): Promise<CatalogSection[]> {
    const graphQuery = `query {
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
    }`;

    const jsonResponse = await executeGraphQL(graphQuery, context);
    const data = jsonResponse.data ?? {};

    const trending = (data.trending?.media ?? [])
      .map(parseMediaItem)
      .filter((x: CatalogMediaItem | null): x is CatalogMediaItem => x !== null);
    const popular = (data.popular?.media ?? [])
      .map(parseMediaItem)
      .filter((x: CatalogMediaItem | null): x is CatalogMediaItem => x !== null);
    const topRated = (data.topRated?.media ?? [])
      .map(parseMediaItem)
      .filter((x: CatalogMediaItem | null): x is CatalogMediaItem => x !== null);

    return [
      { title: "В тренде", items: trending },
      { title: "Популярное", items: popular },
      { title: "Высокий рейтинг", items: topRated },
    ];
  },

  async getPopular(page, pageSize, context) {
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeSize = Math.max(1, Math.min(50, Math.floor(Number(pageSize) || 20)));
    const graphQuery = `query {
      Page(page: ${safePage}, perPage: ${safeSize}) {
        media(type: ANIME, sort: POPULARITY_DESC) {
          id idMal title { romaji english native } coverImage { extraLarge large }
          averageScore seasonYear startDate { year } episodes status
        }
      }
    }`;

    const jsonResponse = await executeGraphQL(graphQuery, context);
    return (jsonResponse.data?.Page?.media ?? [])
      .map(parseMediaItem)
      .filter((x: CatalogMediaItem | null): x is CatalogMediaItem => x !== null);
  },

  async getLatest(page, pageSize, context) {
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeSize = Math.max(1, Math.min(50, Math.floor(Number(pageSize) || 20)));
    const graphQuery = `query {
      Page(page: ${safePage}, perPage: ${safeSize}) {
        media(type: ANIME, sort: START_DATE_DESC) {
          id idMal title { romaji english native } coverImage { extraLarge large }
          averageScore seasonYear startDate { year } episodes status
        }
      }
    }`;

    const jsonResponse = await executeGraphQL(graphQuery, context);
    return (jsonResponse.data?.Page?.media ?? [])
      .map(parseMediaItem)
      .filter((x: CatalogMediaItem | null): x is CatalogMediaItem => x !== null);
  },

  async getRelated(mediaRef, context) {
    const { anilistId, malId } = extractTargetInfo(mediaRef);
    if (!anilistId && !malId) return [];

    const selector = anilistId ? `id: ${anilistId}` : `idMal: ${malId}`;
    const graphQuery = `query {
      Media(${selector}, type: ANIME) {
        relations {
          edges {
            relationType
            node {
              id idMal type title { romaji english native } coverImage { extraLarge large } averageScore episodes
            }
          }
        }
      }
    }`;

    const jsonResponse = await executeGraphQL(graphQuery, context);
    const edges = jsonResponse.data?.Media?.relations?.edges ?? [];

    return edges
      .filter((edge: any) => !edge?.node?.type || edge.node.type === "ANIME")
      .map((edge: any) => parseMediaItem(edge?.node))
      .filter((x: CatalogMediaItem | null): x is CatalogMediaItem => x !== null);
  },

  async onEpisodeWatched(mediaRef, episode, context) {
    const token = await getAccessToken(context);
    if (!token) return;
    const targetId = await resolveAniListId(mediaRef, context, token);
    if (!targetId) return;

    await executeGraphQL(
      `mutation { SaveMediaListEntry(mediaId: ${targetId}, progress: ${episode}) { id progress status } }`,
      context,
      token,
    );
  },

  async syncStatus(mediaRef, status, context) {
    const token = await getAccessToken(context);
    if (!token) return;
    const targetId = await resolveAniListId(mediaRef, context, token);
    if (!targetId) return;

    const anilistStatus = toAniListStatus(status);
    await executeGraphQL(
      `mutation { SaveMediaListEntry(mediaId: ${targetId}, status: ${anilistStatus}) { id status } }`,
      context,
      token,
    );
  },

  async getUserMediaStatus(mediaRef, context) {
    const token = await getAccessToken(context);
    if (!token) return "PLANNED";
    const { anilistId, malId } = extractTargetInfo(mediaRef);
    if (!anilistId && !malId) return "PLANNED";

    const selector = anilistId ? `id: ${anilistId}` : `idMal: ${malId}`;
    try {
      const res = await executeGraphQL(
        `query { Media(${selector}, type: ANIME) { mediaListEntry { status } } }`,
        context,
        token,
      );
      return fromAniListStatus(res.data?.Media?.mediaListEntry?.status);
    } catch {
      return "PLANNED";
    }
  },

  async updateUserMediaStatus(mediaRef, status, progress, context) {
    const token = await getAccessToken(context);
    if (!token) return;
    const targetId = await resolveAniListId(mediaRef, context, token);
    if (!targetId) return;

    const anilistStatus = toAniListStatus(status as UserMediaStatus);
    await executeGraphQL(
      `mutation { SaveMediaListEntry(mediaId: ${targetId}, status: ${anilistStatus}, progress: ${progress}) { id status progress } }`,
      context,
      token,
    );
  },

  async getPoster(mediaRef, context) {
    const { anilistId, malId } = extractTargetInfo(mediaRef);
    const clauses: string[] = [];
    if (anilistId) {
      clauses.push(`id: ${anilistId}`);
      if (!malId) {
        // Zenith often passes raw numeric Shikimori/MAL IDs in mediaRef.id; try idMal if id misses.
        clauses.push(`idMal: ${anilistId}`);
      }
    }
    if (malId) {
      clauses.push(`idMal: ${malId}`);
    }
    if (mediaRef.title?.trim()) {
      clauses.push(`search: "${sanitizeGraphQLString(mediaRef.title.trim())}"`);
    }
    if (clauses.length === 0) return null;

    for (const whereClause of clauses) {
      try {
        const res = await executeGraphQL(
          `query { Media(${whereClause}, type: ANIME) { coverImage { extraLarge large medium } } }`,
          context,
        );
        const cover = res.data?.Media?.coverImage;
        const url = cover?.extraLarge || cover?.large || cover?.medium || null;
        if (url) return url;
      } catch {
        // Try next selector (e.g. idMal or title search)
      }
    }
    return null;
  },
});
