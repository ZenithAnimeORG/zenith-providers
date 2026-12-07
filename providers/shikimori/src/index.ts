import { defineProvider } from "@zenith/sdk/provider";
import { loadHtml } from "@zenith/sdk/dom";
import type {
  CatalogCharacterDetails,
  CatalogMangaDetails,
  CatalogMediaDetails,
  CatalogMediaItem,
  CatalogPersonDetails,
  CatalogSearchResult,
  CatalogSection,
  FilterGroup,
  MediaRef,
  ProviderContext,
  UserMediaStatus,
} from "@zenith/sdk";
import "@zenith/sdk/dispatcher";
import { buildMirrorList, normalizeBaseUrl, resolveUrl } from "../../../shared/http.js";
import { runProbe, runTest } from "../../../shared/probe.js";

const DEFAULT_MIRRORS = [
  "https://shikimori.one",
  "https://shikimori.io",
  "https://shikimori.me",
] as const;

const USER_AGENT = "Zenith-App/1.1.0";

export async function getProviderMode(context: ProviderContext): Promise<"API" | "SCRAPING"> {
  const mode = (await context.getSetting("providerMode"))?.trim();
  return mode === "SCRAPING" ? "SCRAPING" : "API";
}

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
  return token && token.length > 0 ? token : null;
}

async function executeGraphQL(query: string, context: ProviderContext): Promise<{ data: any; base: string }> {
  const mirrors = await getMirrors(context);
  const token = await getAccessToken(context);
  const headers: Record<string, string> = {
    "User-Agent": USER_AGENT,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  let lastError = "";
  for (const base of mirrors) {
    try {
      const response = await context.fetch(`${base}/api/graphql`, {
        method: "POST",
        headers,
        body: JSON.stringify({ query }),
      });

      if (!response) {
        if (!lastError) lastError = `Empty response from ${base}`;
        continue;
      }

      if (!response.ok) {
        lastError = `Shikimori GraphQL HTTP error ${response.status}: ${response.statusText}`;
        if (response.status >= 500 || response.status === 403 || response.status === 404) {
          continue;
        }
        throw new Error(lastError);
      }

      const parsed = await response.json();
      if (parsed?.errors && Array.isArray(parsed.errors) && parsed.errors.length > 0) {
        throw new Error(`Shikimori GraphQL error: ${JSON.stringify(parsed.errors)}`);
      }
      return { data: parsed?.data ?? {}, base };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!lastError || msg.startsWith("Shikimori GraphQL error:")) {
        lastError = msg;
      }
      if (msg.startsWith("Shikimori GraphQL error:")) {
        throw err;
      }
    }
  }

  throw new Error(lastError || "All Shikimori mirrors failed");
}

async function executeRestGet(path: string, context: ProviderContext): Promise<{ data: any; base: string }> {
  const mirrors = await getMirrors(context);
  const token = await getAccessToken(context);
  const headers: Record<string, string> = {
    "User-Agent": USER_AGENT,
    Accept: "application/json",
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  let lastError = "No mirrors configured";
  for (const base of mirrors) {
    try {
      const response = await context.fetch(`${base}${path}`, {
        method: "GET",
        headers,
      });
      if (!response.ok) {
        lastError = `Shikimori REST HTTP error ${response.status}: ${response.statusText}`;
        if (response.status >= 500 || response.status === 403) {
          continue;
        }
        throw new Error(lastError);
      }
      return { data: await response.json(), base };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(lastError);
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
  const score = obj.score != null && !Number.isNaN(Number(obj.score)) ? Number(obj.score) : null;
  const episodes = obj.episodes != null ? Number(obj.episodes) : null;
  const year = obj.airedOn?.year != null ? Number(obj.airedOn.year) : null;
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
    posterUrl: poster,
    score,
    year,
    totalEpisodes: episodes,
  };
}

function parseMediaDetails(obj: any, base: string): CatalogMediaDetails {
  const id = String(obj.id);
  const malId = obj.malId != null ? String(obj.malId) : id;
  const name = String(obj.name || "");
  const russian = obj.russian ? String(obj.russian) : null;
  const description = cleanShikimoriText(obj.description ? String(obj.description) : null);
  const score = obj.score != null && !Number.isNaN(Number(obj.score)) ? Number(obj.score) : null;
  const episodes = obj.episodes != null ? Number(obj.episodes) : null;
  const year = obj.airedOn?.year != null ? Number(obj.airedOn.year) : null;
  const rawPoster = obj.poster?.originalUrl || obj.poster?.mainUrl || obj.poster?.previewUrl || null;
  const poster = typeof rawPoster === "string" ? resolveUrl(base, rawPoster) : null;
  const status = obj.status ? String(obj.status) : null;

  const genres = Array.isArray(obj.genres)
    ? obj.genres.map((g: any) => String(g.russian || g.name || "")).filter(Boolean)
    : [];
  const studios = Array.isArray(obj.studios)
    ? obj.studios.map((s: any) => String(s.name || "")).filter(Boolean)
    : [];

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
    description,
    posterUrl: poster,
    bannerUrl: poster,
    score,
    year,
    episodesCount: episodes,
    genres,
    studios,
    status,
  };
}

function sanitizeGraphQLString(str: string): string {
  return str
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/[\r\n\t]+/g, " ")
    .trim();
}

