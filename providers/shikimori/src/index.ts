import { defineProvider } from "@zenith-anime/sdk/provider";
import {
  buildMirrorList,
  fetchWithMirrors,
  getNumericExternalId,
  normalizeBaseUrl,
  parseFloatSafe,
  parseIntSafe,
  parseYear,
  resolveUrl,
  runProbe,
  runTest,
  type CatalogCharacterDetails,
  type CatalogMangaDetails,
  type CatalogMediaDetails,
  type CatalogMediaItem,
  type CatalogPersonDetails,
  type CatalogSection,
  type FilterGroup,
  type MediaRef,
  type ProviderContext,
  type UserMediaStatus,
} from "@zenith-anime/sdk";

const DEFAULT_MIRRORS = [
  "https://shikimori.io",
  "https://shikimori.one",
  "https://shikimori.me",
] as const;

const USER_AGENT = "Zenith-App/1.1.0";

async function getMirrors(context: ProviderContext): Promise<string[]> {
  const configured = (await context.getSetting("base_url"))?.trim();
  const primary = configured && /^https?:\/\//i.test(configured) ? normalizeBaseUrl(configured) : null;
  return buildMirrorList(primary, DEFAULT_MIRRORS);
}

async function getBaseUrl(context: ProviderContext): Promise<string> {
  const mirrors = await getMirrors(context);
  return mirrors[0] ?? "https://shikimori.one";
}

async function getAccessToken(context: ProviderContext): Promise<string | null> {
  const token = (await context.getSetting("access_token"))?.trim();
  return token || null;
}

async function buildHeaders(context: ProviderContext): Promise<Record<string, string>> {
  const token = await getAccessToken(context);
  const headers: Record<string, string> = {
    "User-Agent": USER_AGENT,
    Accept: "application/json",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function executeGraphQL(query: string, context: ProviderContext): Promise<{ data: any; base: string }> {
  const mirrors = await getMirrors(context);
  const headers = await buildHeaders(context);

  const { mirror, result } = await fetchWithMirrors(
    mirrors,
    (base) => context.fetchGraphQL<any>(`${base}/api/graphql`, query, undefined, { headers }),
    {
      logger: context.logger,
      shouldRetry: (err) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.startsWith("GraphQL error:")) return false;
        const statusMatch = msg.match(/GraphQL HTTP (\d+)/);
        if (statusMatch) {
          const status = Number(statusMatch[1]);
          return status >= 500 || status === 403 || status === 404;
        }
        return true;
      },
    },
  );

  return { data: result ?? {}, base: mirror };
}

async function executeRestGet(path: string, context: ProviderContext): Promise<{ data: any; base: string }> {
  const mirrors = await getMirrors(context);
  const headers = await buildHeaders(context);

  const { mirror, result } = await fetchWithMirrors(
    mirrors,
    (base) => context.fetchJson<any>(`${base}${path}`, { headers }),
    {
      logger: context.logger,
      shouldRetry: (err) => {
        const msg = err instanceof Error ? err.message : String(err);
        const statusMatch = msg.match(/HTTP (\d+)/);
        if (statusMatch) {
          const status = Number(statusMatch[1]);
          return status >= 500 || status === 403;
        }
        return true;
      },
    },
  );

  return { data: result, base: mirror };
}

async function postUserRate(
  mediaRef: MediaRef,
  userRateFields: Record<string, unknown>,
  context: ProviderContext,
): Promise<void> {
  const token = await getAccessToken(context);
  if (!token) return;
  const targetId = getNumericExternalId(mediaRef, ["shikimori", "mal"], { allowBareId: true });
  if (!targetId) return;

  const base = await getBaseUrl(context);
  await context.fetch(`${base}/api/v2/user_rates`, {
    method: "POST",
    headers: {
      "User-Agent": USER_AGENT,
      Authorization: `Bearer ${token}`,
    },
    json: {
      user_rate: {
        target_id: targetId,
        target_type: "Anime",
        ...userRateFields,
      },
    },
  });
}

function cleanShikimoriText(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/\[(?:character|anime|manga|person|url)[^\]]*\](.*?)\[\/(?:character|anime|manga|person|url)\]/gi, "$1")
    .replace(/\[\/?(?:b|i|u|s|spoiler|quote|code|size|color)[^\]]*\]/gi, "")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

