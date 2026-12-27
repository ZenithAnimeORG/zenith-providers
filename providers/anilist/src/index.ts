import { defineProvider } from "@zenith-anime/sdk/provider";
import {
  getNumericExternalId,
  runProbe,
  runTest,
  stripHtml,
  type CatalogMediaDetails,
  type CatalogMediaItem,
  type CatalogSearchResult,
  type CatalogSection,
  type FilterGroup,
  type MediaRef,
  type ProviderContext,
  type UserMediaStatus,
} from "@zenith-anime/sdk";

const GRAPHQL_ENDPOINT = "https://graphql.anilist.co";
const USER_AGENT = "Zenith-App/1.1.0";

const SORT_OPTIONS = ["POPULARITY_DESC", "TRENDING_DESC", "SCORE_DESC", "START_DATE_DESC", "FAVOURITES_DESC"] as const;
const STATUS_OPTIONS = ["ALL", "RELEASING", "FINISHED", "NOT_YET_RELEASED"] as const;
const FORMAT_OPTIONS = ["ALL", "TV", "MOVIE", "OVA", "ONA", "SPECIAL"] as const;

const PING_QUERY = "query { Page(page: 1, perPage: 1) { media(type: ANIME) { id } } }";

const SEARCH_QUERY = `query ($page: Int, $perPage: Int, $search: String, $sort: [MediaSort], $status: MediaStatus, $format: MediaFormat, $isAdult: Boolean) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { hasNextPage }
    media(type: ANIME, search: $search, sort: $sort, status: $status, format: $format, isAdult: $isAdult) {
      id idMal title { romaji english native } coverImage { extraLarge large }
      averageScore seasonYear startDate { year } episodes status
    }
  }
}`;

const DETAILS_QUERY = `query ($id: Int, $idMal: Int) {
  Media(id: $id, idMal: $idMal, type: ANIME) {
    id idMal title { romaji english native } description(asHtml: false)
    coverImage { extraLarge large } bannerImage averageScore seasonYear startDate { year }
    episodes status genres studios(isMain: true) { nodes { name } }
  }
}`;

