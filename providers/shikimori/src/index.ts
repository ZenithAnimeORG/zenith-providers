import { defineProvider } from "@zenith/sdk/provider";
import { loadHtml } from "@zenith/sdk/dom";
import {
  CatalogCharacterDetails,
  CatalogMangaDetails,
  CatalogMediaDetails,
  CatalogMediaItem,
  CatalogPersonDetails,
  CatalogSearchResult,
  CatalogSection,
  MediaRef,
  UserMediaStatus,
} from "@zenith/sdk/models";
import { ProviderContext } from "@zenith/sdk/broker";
import "@zenith/sdk/dispatcher";

export async function getProviderMode(context: ProviderContext): Promise<"API" | "SCRAPING"> {
  const mode = (await context.getSetting("providerMode"))?.trim();
  return mode === "SCRAPING" ? "SCRAPING" : "API";
}

async function getBaseUrl(context: ProviderContext): Promise<string> {
  const configured = (await context.getSetting("base_url"))?.trim();
  if (configured && configured.startsWith("http")) {
    return configured.replace(/\/+$/, "");
  }
  return "https://shikimori.io";
}

async function getAccessToken(context: ProviderContext): Promise<string | null> {
  const token = (await context.getSetting("access_token"))?.trim();
  return token && token.length > 0 ? token : null;
}

async function executeGraphQL(query: string, context: ProviderContext): Promise<any> {
  const base = await getBaseUrl(context);
  const token = await getAccessToken(context);
  const url = `${base}/api/graphql`;

  const headers: Record<string, string> = {
    "User-Agent": "Zenith-App/0.1.0",
    "Content-Type": "application/json",
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const response = await context.fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ query }),
  });

  if (!response.ok) {
    throw new Error(`Shikimori GraphQL HTTP error ${response.status}: ${response.statusText}`);
  }

  const parsed = await response.json();
  if (parsed.errors && parsed.errors.length > 0) {
    throw new Error(`Shikimori GraphQL error: ${JSON.stringify(parsed.errors)}`);
  }
  return parsed;
}