function resolveRestImageUrl(imageObj: any, base: string): string | null {
  const raw = imageObj?.original || imageObj?.preview || null;
  return typeof raw === "string" ? resolveUrl(base, raw) : null;
}

function parseMediaItem(obj: any, base: string): CatalogMediaItem | null {
  if (!obj || obj.id == null) return null;
  const id = String(obj.id);
  const malId = obj.malId != null ? String(obj.malId) : id;
  const name = String(obj.name || "");
  const russian = obj.russian ? String(obj.russian) : null;
  const rawPoster = obj.poster?.originalUrl || obj.poster?.mainUrl || obj.poster?.previewUrl || null;

  return {
    mediaRef: {
      id: `shikimori:${id}`,
      title: russian || name,
      externalIds: {
        shikimori: id,
        mal: malId,
      },
    },
    title: russian || name,
    originalTitle: name || undefined,
    posterUrl: typeof rawPoster === "string" ? resolveUrl(base, rawPoster) : null,
    score: parseFloatSafe(obj.score),
    year: parseYear(obj.airedOn?.year),
    totalEpisodes: parseIntSafe(obj.episodes),
  };
}

function parseMediaDetails(obj: any, base: string): CatalogMediaDetails {
  const id = String(obj.id);
  const malId = obj.malId != null ? String(obj.malId) : id;
  const name = String(obj.name || "");
  const russian = obj.russian ? String(obj.russian) : null;
  const rawPoster = obj.poster?.originalUrl || obj.poster?.mainUrl || obj.poster?.previewUrl || null;
  const poster = typeof rawPoster === "string" ? resolveUrl(base, rawPoster) : null;

  return {
    mediaRef: {
      id: `shikimori:${id}`,
      title: russian || name,
      externalIds: {
        shikimori: id,
        mal: malId,
      },
    },
    title: russian || name,
    originalTitle: name || undefined,
    description: cleanShikimoriText(obj.description ? String(obj.description) : null),
    posterUrl: poster,
    bannerUrl: poster,
    score: parseFloatSafe(obj.score),
    year: parseYear(obj.airedOn?.year),
    episodesCount: parseIntSafe(obj.episodes),
    genres: Array.isArray(obj.genres)
      ? obj.genres.map((g: any) => String(g.russian || g.name || "")).filter(Boolean)
      : [],
    studios: Array.isArray(obj.studios)
      ? obj.studios.map((s: any) => String(s.name || "")).filter(Boolean)
      : [],
    status: obj.status ? String(obj.status) : null,
  };
}

function sanitizeGraphQLString(str: string): string {
  return str
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/[\r\n\t]+/g, " ")
    .trim();
}

const SHIKI_STATUS_TO_USER: Record<string, UserMediaStatus> = {
  watching: "WATCHING",
  planned: "PLANNED",
  completed: "COMPLETED",
  on_hold: "ON_HOLD",
  dropped: "DROPPED",
  rewatching: "WATCHING",
};

const USER_STATUS_TO_SHIKI: Record<UserMediaStatus, string> = {
  WATCHING: "watching",
  PLANNED: "planned",
  COMPLETED: "completed",
  ON_HOLD: "on_hold",
  DROPPED: "dropped",
};

const ORDER_OPTIONS = ["popularity", "ranked", "aired_on", "episodes", "name"] as const;
const STATUS_OPTIONS = ["all", "ongoing", "released", "anons"] as const;
const KIND_OPTIONS = ["all", "tv", "movie", "ova", "ona", "special"] as const;

const SHIKIMORI_RATING_TIERS: Record<string, { safe: string; withRx: string }> = {
  g: { safe: "g,pg", withRx: "g,pg" },
  pg_13: { safe: "g,pg,pg_13", withRx: "g,pg,pg_13" },
  r: { safe: "g,pg,pg_13,r", withRx: "g,pg,pg_13,r" },
  r_plus: { safe: "g,pg,pg_13,r,r_plus", withRx: "g,pg,pg_13,r,r_plus,rx" },
};

function isEnglishLocale(context?: ProviderContext): boolean {
  return context?.locale?.toLowerCase().startsWith("en") === true;
}