const HOME_SECTIONS_QUERY = `query {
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

const RELATED_QUERY = `query ($id: Int, $idMal: Int) {
  Media(id: $id, idMal: $idMal, type: ANIME) {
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

const RESOLVE_ID_QUERY = `query ($idMal: Int) {
  Media(idMal: $idMal, type: ANIME) { id }
}`;

const USER_STATUS_QUERY = `query ($id: Int, $idMal: Int) {
  Media(id: $id, idMal: $idMal, type: ANIME) {
    mediaListEntry { status progress score(format: POINT_10) repeat }
  }
}`;

const SAVE_ENTRY_MUTATION = `mutation ($mediaId: Int, $status: MediaListStatus, $progress: Int, $scoreRaw: Int, $repeat: Int) {
  SaveMediaListEntry(mediaId: $mediaId, status: $status, progress: $progress, scoreRaw: $scoreRaw, repeat: $repeat) {
    id progress status
  }
}`;

const PULL_LIBRARY_QUERY = `query ($page: Int, $status: MediaListStatus) {
  Page(page: $page, perPage: 50) {
    pageInfo { hasNextPage }
    mediaList(type: ANIME, status: $status) {
      status progress score(format: POINT_10) repeat
      media { id idMal episodes title { romaji english } coverImage { large } }
    }
  }
}`;

const POSTER_QUERY = `query ($id: Int, $idMal: Int, $search: String) {
  Media(id: $id, idMal: $idMal, search: $search, type: ANIME) {
    coverImage { extraLarge large medium }
  }
}`;

export async function getAccessToken(context: ProviderContext): Promise<string | null> {
  const token = (await context.getSetting("access_token"))?.trim();
  return token && token.length > 0 ? token : null;
}

export interface MediaTargetLookup {
  anilistId: number | null;
  malId: number | null;
}

export function extractTargetInfo(mediaRef: MediaRef): MediaTargetLookup {
  const anilistId = getNumericExternalId(mediaRef, "anilist");
  const malId = getNumericExternalId(mediaRef, ["mal", "myanimelist", "shikimori"]);
  if (anilistId || malId) {
    return { anilistId, malId };
  }
  const bareId = getNumericExternalId(mediaRef, "anilist", { allowBareId: true });
  return { anilistId: bareId, malId: null };
}

export function extractTargetId(mediaRef: MediaRef): string {
  const { anilistId, malId } = extractTargetInfo(mediaRef);
  return anilistId != null ? String(anilistId) : malId != null ? String(malId) : "";
}

export async function executeGraphQL<T = any>(
  query: string,
  context: ProviderContext,
  variables?: Record<string, unknown>,
  token?: string | null,
): Promise<T> {
  const effectiveToken = token !== undefined ? token : await getAccessToken(context);
  const headers: Record<string, string> = {
    "User-Agent": USER_AGENT,
    Accept: "application/json",
  };
  if (effectiveToken) {
    headers.Authorization = `Bearer ${effectiveToken}`;
  }

  return context.fetchGraphQL<T>(GRAPHQL_ENDPOINT, query, variables, { headers });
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
    const data = await executeGraphQL<{ Media?: { id?: number } }>(RESOLVE_ID_QUERY, context, { idMal: malId }, token);
    return typeof data?.Media?.id === "number" ? data.Media.id : null;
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
  if (idMal) externalIds.mal = idMal;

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
  if (idMal) externalIds.mal = idMal;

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
      await executeGraphQL(PING_QUERY, context);
      return {
        ok: true,
        status: "OK",
        details: { endpoint: GRAPHQL_ENDPOINT },
      };
    });
  },

  async executeAction(actionId, context) {
    if (actionId === "ping") {
      await executeGraphQL(PING_QUERY, context);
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
                  FAVOURITES_DESC: "Favorites",
                }
              : {
                  POPULARITY_DESC: "Популярность",
                  TRENDING_DESC: "В тренде",
                  SCORE_DESC: "Оценка",
                  START_DATE_DESC: "Дата выхода",
                  FAVOURITES_DESC: "В избранном",
                },
            defaultIndex: 0,
          },
          {
            type: "select",
            id: "status",
            name: en ? "Status" : "Статус",
            options: [...STATUS_OPTIONS],
            optionLabels: en
              ? { ALL: "All", RELEASING: "Airing", FINISHED: "Finished", NOT_YET_RELEASED: "Upcoming" }
              : { ALL: "Все", RELEASING: "Онгоинг", FINISHED: "Вышел", NOT_YET_RELEASED: "Анонс" },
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

    const sort =
      typeof filters?.sort === "string" && (SORT_OPTIONS as readonly string[]).includes(filters.sort)
        ? filters.sort
        : cleanQuery.length > 0
          ? "POPULARITY_DESC"
          : "TRENDING_DESC";

    const variables: Record<string, unknown> = {
      page: safePage,
      perPage: safeSize,
      sort: [sort],
    };

    if (cleanQuery.length > 0) {
      variables.search = cleanQuery;
    }
    if (
      typeof filters?.status === "string" &&
      filters.status !== "ALL" &&
      (STATUS_OPTIONS as readonly string[]).includes(filters.status)
    ) {
      variables.status = filters.status;
    }
    if (
      typeof filters?.format === "string" &&
      filters.format !== "ALL" &&
      (FORMAT_OPTIONS as readonly string[]).includes(filters.format)
    ) {
      variables.format = filters.format;
    }
    if (filters?.allowAdult === "false" || filters?.censored === "true") {
      variables.isAdult = false;
    }

    const data = await executeGraphQL<any>(SEARCH_QUERY, context, variables);
    const pageObj = data?.Page;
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

    const variables = anilistId ? { id: anilistId } : { idMal: malId };
    const data = await executeGraphQL<any>(DETAILS_QUERY, context, variables);
    const mediaObj = data?.Media;
    if (!mediaObj) {
      throw new Error(`Media not found on AniList for: ${anilistId ?? malId}`);
    }

    return parseMediaDetails(mediaObj);
  },

  async getHomeSections(context): Promise<CatalogSection[]> {
    const data = await executeGraphQL<any>(HOME_SECTIONS_QUERY, context);

    const trending = (data?.trending?.media ?? [])
      .map(parseMediaItem)
      .filter((x: CatalogMediaItem | null): x is CatalogMediaItem => x !== null);
    const popular = (data?.popular?.media ?? [])
      .map(parseMediaItem)
      .filter((x: CatalogMediaItem | null): x is CatalogMediaItem => x !== null);
    const topRated = (data?.topRated?.media ?? [])
      .map(parseMediaItem)
      .filter((x: CatalogMediaItem | null): x is CatalogMediaItem => x !== null);

    return [
      { title: "В тренде", items: trending },
      { title: "Популярное", items: popular },
      { title: "Высокий рейтинг", items: topRated },
    ];
  },

  async getRelated(mediaRef, context) {
    const { anilistId, malId } = extractTargetInfo(mediaRef);
    if (!anilistId && !malId) return [];

    const variables = anilistId ? { id: anilistId } : { idMal: malId };
    const data = await executeGraphQL<any>(RELATED_QUERY, context, variables);
    const edges = data?.Media?.relations?.edges ?? [];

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

    await executeGraphQL(SAVE_ENTRY_MUTATION, context, { mediaId: targetId, progress: episode }, token);
  },

  async syncStatus(mediaRef, status, context) {
    const token = await getAccessToken(context);
    if (!token) return;
    const targetId = await resolveAniListId(mediaRef, context, token);
    if (!targetId) return;

    await executeGraphQL(SAVE_ENTRY_MUTATION, context, { mediaId: targetId, status: toAniListStatus(status) }, token);
  },

  async getUserMediaStatus(mediaRef, context) {
    const token = await getAccessToken(context);
    if (!token) return null;
    const { anilistId, malId } = extractTargetInfo(mediaRef);
    if (!anilistId && !malId) return null;

    const variables = anilistId ? { id: anilistId } : { idMal: malId };
    const data = await executeGraphQL<any>(USER_STATUS_QUERY, context, variables, token);
    const entry = data?.Media?.mediaListEntry;
    if (!entry) return null;
    return {
      status: fromAniListStatus(entry.status),
      progress: Number(entry.progress ?? 0),
      score: entry.score != null && Number(entry.score) > 0 ? Math.round(Number(entry.score)) : null,
      rewatches: entry.repeat != null ? Number(entry.repeat) : null,
    };
  },

  async updateUserMediaEntry(mediaRef, entry, context) {
    const token = await getAccessToken(context);
    if (!token) return;
    const targetId = await resolveAniListId(mediaRef, context, token);
    if (!targetId) return;

    const variables: Record<string, unknown> = {
      mediaId: targetId,
      status: toAniListStatus(entry.status),
      progress: entry.progress ?? 0,
    };
    if (entry.score != null) variables.scoreRaw = entry.score * 10;
    if (entry.rewatches != null) variables.repeat = entry.rewatches;

    await executeGraphQL(SAVE_ENTRY_MUTATION, context, variables, token);
  },

  async pullUserLibrary(status, page, context) {
    const token = await getAccessToken(context);
    if (!token) return { items: [], hasNextPage: false };

    const variables: Record<string, unknown> = { page: Math.max(1, page) };
    if (status) variables.status = toAniListStatus(status);

    const data = await executeGraphQL<any>(PULL_LIBRARY_QUERY, context, variables, token);
    const pageObj = data?.Page;
    const list = Array.isArray(pageObj?.mediaList) ? pageObj.mediaList : [];
    return {
      items: list.map((row: any) => ({
        mediaRef: {
          id: String(row.media?.id ?? ""),
          externalIds: {
            anilist: String(row.media?.id ?? ""),
            ...(row.media?.idMal ? { mal: String(row.media.idMal) } : {}),
          },
        },
        title: String(row.media?.title?.english || row.media?.title?.romaji || ""),
        posterUrl: row.media?.coverImage?.large ?? null,
        totalEpisodes: row.media?.episodes != null ? Number(row.media.episodes) : null,
        entry: {
          status: fromAniListStatus(row.status),
          progress: Number(row.progress ?? 0),
          score: row.score != null && Number(row.score) > 0 ? Math.round(Number(row.score)) : null,
          rewatches: row.repeat != null ? Number(row.repeat) : null,
        },
      })),
      hasNextPage: Boolean(pageObj?.pageInfo?.hasNextPage),
    };
  },

  async getPoster(mediaRef, context) {
    const { anilistId, malId } = extractTargetInfo(mediaRef);
    const candidates: Array<Record<string, unknown>> = [];

    if (anilistId) {
      candidates.push({ id: anilistId });
      if (!malId) {
        // Bare numeric IDs may originate from Shikimori/MAL catalogs.
        candidates.push({ idMal: anilistId });
      }
    }
    if (malId) {
      candidates.push({ idMal: malId });
    }
    if (mediaRef.title?.trim()) {
      candidates.push({ search: mediaRef.title.trim() });
    }
    if (candidates.length === 0) return null;

    for (const variables of candidates) {
      try {
        const data = await executeGraphQL<any>(POSTER_QUERY, context, variables);
        const cover = data?.Media?.coverImage;
        const url = cover?.extraLarge || cover?.large || cover?.medium || null;
        if (url) return url;
      } catch {
        // Try next selector candidate.
      }
    }
    return null;
  },

  async getAccountProfile(context) {
    const token = await getAccessToken(context);
    if (!token) {
      return { isAuthenticated: false };
    }
    try {
      const data = await executeGraphQL<any>(
        `query { Viewer { id name avatar { large medium } siteUrl } }`,
        context,
        undefined,
        token,
      );
      const viewer = data?.Viewer;
      if (!viewer || !viewer.name) {
        return { isAuthenticated: false, statusText: "Токен недействителен" };
      }
      return {
        isAuthenticated: true,
        username: String(viewer.name),
        displayName: String(viewer.name),
        avatarUrl: viewer.avatar?.large || viewer.avatar?.medium || null,
        statusText: "Подключён",
        method: "API_TOKEN",
        profileUrl: viewer.siteUrl || null,
      };
    } catch {
      return { isAuthenticated: false, statusText: "Не удалось проверить токен" };
    }
  },

  async authenticate(method, payload, context) {
    const token = (payload.token || payload.params?.access_token || payload.code || "").trim();
    if (!token) {
      throw new Error("Укажите Personal Access Token AniList");
    }
    const data = await executeGraphQL<any>(
      `query { Viewer { id name avatar { large medium } siteUrl } }`,
      context,
      undefined,
      token,
    );
    const viewer = data?.Viewer;
    if (!viewer || !viewer.name) {
      throw new Error("Недействительный токен AniList");
    }
    await context.setSetting("access_token", token);
    return {
      isAuthenticated: true,
      username: String(viewer.name),
      displayName: String(viewer.name),
      avatarUrl: viewer.avatar?.large || viewer.avatar?.medium || null,
      statusText: "Подключён",
      method,
      profileUrl: viewer.siteUrl || null,
    };
  },

  async logout(context) {
    await context.setSetting("access_token", "");
  },
});