function extractTargetId(mediaRef: MediaRef): string {
  if (mediaRef.externalIds?.shikimori) {
    return String(mediaRef.externalIds.shikimori).replace(/[^a-zA-Z0-9_-]/g, "");
  }
  if (mediaRef.externalIds?.mal) {
    return String(mediaRef.externalIds.mal).replace(/[^a-zA-Z0-9_-]/g, "");
  }
  const idStr = String(mediaRef.id || "");
  const raw = idStr.includes(":") ? idStr.substring(idStr.lastIndexOf(":") + 1) : idStr;
  return raw.replace(/[^a-zA-Z0-9_-]/g, "");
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
    const mode = await getProviderMode(context);
    const en = isEnglishLocale(context);
    if (mode === "SCRAPING") {
      return {
        supportsAgeRating: false,
        ratingTiers: [],
        supportsAdultToggle: false,
        unsupportedReason: en
          ? "Age rating and 18+ filters are unavailable in Shikimori Scraping mode. Switch to API mode in provider settings."
          : "Фильтр возрастного рейтинга и 18+ недоступен в режиме скрапинга Shikimori. Переключите режим на API в настройках провайдера.",
      };
    }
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
    const mode = await getProviderMode(context);
    const en = isEnglishLocale(context);
    const scrapingUnavailable = mode === "SCRAPING";
    const unavailableReason = scrapingUnavailable
      ? en
        ? "Catalog filters are unavailable in Shikimori Scraping mode. Switch to API mode."
        : "Фильтры каталога недоступны в режиме скрапинга Shikimori. Переключите режим на API."
      : undefined;

    return [
      {
        name: en ? "Catalog" : "Каталог",
        isAvailable: !scrapingUnavailable,
        unavailableReason,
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
            isAvailable: !scrapingUnavailable,
            unavailableReason,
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
            isAvailable: !scrapingUnavailable,
            unavailableReason,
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
            isAvailable: !scrapingUnavailable,
            unavailableReason,
          },
        ],
      },
    ];
  },

  async getSearch(query, page, pageSize, context, filters) {
    const cleanQuery = query.trim();
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeSize = Math.max(1, Math.min(50, Math.floor(Number(pageSize) || 20)));

    const mode = await getProviderMode(context);
    if (mode === "SCRAPING") {
      const base = await getBaseUrl(context);
      try {
        const searchUrl = `${base}/animes?search=${encodeURIComponent(cleanQuery)}&page=${safePage}`;
        const res = await context.fetch(searchUrl, {
          headers: { "User-Agent": USER_AGENT },
        });
        if (res.ok) {
          const html = await res.text();
          const $ = loadHtml(html);
          const scrapedItems: CatalogMediaItem[] = [];
          const seenIds = new Set<string>();
          $("article.c-anime, .cc-entries article, .c-column").each((_, el) => {
            const link = $(el).find("a[href*='/animes/']").first();
            const href = link.attr("href") || $(el).attr("href") || "";
            const idMatch = href.match(/\/animes\/([0-9a-zA-Z_-]+)/);
            const title = $(el).find(".title, .name, .headline").text().trim() || link.attr("title") || "";
            const poster = $(el).find("img").attr("src") || $(el).find("img").attr("data-src") || "";
            if (idMatch && title && !seenIds.has(idMatch[1])) {
              seenIds.add(idMatch[1]);
              const rawId = idMatch[1].replace(/^[a-z]/i, "").split("-")[0];
              scrapedItems.push({
                mediaRef: {
                  id: `shikimori:${rawId}`,
                  title,
                  externalIds: { shikimori: rawId, mal: rawId },
                },
                title,
                posterUrl: resolveUrl(base, poster),
              });
            }
          });
          if (scrapedItems.length > 0) {
            return {
              items: scrapedItems.slice(0, safeSize),
              hasNextPage: scrapedItems.length > safeSize,
            };
          }
        }
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        context.logger?.warn?.(`Shikimori scraping fallback: ${msg}`);
      }
    }

    const args: string[] = [`page: ${safePage}`, `limit: ${safeSize}`];
    if (cleanQuery.length > 0) {
      args.push(`search: "${sanitizeGraphQLString(cleanQuery)}"`);
    }

    const rawOrder = typeof filters?.order === "string" && (ORDER_OPTIONS as readonly string[]).includes(filters.order)
      ? filters.order
      : "popularity";
    args.push(`order: ${rawOrder}`);

    if (typeof filters?.status === "string" && filters.status !== "all" && (STATUS_OPTIONS as readonly string[]).includes(filters.status)) {
      args.push(`status: "${filters.status}"`);
    }
    if (typeof filters?.kind === "string" && filters.kind !== "all" && (KIND_OPTIONS as readonly string[]).includes(filters.kind)) {
      args.push(`kind: "${filters.kind}"`);
    }

    const rawRating = typeof filters?.maxRating === "string"
      ? filters.maxRating
      : typeof filters?.rating === "string"
        ? filters.rating
        : undefined;
    const allowAdult = filters?.allowAdult === true || filters?.censored === false;
    const explicitCensored = typeof filters?.censored === "boolean" ? filters.censored : undefined;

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
    const animes = data?.animes ?? [];
    const items = animes
      .map((a: any) => parseMediaItem(a, base))
      .filter((x: CatalogMediaItem | null): x is CatalogMediaItem => x !== null);

    return {
      items,
      hasNextPage: items.length >= safeSize,
    };
  },

  async getDetails(mediaRef, context) {
    const targetId = extractTargetId(mediaRef);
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

    const trending = (data.trending ?? [])
      .map((a: any) => parseMediaItem(a, base))
      .filter((x: CatalogMediaItem | null): x is CatalogMediaItem => x !== null);
    const popular = (data.popular ?? [])
      .map((a: any) => parseMediaItem(a, base))
      .filter((x: CatalogMediaItem | null): x is CatalogMediaItem => x !== null);
    const latest = (data.latest ?? [])
      .map((a: any) => parseMediaItem(a, base))
      .filter((x: CatalogMediaItem | null): x is CatalogMediaItem => x !== null);

    return [
      { title: "В тренде", items: trending },
      { title: "Популярное", items: popular },
      { title: "Новинки", items: latest },
    ];
  },

  async getPopular(page, pageSize, context): Promise<CatalogMediaItem[]> {
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeSize = Math.max(1, Math.min(50, Math.floor(Number(pageSize) || 20)));
    const graphQuery = `{
      animes(order: popularity, page: ${safePage}, limit: ${safeSize}) {
        id malId name russian score episodes airedOn { year } poster { originalUrl }
      }
    }`;
    const { data, base } = await executeGraphQL(graphQuery, context);
    return (data.animes ?? [])
      .map((a: any) => parseMediaItem(a, base))
      .filter((x: CatalogMediaItem | null): x is CatalogMediaItem => x !== null);
  },

  async getLatest(page, pageSize, context): Promise<CatalogMediaItem[]> {
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeSize = Math.max(1, Math.min(50, Math.floor(Number(pageSize) || 20)));
    const graphQuery = `{
      animes(order: aired_on, page: ${safePage}, limit: ${safeSize}) {
        id malId name russian score episodes airedOn { year } poster { originalUrl }
      }
    }`;
    const { data, base } = await executeGraphQL(graphQuery, context);
    return (data.animes ?? [])
      .map((a: any) => parseMediaItem(a, base))
      .filter((x: CatalogMediaItem | null): x is CatalogMediaItem => x !== null);
  },

  async getRelated(mediaRef, context): Promise<CatalogMediaItem[]> {
    const targetId = extractTargetId(mediaRef);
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
    const token = await getAccessToken(context);
    if (!token) return;
    const base = await getBaseUrl(context);
    const targetId = Number.parseInt(extractTargetId(mediaRef), 10);
    if (Number.isNaN(targetId)) return;

    await context.fetch(`${base}/api/v2/user_rates`, {
      method: "POST",
      headers: {
        "User-Agent": USER_AGENT,
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        user_rate: {
          target_id: targetId,
          target_type: "Anime",
          episodes: episode,
        },
      }),
    });
  },

  async syncStatus(mediaRef, status, context) {
    const token = await getAccessToken(context);
    if (!token) return;
    const base = await getBaseUrl(context);
    const targetId = Number.parseInt(extractTargetId(mediaRef), 10);
    if (Number.isNaN(targetId)) return;

    await context.fetch(`${base}/api/v2/user_rates`, {
      method: "POST",
      headers: {
        "User-Agent": USER_AGENT,
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        user_rate: {
          target_id: targetId,
          target_type: "Anime",
          status: USER_STATUS_TO_SHIKI[status] ?? "watching",
        },
      }),
    });
  },

  async getUserMediaStatus(mediaRef, context): Promise<UserMediaStatus> {
    const token = await getAccessToken(context);
    if (!token) return "PLANNED";
    const targetId = Number.parseInt(extractTargetId(mediaRef), 10);
    if (Number.isNaN(targetId)) return "PLANNED";

    try {
      const { data } = await executeRestGet(`/api/v2/user_rates?target_id=${targetId}&target_type=Anime`, context);
      const rate = Array.isArray(data) ? data[0] : null;
      const statusKey = typeof rate?.status === "string" ? rate.status.toLowerCase() : "";
      return SHIKI_STATUS_TO_USER[statusKey] ?? "PLANNED";
    } catch {
      return "PLANNED";
    }
  },

  async updateUserMediaStatus(mediaRef, status, progress, context) {
    const token = await getAccessToken(context);
    if (!token) return;
    const base = await getBaseUrl(context);
    const targetId = Number.parseInt(extractTargetId(mediaRef), 10);
    if (Number.isNaN(targetId)) return;

    const shikiStatus = USER_STATUS_TO_SHIKI[status as UserMediaStatus] ?? "watching";
    await context.fetch(`${base}/api/v2/user_rates`, {
      method: "POST",
      headers: {
        "User-Agent": USER_AGENT,
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        user_rate: {
          target_id: targetId,
          target_type: "Anime",
          status: shikiStatus,
          episodes: progress,
        },
      }),
    });
  },

  async getPoster(mediaRef, context) {
    const details = await this.getDetails!(mediaRef, context);
    return details.posterUrl ?? null;
  },

  async getCharacter(id, context): Promise<CatalogCharacterDetails | null> {
    const { data, base } = await executeRestGet(`/api/characters/${id}`, context);
    if (!data || data.id == null) return null;

    return {
      id: Number(data.id),
      name: String(data.name || ""),
      russian: data.russian ? String(data.russian) : null,
      imageUrl: resolveRestImageUrl(data.image, base),
      altName: data.altname ? String(data.altname) : null,
      japanese: data.japanese ? String(data.japanese) : null,
      description: cleanShikimoriText(data.description ? String(data.description) : null),
      animes: Array.isArray(data.animes)
        ? data.animes.map((a: any) => ({
            id: Number(a.id),
            name: String(a.name || ""),
            russian: a.russian ? String(a.russian) : null,
            posterUrl: resolveRestImageUrl(a.image, base),
            role: Array.isArray(a.roles) && a.roles.length > 0 ? String(a.roles[0]) : a.role ? String(a.role) : null,
          }))
        : [],
      seiyuu: Array.isArray(data.seyu)
        ? data.seyu.map((s: any) => ({
            id: Number(s.id),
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
      id: Number(data.id),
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
            relation: item.relation_russian ? String(item.relation_russian) : item.relation ? String(item.relation) : null,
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
    const externalUrl = resolveUrl(base, rawUrl) ?? "";
    const parsedScore = data.score != null ? Number(data.score) : null;

    return {
      id: Number(data.id),
      name: String(data.name || ""),
      russian: data.russian ? String(data.russian) : null,
      imageUrl: resolveRestImageUrl(data.image, base),
      kind: data.kind ? String(data.kind) : null,
      status: data.status ? String(data.status) : null,
      volumes: data.volumes != null ? Number(data.volumes) : null,
      chapters: data.chapters != null ? Number(data.chapters) : null,
      score: parsedScore != null && !Number.isNaN(parsedScore) ? parsedScore : null,
      description: cleanShikimoriText(data.description ? String(data.description) : null),
      externalUrl,
      relatedAnime,
    };
  },
});