export default defineProvider({
  async test(context) {
    return runTest(async () => {
      const result = await this.getSearch!("Horimiya", 1, 1, context);
      return {
        ok: true,
        message: `Shikimori API активен. Найдено результатов: ${result.items.length}`,
      };
    });
  },

  async probeStatus(context) {
    return runProbe(async () => {
      const { base } = await executeGraphQL("{ animes(limit: 1) { id } }", context);
      return {
        ok: true,
        status: "OK",
        details: { mirror: base },
      };
    });
  },

  async executeAction(actionId, context) {
    if (actionId === "ping") {
      const { base } = await executeGraphQL("{ animes(limit: 1) { id } }", context);
      return `Shikimori mirror reachable: ${base}`;
    }
    throw new Error(`Unsupported action: ${actionId}`);
  },

  async getContentPolicy(context) {
    const en = isEnglishLocale(context);
    return {
      supportsAgeRating: true,
      ratingTiers: [
        { id: "g", label: en ? "G (All ages)" : "G (0+)", allowsAdultToggle: false },
        { id: "pg_13", label: "PG-13 (13+)", allowsAdultToggle: false },
        { id: "r", label: "R-17 (17+)", allowsAdultToggle: false },
        { id: "r_plus", label: "R+ (18+)", allowsAdultToggle: true },
      ],
      supportsAdultToggle: true,
    };
  },

  async getFilters(context): Promise<FilterGroup[]> {
    const en = isEnglishLocale(context);

    return [
      {
        name: en ? "Catalog" : "Каталог",
        isAvailable: true,
        filters: [
          {
            type: "select",
            id: "order",
            name: en ? "Sort" : "Сортировка",
            options: [...ORDER_OPTIONS],
            optionLabels: en
              ? { popularity: "Popularity", ranked: "Score", aired_on: "Release date", episodes: "Episodes", name: "Title" }
              : { popularity: "Популярность", ranked: "Рейтинг", aired_on: "Дата выхода", episodes: "Эпизоды", name: "Название" },
            defaultIndex: 0,
            isAvailable: true,
          },
          {
            type: "select",
            id: "status",
            name: en ? "Status" : "Статус",
            options: [...STATUS_OPTIONS],
            optionLabels: en
              ? { all: "All", ongoing: "Ongoing", released: "Released", anons: "Announced" }
              : { all: "Все", ongoing: "Онгоинг", released: "Вышел", anons: "Анонс" },
            defaultIndex: 0,
            isAvailable: true,
          },
          {
            type: "select",
            id: "kind",
            name: en ? "Format" : "Тип",
            options: [...KIND_OPTIONS],
            optionLabels: en
              ? { all: "All", tv: "TV Series", movie: "Movie", ova: "OVA", ona: "ONA", special: "Special" }
              : { all: "Все", tv: "TV Сериал", movie: "Фильм", ova: "OVA", ona: "ONA", special: "Спешл" },
            defaultIndex: 0,
            isAvailable: true,
          },
        ],
      },
    ];
  },

  async getSearch(query, page, pageSize, context, filters) {
    const cleanQuery = query.trim();
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeSize = Math.max(1, Math.min(50, Math.floor(Number(pageSize) || 20)));

    const args: string[] = [`page: ${safePage}`, `limit: ${safeSize}`];
    if (cleanQuery.length > 0) {
      args.push(`search: "${sanitizeGraphQLString(cleanQuery)}"`);
    }

    const rawOrder =
      typeof filters?.order === "string" && (ORDER_OPTIONS as readonly string[]).includes(filters.order)
        ? filters.order
        : "popularity";
    args.push(`order: ${rawOrder}`);

    if (
      typeof filters?.status === "string" &&
      filters.status !== "all" &&
      (STATUS_OPTIONS as readonly string[]).includes(filters.status)
    ) {
      args.push(`status: "${filters.status}"`);
    }
    if (
      typeof filters?.kind === "string" &&
      filters.kind !== "all" &&
      (KIND_OPTIONS as readonly string[]).includes(filters.kind)
    ) {
      args.push(`kind: "${filters.kind}"`);
    }

    const rawRating =
      typeof filters?.maxRating === "string"
        ? filters.maxRating
        : typeof filters?.rating === "string"
          ? filters.rating
          : undefined;
    const allowAdult = filters?.allowAdult === "true" || filters?.censored === "false";
    const explicitCensored = filters?.censored === "true" ? true : filters?.censored === "false" ? false : undefined;

    if (rawRating && SHIKIMORI_RATING_TIERS[rawRating]) {
      const tier = SHIKIMORI_RATING_TIERS[rawRating];
      const includeRx = rawRating === "r_plus" && allowAdult;
      args.push(`rating: "${includeRx ? tier.withRx : tier.safe}"`);
      args.push(`censored: ${!includeRx}`);
    } else if (filters?.allowAdult !== undefined || explicitCensored !== undefined) {
      args.push(`censored: ${!allowAdult}`);
    }

    const graphQuery = `{
      animes(${args.join(", ")}) {
        id malId name russian score episodes airedOn { year } poster { originalUrl previewUrl }
      }
    }`;

    const { data, base } = await executeGraphQL(graphQuery, context);
    const items = (data?.animes ?? [])
      .map((a: any) => parseMediaItem(a, base))
      .filter((x: CatalogMediaItem | null): x is CatalogMediaItem => x !== null);

    return {
      items,
      hasNextPage: items.length >= safeSize,
    };
  },

  async getDetails(mediaRef, context) {
    const targetId = getNumericExternalId(mediaRef, ["shikimori", "mal"], { allowBareId: true });
    if (!targetId) {
      throw new Error(`Invalid Shikimori media ID: ${mediaRef.id}`);
    }

    const graphQuery = `{
      animes(ids: "${targetId}") {
        id malId name russian kind status score episodes episodesAired rating description
        airedOn { year }
        poster { originalUrl previewUrl }
        genres { name russian }
        studios { name }
      }
    }`;

    const { data, base } = await executeGraphQL(graphQuery, context);
    const animeObj = data?.animes?.[0];
    if (!animeObj) {
      throw new Error(`Anime not found for id: ${targetId}`);
    }

    return parseMediaDetails(animeObj, base);
  },

  async getHomeSections(context): Promise<CatalogSection[]> {
    const graphQuery = `{
      trending: animes(order: popularity, status: "ongoing", limit: 20) {
        id malId name russian score episodes airedOn { year } poster { originalUrl }
      }
      popular: animes(order: popularity, limit: 20) {
        id malId name russian score episodes airedOn { year } poster { originalUrl }
      }
      latest: animes(order: aired_on, limit: 20) {
        id malId name russian score episodes airedOn { year } poster { originalUrl }
      }
    }`;

    const { data, base } = await executeGraphQL(graphQuery, context);
    const mapList = (list: unknown): CatalogMediaItem[] =>
      Array.isArray(list)
        ? list
            .map((a: any) => parseMediaItem(a, base))
            .filter((x: CatalogMediaItem | null): x is CatalogMediaItem => x !== null)
        : [];

    return [
      { title: "В тренде", items: mapList(data.trending) },
      { title: "Популярное", items: mapList(data.popular) },
      { title: "Новинки", items: mapList(data.latest) },
    ];
  },

  async getRelated(mediaRef, context): Promise<CatalogMediaItem[]> {
    const targetId = getNumericExternalId(mediaRef, ["shikimori", "mal"], { allowBareId: true });
    if (!targetId) return [];

    const graphQuery = `{
      animes(ids: "${targetId}") {
        related {
          anime {
            id malId name russian score episodes airedOn { year } poster { originalUrl }
          }
        }
      }
    }`;

    const { data, base } = await executeGraphQL(graphQuery, context);
    const relatedList = data.animes?.[0]?.related ?? [];

    return relatedList
      .map((edge: any) => (edge?.anime ? parseMediaItem(edge.anime, base) : null))
      .filter((x: CatalogMediaItem | null): x is CatalogMediaItem => x !== null);
  },

  async onEpisodeWatched(mediaRef, episode, context) {
    await postUserRate(mediaRef, { episodes: episode }, context);
  },

  async syncStatus(mediaRef, status, context) {
    await postUserRate(mediaRef, { status: USER_STATUS_TO_SHIKI[status] ?? "watching" }, context);
  },

  async getUserMediaStatus(mediaRef, context) {
    const token = await getAccessToken(context);
    if (!token) return null;
    const targetId = getNumericExternalId(mediaRef, ["shikimori", "mal"], { allowBareId: true });
    if (!targetId) return null;

    const { data } = await executeRestGet(`/api/v2/user_rates?target_id=${targetId}&target_type=Anime`, context);
    const rate = Array.isArray(data) ? data[0] : null;
    if (!rate) return null;

    const statusKey = typeof rate.status === "string" ? rate.status.toLowerCase() : "";
    const parsedScore = parseFloatSafe(rate.score);
    return {
      status: SHIKI_STATUS_TO_USER[statusKey] ?? "PLANNED",
      progress: parseIntSafe(rate.episodes) ?? 0,
      score: parsedScore && parsedScore > 0 ? parsedScore : null,
      rewatches: parseIntSafe(rate.rewatches),
    };
  },

  async updateUserMediaEntry(mediaRef, entry, context) {
    await postUserRate(
      mediaRef,
      {
        status: USER_STATUS_TO_SHIKI[entry.status] ?? "watching",
        episodes: entry.progress ?? 0,
        ...(entry.score != null ? { score: entry.score } : {}),
        ...(entry.rewatches != null ? { rewatches: entry.rewatches } : {}),
      },
      context,
    );
  },

  async pullUserLibrary(status, page, context) {
    const token = await getAccessToken(context);
    if (!token) return { items: [], hasNextPage: false };
    const statusParam = status ? `&status=${USER_STATUS_TO_SHIKI[status] ?? "watching"}` : "";
    const { data } = await executeRestGet(
      `/api/v2/user_rates?target_type=Anime&page=${Math.max(1, page)}&limit=50${statusParam}`,
      context,
    );
    const list = Array.isArray(data) ? data : [];
    return {
      items: list.map((rate: any) => {
        const parsedScore = parseFloatSafe(rate.score);
        return {
          mediaRef: { id: String(rate.target_id), externalIds: { shikimori: String(rate.target_id) } },
          title: String(rate.target_id),
          entry: {
            status: SHIKI_STATUS_TO_USER[String(rate.status ?? "").toLowerCase()] ?? "PLANNED",
            progress: parseIntSafe(rate.episodes) ?? 0,
            score: parsedScore && parsedScore > 0 ? parsedScore : null,
            rewatches: parseIntSafe(rate.rewatches),
          },
        };
      }),
      hasNextPage: list.length >= 50,
    };
  },

  async getPoster(mediaRef, context) {
    const details = await this.getDetails!(mediaRef, context);
    return details.posterUrl ?? null;
  },

  async getCharacter(id, context): Promise<CatalogCharacterDetails | null> {
    const { data, base } = await executeRestGet(`/api/characters/${id}`, context);
    if (!data || data.id == null) return null;

    return {
      id: String(data.id),
      name: String(data.name || ""),
      russian: data.russian ? String(data.russian) : null,
      imageUrl: resolveRestImageUrl(data.image, base),
      altName: data.altname ? String(data.altname) : null,
      japanese: data.japanese ? String(data.japanese) : null,
      description: cleanShikimoriText(data.description ? String(data.description) : null),
      animes: Array.isArray(data.animes)
        ? data.animes.map((a: any) => ({
            id: String(a.id),
            name: String(a.name || ""),
            russian: a.russian ? String(a.russian) : null,
            posterUrl: resolveRestImageUrl(a.image, base),
            role: Array.isArray(a.roles) && a.roles.length > 0 ? String(a.roles[0]) : a.role ? String(a.role) : null,
          }))
        : [],
      seiyuu: Array.isArray(data.seyu)
        ? data.seyu.map((s: any) => ({
            id: String(s.id),
            name: String(s.name || ""),
            russian: s.russian ? String(s.russian) : null,
            imageUrl: resolveRestImageUrl(s.image, base),
          }))
        : [],
    };
  },

  async getPerson(id, context): Promise<CatalogPersonDetails | null> {
    const { data, base } = await executeRestGet(`/api/people/${id}`, context);
    if (!data || data.id == null) return null;

    const birthOn = data.birth_on;
    const birthDate =
      birthOn?.year != null && birthOn?.month != null && birthOn?.day != null
        ? `${String(birthOn.day).padStart(2, "0")}.${String(birthOn.month).padStart(2, "0")}.${birthOn.year}`
        : null;

    const voiceRoles = Array.isArray(data.roles)
      ? data.roles.flatMap((r: any) => {
          const character = r?.characters?.[0];
          const anime = r?.animes?.[0];
          if (!character || !anime) return [];
          return [
            {
              characterId: Number(character.id),
              characterName: String(character.name || ""),
              characterRussian: character.russian ? String(character.russian) : null,
              characterImageUrl: resolveRestImageUrl(character.image, base),
              animeId: Number(anime.id),
              animeName: String(anime.name || ""),
              animeRussian: anime.russian ? String(anime.russian) : null,
              animePosterUrl: resolveRestImageUrl(anime.image, base),
            },
          ];
        })
      : [];

    const works = Array.isArray(data.works)
      ? data.works.flatMap((w: any) => {
          const anime = w?.anime;
          if (!anime) return [];
          return [
            {
              animeId: Number(anime.id),
              animeName: String(anime.name || ""),
              animeRussian: anime.russian ? String(anime.russian) : null,
              animePosterUrl: resolveRestImageUrl(anime.image, base),
              role: w.role ? String(w.role) : null,
            },
          ];
        })
      : [];

    return {
      id: String(data.id),
      name: String(data.name || ""),
      russian: data.russian ? String(data.russian) : null,
      imageUrl: resolveRestImageUrl(data.image, base),
      japanese: data.japanese ? String(data.japanese) : null,
      jobTitle: data.job_title ? String(data.job_title) : null,
      birthDate,
      voiceRoles,
      works,
    };
  },

  async getManga(id, context): Promise<CatalogMangaDetails | null> {
    const { data, base } = await executeRestGet(`/api/mangas/${id}`, context);
    if (!data || data.id == null) return null;

    let relatedAnime: CatalogMangaDetails["relatedAnime"] = [];
    try {
      const { data: related } = await executeRestGet(`/api/mangas/${id}/related`, context);
      if (Array.isArray(related)) {
        relatedAnime = related
          .filter((item: any) => item?.anime != null)
          .map((item: any) => ({
            relation: item.relation_russian
              ? String(item.relation_russian)
              : item.relation
                ? String(item.relation)
                : null,
            anime: parseMediaItem(
              {
                ...item.anime,
                poster: {
                  originalUrl: resolveRestImageUrl(item.anime.image, base),
                },
              },
              base,
            ),
          }));
      }
    } catch {
      relatedAnime = [];
    }

    const rawUrl = typeof data.url === "string" ? data.url : "";
    return {
      id: String(data.id),
      name: String(data.name || ""),
      russian: data.russian ? String(data.russian) : null,
      imageUrl: resolveRestImageUrl(data.image, base),
      kind: data.kind ? String(data.kind) : null,
      status: data.status ? String(data.status) : null,
      volumes: parseIntSafe(data.volumes),
      chapters: parseIntSafe(data.chapters),
      score: parseFloatSafe(data.score),
      description: cleanShikimoriText(data.description ? String(data.description) : null),
      externalUrl: resolveUrl(base, rawUrl) ?? "",
      relatedAnime,
    };
  },

  async getAccountProfile(context) {
    const token = await getAccessToken(context);
    if (!token) {
      return { isAuthenticated: false };
    }
    try {
      const { data, base } = await executeRestGet("/api/users/whoami", context);
      if (!data || !data.nickname) {
        return { isAuthenticated: false, statusText: "Токен недействителен" };
      }
      const avatar =
        (typeof data.avatar === "string" ? data.avatar : null) ||
        (typeof data.image?.x160 === "string" ? data.image.x160 : null);
      return {
        isAuthenticated: true,
        username: String(data.nickname),
        displayName: String(data.nickname),
        avatarUrl: resolveUrl(base, avatar),
        statusText: "Подключён",
        method: "API_TOKEN",
        profileUrl: typeof data.url === "string" ? resolveUrl(base, data.url) : null,
      };
    } catch {
      return { isAuthenticated: false, statusText: "Не удалось проверить токен" };
    }
  },

  async authenticate(method, payload, context) {
    const token = (payload.token || payload.params?.access_token || payload.code || "").trim();
    if (!token) {
      throw new Error("Укажите токен доступа Shikimori");
    }
    await context.setSetting("access_token", token);
    const { data, base } = await executeRestGet("/api/users/whoami", context);
    if (!data || !data.nickname) {
      await context.setSetting("access_token", "");
      throw new Error("Недействительный токен Shikimori");
    }
    const avatar =
      (typeof data.avatar === "string" ? data.avatar : null) ||
      (typeof data.image?.x160 === "string" ? data.image.x160 : null);
    return {
      isAuthenticated: true,
      username: String(data.nickname),
      displayName: String(data.nickname),
      avatarUrl: resolveUrl(base, avatar),
      statusText: "Подключён",
      method,
      profileUrl: typeof data.url === "string" ? resolveUrl(base, data.url) : null,
    };
  },

  async logout(context) {
    await context.setSetting("access_token", "");
  },
});