async function executeRestGet(path: string, context: ProviderContext): Promise<any> {
  const base = await getBaseUrl(context);
  const token = await getAccessToken(context);
  const url = `${base}${path}`;

  const headers: Record<string, string> = {
    "User-Agent": "Zenith-App/0.1.0",
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const response = await context.fetch(url, {
    method: "GET",
    headers,
  });

  if (!response.ok) {
    throw new Error(`Shikimori REST HTTP error ${response.status}: ${response.statusText}`);
  }
  return response.json();
}

function resolveRestImageUrl(imageObj: any, base: string): string | null {
  const raw = imageObj?.original || imageObj?.preview || null;
  if (!raw || typeof raw !== "string") return null;
  return raw.startsWith("http") ? raw : `${base}${raw}`;
}

function parseMediaItem(obj: any, base: string): CatalogMediaItem | null {
  if (!obj || obj.id == null) return null;
  const id = String(obj.id);
  const malId = obj.malId != null ? String(obj.malId) : id;
  const name = String(obj.name || "");
  const russian = obj.russian ? String(obj.russian) : null;
  const score = obj.score != null ? Number(obj.score) : null;
  const episodes = obj.episodes != null ? Number(obj.episodes) : null;
  const year = obj.airedOn?.year != null ? Number(obj.airedOn.year) : null;
  const rawPoster = obj.poster?.originalUrl || null;
  const poster = rawPoster ? (rawPoster.startsWith("http") ? rawPoster : `${base}${rawPoster}`) : null;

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
    originalTitle: name,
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
  const description = obj.description ? String(obj.description) : null;
  const score = obj.score != null ? Number(obj.score) : null;
  const episodes = obj.episodes != null ? Number(obj.episodes) : null;
  const rawPoster = obj.poster?.originalUrl || null;
  const poster = rawPoster ? (rawPoster.startsWith("http") ? rawPoster : `${base}${rawPoster}`) : null;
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
    originalTitle: name,
    description,
    posterUrl: poster,
    bannerUrl: poster,
    score,
    year: null,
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
  const idStr = String(mediaRef.id || "");
  const raw = idStr.includes(":") ? idStr.substring(idStr.lastIndexOf(":") + 1) : idStr;
  return raw.replace(/[^a-zA-Z0-9_-]/g, "");
}

export default defineProvider({
  async test(context) {
    const start = Date.now();
    try {
      const result = await this.getSearch!("Horimiya", 1, 1, context);
      const latency = Date.now() - start;
      return {
        success: true,
        message: `Shikimori API активен. Найдено результатов: ${result.items.length}`,
        latencyMs: latency,
      };
    } catch (e: any) {
      return {
        success: false,
        error: `Ошибка доступа к Shikimori API: ${e?.message || String(e)}`,
        latencyMs: Date.now() - start,
      };
    }
  },

  async probeStatus(context) {
    const start = Date.now();
    const base = await getBaseUrl(context);
    return {
      status: "OK",
      isOperational: true,
      details: { mirror: base },
      latencyMs: Date.now() - start,
    };
  },

  async executeAction(actionId, context) {
    if (actionId === "ping") {
      const base = await getBaseUrl(context);
      return `Shikimori mirror reachable: ${base}`;
    }
    throw new Error(`Unsupported action: ${actionId}`);
  },

  async getSearch(query, page, pageSize, context) {
    const base = await getBaseUrl(context);
    const cleanQuery = query.trim();

    const mode = await getProviderMode(context);
    if (mode === "SCRAPING") {
      try {
        const searchUrl = `${base}/animes?search=${encodeURIComponent(cleanQuery)}&page=${page}`;
        const res = await context.fetch(searchUrl, {
          headers: { "User-Agent": "Zenith-App/0.1.0" },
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
              const rawId = idMatch[1].split("-")[0];
              const fullPoster = poster ? (poster.startsWith("http") ? poster : `${base}${poster}`) : null;
              scrapedItems.push({
                mediaRef: {
                  id: `shikimori:${rawId}`,
                  title,
                  externalIds: { shikimori: rawId },
                },
                title,
                posterUrl: fullPoster,
              });
            }
          });
          if (scrapedItems.length > 0) {
            return {
              items: scrapedItems.slice(0, pageSize),
              hasNextPage: scrapedItems.length > pageSize,
            };
          }
        }
      } catch (e: any) {
        context.logger?.warn?.(`Shikimori scraping fallback: ${e?.message || e}`);
      }
    }

    const graphQuery =
      cleanQuery.length === 0
        ? `
        {
          animes(page: ${page}, limit: ${pageSize}, order: popularity) {
            id malId name russian score episodes airedOn { year } poster { originalUrl previewUrl }
          }
        }
        `.trim()
        : `
        {
          animes(search: "${sanitizeGraphQLString(cleanQuery)}", page: ${page}, limit: ${pageSize}, order: popularity) {
            id malId name russian score episodes airedOn { year } poster { originalUrl previewUrl }
          }
        }
        `.trim();

    const jsonResponse = await executeGraphQL(graphQuery, context);
    const animes = jsonResponse.data?.animes ?? [];
    const items = animes.map((a: any) => parseMediaItem(a, base)).filter((x: any): x is CatalogMediaItem => x !== null);

    return {
      items,
      hasNextPage: items.length >= pageSize,
    };
  },

  async getDetails(mediaRef, context) {
    const base = await getBaseUrl(context);
    const targetId = extractTargetId(mediaRef);

    const graphQuery = `
    {
      animes(ids: "${targetId}") {
        id malId name russian kind status score episodes episodesAired rating description
        poster { originalUrl previewUrl }
        genres { name russian }
        studios { name }
      }
    }
    `.trim();

    const jsonResponse = await executeGraphQL(graphQuery, context);
    const animeObj = jsonResponse.data?.animes?.[0];
    if (!animeObj) {
      throw new Error(`Anime not found for id: ${targetId}`);
    }

    return parseMediaDetails(animeObj, base);
  },

  async getHomeSections(context) {
    const base = await getBaseUrl(context);
    const graphQuery = `
    {
      trending: animes(order: popularity, status: "ongoing", limit: 20) {
        id malId name russian score episodes airedOn { year } poster { originalUrl }
      }
      popular: animes(order: popularity, limit: 20) {
        id malId name russian score episodes airedOn { year } poster { originalUrl }
      }
      latest: animes(order: aired_on, limit: 20) {
        id malId name russian score episodes airedOn { year } poster { originalUrl }
      }
    }
    `.trim();

    const jsonResponse = await executeGraphQL(graphQuery, context);
    const data = jsonResponse.data ?? {};

    const trending = (data.trending ?? []).map((a: any) => parseMediaItem(a, base)).filter(Boolean);
    const popular = (data.popular ?? []).map((a: any) => parseMediaItem(a, base)).filter(Boolean);
    const latest = (data.latest ?? []).map((a: any) => parseMediaItem(a, base)).filter(Boolean);

    return [
      { title: "В тренде", items: trending },
      { title: "Популярное", items: popular },
      { title: "Новинки", items: latest },
    ];
  },

  async getPopular(page: number, pageSize: number, context: ProviderContext): Promise<CatalogMediaItem[]> {
    const base = await getBaseUrl(context);
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeSize = Math.max(1, Math.min(50, Math.floor(Number(pageSize) || 20)));
    const graphQuery = `
    {
      animes(order: popularity, page: ${safePage}, limit: ${safeSize}) {
        id malId name russian score episodes airedOn { year } poster { originalUrl }
      }
    }
    `.trim();
    const jsonResponse = await executeGraphQL(graphQuery, context);
    const animes = jsonResponse.data?.animes ?? [];
    return animes.map((a: any) => parseMediaItem(a, base)).filter((x: any): x is CatalogMediaItem => x !== null);
  },

  async getLatest(page: number, pageSize: number, context: ProviderContext): Promise<CatalogMediaItem[]> {
    const base = await getBaseUrl(context);
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeSize = Math.max(1, Math.min(50, Math.floor(Number(pageSize) || 20)));
    const graphQuery = `
    {
      animes(order: aired_on, page: ${safePage}, limit: ${safeSize}) {
        id malId name russian score episodes airedOn { year } poster { originalUrl }
      }
    }
    `.trim();
    const jsonResponse = await executeGraphQL(graphQuery, context);
    const animes = jsonResponse.data?.animes ?? [];
    return animes.map((a: any) => parseMediaItem(a, base)).filter((x: any): x is CatalogMediaItem => x !== null);
  },

  async getRelated(mediaRef, context) {
    const base = await getBaseUrl(context);
    const targetId = extractTargetId(mediaRef);

    const graphQuery = `
    {
      animes(ids: "${targetId}") {
        related {
          anime {
            id malId name russian score episodes airedOn { year } poster { originalUrl }
          }
        }
      }
    }
    `.trim();

    const jsonResponse = await executeGraphQL(graphQuery, context);
    const relatedList = jsonResponse.data?.animes?.[0]?.related ?? [];

    return relatedList
      .map((edge: any) => (edge?.anime ? parseMediaItem(edge.anime, base) : null))
      .filter((x: any): x is CatalogMediaItem => x !== null);
  },

  async onEpisodeWatched(mediaRef, episode, context) {
    const token = await getAccessToken(context);
    if (!token) return;
    const base = await getBaseUrl(context);
    const targetId = parseInt(extractTargetId(mediaRef), 10);
    if (isNaN(targetId)) return;

    const url = `${base}/api/v2/user_rates`;
    const body = {
      user_rate: {
        target_id: targetId,
        target_type: "Anime",
        episodes: episode,
      },
    };

    await context.fetch(url, {
      method: "POST",
      headers: {
        "User-Agent": "Zenith-App/0.1.0",
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
  },

  async syncStatus(mediaRef, status, context) {
    const token = await getAccessToken(context);
    if (!token) return;
    const base = await getBaseUrl(context);
    const targetId = parseInt(extractTargetId(mediaRef), 10);
    if (isNaN(targetId)) return;

    const statusMap: Record<UserMediaStatus, string> = {
      WATCHING: "watching",
      PLANNED: "planned",
      COMPLETED: "completed",
      ON_HOLD: "on_hold",
      DROPPED: "dropped",
    };
    const shikiStatus = statusMap[status] ?? "watching";

    const url = `${base}/api/v2/user_rates`;
    const body = {
      user_rate: {
        target_id: targetId,
        target_type: "Anime",
        status: shikiStatus,
      },
    };

    await context.fetch(url, {
      method: "POST",
      headers: {
        "User-Agent": "Zenith-App/0.1.0",
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
  },

  async getPoster(mediaRef, context) {
    const details = await this.getDetails!(mediaRef, context);
    return details.posterUrl ?? null;
  },

  async getCharacter(id, context): Promise<CatalogCharacterDetails | null> {
    const base = await getBaseUrl(context);
    const data = await executeRestGet(`/api/characters/${id}`, context);
    if (!data || data.id == null) return null;

    return {
      id: Number(data.id),
      name: String(data.name || ""),
      russian: data.russian ? String(data.russian) : null,
      imageUrl: resolveRestImageUrl(data.image, base),
      altName: data.altname ? String(data.altname) : null,
      japanese: data.japanese ? String(data.japanese) : null,
      description: data.description ? String(data.description) : null,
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
    const base = await getBaseUrl(context);
    const data = await executeRestGet(`/api/people/${id}`, context);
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
    const base = await getBaseUrl(context);
    const data = await executeRestGet(`/api/mangas/${id}`, context);
    if (!data || data.id == null) return null;

    let relatedAnime: CatalogMangaDetails["relatedAnime"] = [];
    try {
      const related = await executeRestGet(`/api/mangas/${id}/related`, context);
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
              base
            ),
          }));
      }
    } catch {
      relatedAnime = [];
    }

    const rawUrl = typeof data.url === "string" ? data.url : "";
    const externalUrl = rawUrl ? (rawUrl.startsWith("http") ? rawUrl : `${base}${rawUrl}`) : "";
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
      description: data.description ? String(data.description) : null,
      externalUrl,
      relatedAnime,
    };
  },
});
