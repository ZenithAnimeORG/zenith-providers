import { defineProvider } from "@zenith-anime/sdk/provider";
import type {
  CatalogMediaDetails,
  CatalogMediaItem,
  CatalogSearchResult,
  CatalogSection,
  FilterGroup,
  MediaRef,
  ProviderContext,
  ProviderEpisode,
  ProviderMediaStream,
  ProviderTranslationType,
  ProviderVideoSource,
} from "@zenith-anime/sdk";
import { loadHtml } from "@zenith-anime/sdk/dom";
import "@zenith-anime/sdk/dispatcher";
import { buildMirrorList, resolveUrl } from "../../../shared/http.js";
import { runProbe, runTest } from "../../../shared/probe.js";
import { parseFloatSafe, parseYear } from "../../../shared/media.js";

export const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

const DEFAULT_MIRRORS = ["https://animego.me", "https://animego.org"] as const;

export function cleanForSearch(raw: string): string {
  return raw
    .replace(/\s*(Season|2nd Season|Part|TV|Vost|AniLibria).*|[:!]/gi, "")
    .replace(/[«»""''`]/g, "")
    .replace(/[:!?.,;()\[\]{}&/\\#*~\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeMirrorUrl(rawUrl: string): string {
  let clean = rawUrl.trim();
  if (!clean.startsWith("http://") && !clean.startsWith("https://")) {
    clean = `https://${clean}`;
  }
  if (!clean.endsWith("/")) {
    clean = `${clean}/`;
  }
  return clean;
}

export async function getEffectiveBaseUrl(context: ProviderContext): Promise<string> {
  const configured = (await context.getSetting("base_url"))?.trim();
  if (configured) {
    return normalizeMirrorUrl(configured);
  }
  return "https://animego.me/";
}

async function getMirrorCandidates(context: ProviderContext): Promise<string[]> {
  const configured = (await context.getSetting("base_url"))?.trim();
  return buildMirrorList(configured, DEFAULT_MIRRORS).map((m) => `${m}/`);
}

function htmlHeaders(referer?: string): Record<string, string> {
  return {
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "User-Agent": DEFAULT_USER_AGENT,
    ...(referer ? { Referer: referer } : {}),
  };
}

export function parseSearchHtml(
  html: string,
  baseUrl: string,
  animeName: string,
  russianName?: string,
): string | null {
  if (!html) return null;
  const $ = loadHtml(html);

  let links = $(".ani-grid__item-title a[href*='/anime/']");
  if (links.length === 0) {
    links = $("a[href*='/anime/']").filter((_, a) => {
      const href = $(a).attr("href") || "";
      return (
        !href.includes("/top-250") &&
        !href.includes("/status/") &&
        !href.includes("/season/") &&
        !href.includes("/random")
      );
    });
  }
  if (links.length === 0) return null;

  const targetTitles = [animeName, russianName]
    .filter((t): t is string => Boolean(t && t.trim()))
    .map((t) => t.toLowerCase().trim());

  let bestHref: string | null = null;
  let bestScore = -1;

  links.each((_, el) => {
    const text = $(el).text().toLowerCase().trim();
    const href = $(el).attr("href")?.trim();
    if (!href) return;

    let score = 0;
    for (const target of targetTitles) {
      if (text === target) score += 100;
      else if (text.includes(target) || target.includes(text)) score += 50;
      else {
        const words = target.split(/\s+/).filter((w) => w.length > 2);
        for (const word of words) {
          if (text.includes(word)) score += 10;
        }
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestHref = href;
    }
  });

  const chosen = bestHref || links.first().attr("href")?.trim();
  return chosen ? resolveUrl(baseUrl, chosen) : null;
}

export function extractPlayerUrlFromPage(pageHtml: string, baseUrl: string): string | null {
  if (!pageHtml) return null;
  const $ = loadHtml(pageHtml);

  const loaderUrl = $("[data-anime-player-loader-url-value]").first().attr("data-anime-player-loader-url-value");
  if (loaderUrl) {
    return resolveUrl(baseUrl, loaderUrl);
  }

  const animeId = $("[data-anime-player-anime-id-value]").first().attr("data-anime-player-anime-id-value");
  if (animeId) {
    return `${baseUrl.replace(/\/+$/, "")}/player/${animeId.replace(/^\/+/, "")}`;
  }

  return null;
}

export function parsePlayerContent(playerHtml: string): ProviderVideoSource[] {
  if (!playerHtml) return [];
  const $ = loadHtml(playerHtml);

  const episodeNumbers: number[] = [];
  $("[data-anime-player-episodes-target='episode'], [data-episode-number]").each((_, el) => {
    const raw = $(el).attr("data-episode-number")?.trim();
    if (raw) {
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isNaN(parsed) && !episodeNumbers.includes(parsed)) {
        episodeNumbers.push(parsed);
      }
    }
  });

  if (episodeNumbers.length === 0) {
    episodeNumbers.push(1);
  } else {
    episodeNumbers.sort((a, b) => a - b);
  }

  const sources: ProviderVideoSource[] = [];

  $("[data-anime-player-target='provider']").each((_, btn) => {
    const providerTitle = $(btn).attr("data-provider-title")?.trim() || "AniBoom";
    const translationTitle = $(btn).attr("data-translation-title")?.trim() || "Оригинал";
    const translationId = $(btn).attr("data-translation-id")?.trim() || "";
    let rawPlayerUrl = $(btn).attr("data-player")?.trim() || "";
    if (!rawPlayerUrl) return;

    if (rawPlayerUrl.startsWith("//")) {
      rawPlayerUrl = `https:${rawPlayerUrl}`;
    }

    let translationType: ProviderTranslationType = "VO";
    const lowerTrans = translationTitle.toLowerCase();
    if (lowerTrans.includes("субтитр") || lowerTrans.includes("sub")) {
      translationType = "SUB";
    } else if (lowerTrans.includes("дубляж") || lowerTrans.includes("студийн") || lowerTrans.includes("dub")) {
      translationType = "DUB";
    }

    const episodes: ProviderEpisode[] = [];
    if (rawPlayerUrl.includes("aniboom.one/embed/")) {
      const baseEmbedUrl = rawPlayerUrl.split("?")[0];
      for (const epNum of episodeNumbers) {
        episodes.push({
          number: epNum,
          url: `${baseEmbedUrl}?episode=${epNum}&translation=${translationId}`,
          providerId: "animego",
        });
      }
    } else {
      for (const epNum of episodeNumbers) {
        episodes.push({
          number: epNum,
          url: rawPlayerUrl,
          providerId: "animego",
        });
      }
    }

    sources.push({
      name: `AnimeGO: ${translationTitle} (${providerTitle})`,
      translationName: translationTitle,
      translationType,
      episodes,
    });
  });

  return sources;
}

export function extractAniBoomStreams(aniboomHtml: string): ProviderMediaStream[] {
  if (!aniboomHtml) return [];
  const $ = loadHtml(aniboomHtml);

  let paramsString = $("video[data-parameters]").first().attr("data-parameters")?.trim();
  if (!paramsString) {
    const m = aniboomHtml.match(/data-parameters="([^"]+)"/);
    if (m) paramsString = m[1];
  }
  if (!paramsString) return [];

  paramsString = paramsString
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");

  try {
    const params = JSON.parse(paramsString);

    const normalizeStreamUrl = (url: unknown): string | null => {
      if (!url) return null;
      const str = String(url).trim();
      if (!str) return null;
      if (str.startsWith("//")) return `https:${str}`;
      if (str.startsWith("http://") || str.startsWith("https://")) return str;
      return null;
    };

    const extractSrc = (val: any): string | null => {
      if (!val) return null;
      if (typeof val === "string") {
        const trimmed = val.trim();
        if (trimmed.startsWith("{")) {
          try {
            const inner = JSON.parse(trimmed);
            return normalizeStreamUrl(inner.src);
          } catch {
            return normalizeStreamUrl(trimmed);
          }
        }
        return normalizeStreamUrl(trimmed);
      }
      if (typeof val === "object" && val.src) {
        return normalizeStreamUrl(val.src);
      }
      return null;
    };

    const hlsSrc = extractSrc(params.hls);
    const dashSrc = extractSrc(params.dash);
    const headers = {
      Referer: "https://aniboom.one/",
      Origin: "https://aniboom.one",
      "User-Agent": DEFAULT_USER_AGENT,
    };

    const streams: ProviderMediaStream[] = [];
    if (hlsSrc) {
      streams.push({ url: hlsSrc, quality: "1080p", isHls: true, headers });
    }
    if (dashSrc && streams.length === 0) {
      streams.push({ url: dashSrc, quality: "DASH", isHls: false, headers });
    }
    return streams;
  } catch {
    return [];
  }
}

export function parseGridItems(html: string, baseUrl: string): CatalogMediaItem[] {
  if (!html) return [];
  const $ = loadHtml(html);
  const items: CatalogMediaItem[] = [];

  $(".ani-grid__item, .ani-list__item, .anime-grid-item").each((_, el) => {
    const $el = $(el);
    if ($el.attr("aria-hidden") === "true") return;
    let link = $el.find(".ani-grid__item-title a, .ani-list__item-title a").first();
    if (link.length === 0) {
      link = $el
        .find("a[href*='/anime/']")
        .filter((_, a) => $(a).text().trim().length > 0)
        .first();
    }
    const href = link.attr("href")?.trim();
    const title = link.text().trim() || link.attr("title")?.trim() || "";
    if (!href || !title) return;

    const fullUrl = resolveUrl(baseUrl, href);
    if (!fullUrl) return;
    const img = $el.find("img").first();
    const posterSrc = img.attr("data-original") || img.attr("src") || null;
    const posterUrl = resolveUrl(baseUrl, posterSrc);

    const yearText = $el.find(".ani-grid__item-info a[href*='/year/'], .anime-year, a[href*='/year/']").text().trim();
    const year = parseYear(yearText) ?? null;

    const ratingText = $el.find(".rating-badge, .ani-grid__item-rating, .rating-value").first().text().trim();
    const score = parseFloatSafe(ratingText) ?? null;

    items.push({
      mediaRef: { id: fullUrl, title },
      title,
      posterUrl,
      score,
      year,
    });
  });

  return items;
}

async function fetchFromMirrors(
  path: string,
  context: ProviderContext,
): Promise<{ html: string; baseUrl: string } | null> {
  const mirrors = await getMirrorCandidates(context);
  for (const baseUrl of mirrors) {
    try {
      const res = await context.fetch(`${baseUrl}${path.replace(/^\/+/, "")}`, {
        headers: htmlHeaders(baseUrl),
      });
      if (res.ok) {
        return { html: await res.text(), baseUrl };
      }
    } catch {
      // Try next mirror
    }
  }
  return null;
}

export default defineProvider({
  async test(context) {
    return runTest(async () => {
      const mirrors = await getMirrorCandidates(context);
      let lastStatus = 0;
      for (const baseUrl of mirrors) {
        const res = await context.fetch(`${baseUrl}search/anime?q=Horimiya`, {
          headers: htmlHeaders(),
        });
        if (!res) continue;
        if (res.status >= 200 && res.status < 400) {
          return { ok: true, message: `AnimeGO доступен (${baseUrl})` };
        }
        lastStatus = res.status;
      }
      return { ok: false, message: `AnimeGO вернул статус HTTP ${lastStatus}` };
    });
  },

  async probeStatus(context) {
    return runProbe(async () => {
      const mirrors = await getMirrorCandidates(context);
      for (const baseUrl of mirrors) {
        try {
          const res = await context.fetch(baseUrl, { headers: htmlHeaders() });
          if (res.status >= 200 && res.status < 400) {
            return { ok: true, status: "OK", details: { baseUrl } };
          }
        } catch {
          // Try next mirror
        }
      }
      return { ok: false, status: "ERROR", message: "No reachable AnimeGO mirror" };
    });
  },

  async getContentPolicy(context) {
    const en = context?.locale?.toLowerCase().startsWith("en") === true;
    return {
      supportsAgeRating: false,
      ratingTiers: [],
      supportsAdultToggle: false,
      unsupportedReason: en
        ? "AnimeGO does not expose age-rating or 18+ catalog filtering."
        : "AnimeGO не предоставляет фильтрацию по возрастному рейтингу или 18+.",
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
            options: ["rating", "updated", "year"],
            optionLabels: en
              ? { rating: "By rating", updated: "Recently updated", year: "By year" }
              : { rating: "По рейтингу", updated: "По дате обновления", year: "По году" },
            defaultIndex: 0,
          },
        ],
      },
    ];
  },

  async getSources(mediaRef, context, episodeNumber): Promise<ProviderVideoSource[]> {
    const queries: string[] = [];
    if (mediaRef.title?.trim()) {
      queries.push(mediaRef.title.trim());
      const clean = cleanForSearch(mediaRef.title);
      if (clean && clean !== mediaRef.title) queries.push(clean);
    }
    if (Array.isArray(mediaRef.alternateTitles)) {
      for (const alt of mediaRef.alternateTitles) {
        if (alt?.trim() && !queries.includes(alt.trim())) {
          queries.push(alt.trim());
          const clean = cleanForSearch(alt);
          if (clean && !queries.includes(clean)) queries.push(clean);
        }
      }
    }

    let animePageUrl: string | null = null;
    let activeBaseUrl = await getEffectiveBaseUrl(context);

    for (const query of queries) {
      try {
        const fetched = await fetchFromMirrors(`search/anime?q=${encodeURIComponent(query)}`, context);
        if (!fetched) continue;
        activeBaseUrl = fetched.baseUrl;
        const candidate = parseSearchHtml(fetched.html, activeBaseUrl, mediaRef.title || "", mediaRef.alternateTitles?.[0]);
        if (candidate) {
          animePageUrl = candidate;
          break;
        }
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        context.logger.warn(`AnimeGO search error for '${query}': ${msg}`);
      }
    }

    if (!animePageUrl) return [];

    try {
      const pageRes = await context.fetch(animePageUrl, { headers: htmlHeaders(activeBaseUrl) });
      if (!pageRes.ok) return [];

      const pageHtml = await pageRes.text();
      const playerUrl = extractPlayerUrlFromPage(pageHtml, activeBaseUrl);
      if (!playerUrl) return [];

      const playerRes = await context.fetch(playerUrl, {
        headers: {
          Accept: "application/json, text/javascript, */*; q=0.01",
          "X-Requested-With": "XMLHttpRequest",
          "User-Agent": DEFAULT_USER_AGENT,
          Referer: animePageUrl,
        },
      });
      if (!playerRes.ok) return [];

      const json = await playerRes.json();
      const contentHtml = json?.data?.content || json?.content || "";
      if (!contentHtml) return [];

      const sources = parsePlayerContent(contentHtml);
      if (episodeNumber != null) {
        return sources
          .map((s) => ({
            ...s,
            episodes: s.episodes.filter((e: ProviderEpisode) => e.number === episodeNumber),
          }))
          .filter((s) => s.episodes.length > 0);
      }
      return sources;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      context.logger.warn(`AnimeGO player fetch error for '${animePageUrl}': ${msg}`);
      return [];
    }
  },

  async resolveEpisode(episode, context): Promise<ProviderMediaStream[]> {
    const rawUrl = episode.url.startsWith("//") ? `https:${episode.url}` : episode.url;
    const baseUrl = await getEffectiveBaseUrl(context);

    if (rawUrl.includes("aniboom.one")) {
      try {
        const res = await context.fetch(rawUrl, { headers: htmlHeaders(baseUrl) });
        if (res.ok) {
          const html = await res.text();
          const streams = extractAniBoomStreams(html);
          if (streams.length > 0) return streams;
        }
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        context.logger.warn(`AniBoom stream extraction error for '${rawUrl}': ${msg}`);
      }
    }

    return [
      {
        url: rawUrl,
        quality: "Auto",
        isHls: rawUrl.includes(".m3u8"),
        headers: {
          Referer: baseUrl,
          "User-Agent": DEFAULT_USER_AGENT,
        },
      },
    ];
  },

  async getSearch(query, page, pageSize, context, filters): Promise<CatalogSearchResult> {
    const cleanQuery = cleanForSearch(query || "");
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeSize = Math.max(1, Math.min(50, Math.floor(Number(pageSize) || 20)));

    const path = cleanQuery
      ? `search/anime?q=${encodeURIComponent(cleanQuery)}&page=${safePage}`
      : `anime?sort=${encodeURIComponent(typeof filters?.sort === "string" ? filters.sort : "rating")}&page=${safePage}`;

    const fetched = await fetchFromMirrors(path, context);
    if (!fetched) return { items: [], hasNextPage: false };

    const items = parseGridItems(fetched.html, fetched.baseUrl);
    return {
      items,
      hasNextPage: items.length >= safeSize,
    };
  },

  async getDetails(mediaRef, context): Promise<CatalogMediaDetails> {
    const baseUrl = await getEffectiveBaseUrl(context);
    let pageUrl = mediaRef.id;
    if (!pageUrl || !pageUrl.startsWith("http")) {
      const searchRes = await this.getSearch!(mediaRef.title || "", 1, 1, context);
      pageUrl = searchRes.items[0]?.mediaRef?.id || "";
    }
    if (!pageUrl) {
      return { mediaRef, title: mediaRef.title || "" };
    }

    try {
      const res = await context.fetch(pageUrl, { headers: htmlHeaders(baseUrl) });
      if (!res.ok) return { mediaRef, title: mediaRef.title || "" };

      const html = await res.text();
      const $ = loadHtml(html);

      const title = $("h1").first().text().trim() || mediaRef.title || "";
      const originalTitle = $(".anime-title-orig, .text-gray-dark-6").first().text().trim() || undefined;
      const description = $(".description, [itemprop='description']").first().text().trim() || undefined;
      const img = $(".anime-poster img, .ani-grid__item-picture img, .ani-grid__item-image img, .image__img").first();
      const posterSrc = img.attr("data-original") || img.attr("src") || null;
      const posterUrl = resolveUrl(baseUrl, posterSrc);

      const year = parseYear($("a[href*='/year/'], .anime-year").first().text().trim());
      const genres = $("a[href*='/genre/'], a[href*='/genres/']")
        .map((_, el) => $(el).text().trim())
        .get()
        .filter(Boolean);
      const studios = $("a[href*='/studio/'], a[href*='/studios/']")
        .map((_, el) => $(el).text().trim())
        .get()
        .filter(Boolean);
      const score = parseFloatSafe($(".rating-badge, .rating-value").first().text().trim());

      return {
        mediaRef: { ...mediaRef, id: pageUrl, title },
        title,
        originalTitle,
        description,
        posterUrl,
        genres,
        studios,
        year,
        score,
      };
    } catch {
      return { mediaRef, title: mediaRef.title || "" };
    }
  },

  async getHomeSections(context): Promise<CatalogSection[]> {
    const [popular, latest] = await Promise.all([
      this.getPopular!(1, 10, context).catch(() => []),
      this.getLatest!(1, 10, context).catch(() => []),
    ]);
    const sections: CatalogSection[] = [];
    if (popular.length > 0) sections.push({ title: "Популярные онгоинги", items: popular });
    if (latest.length > 0) sections.push({ title: "Последние обновления", items: latest });
    return sections;
  },

  async getPopular(page, pageSize, context): Promise<CatalogMediaItem[]> {
    const fetched = await fetchFromMirrors(`anime?sort=rating&page=${page}`, context);
    if (!fetched) return [];
    return parseGridItems(fetched.html, fetched.baseUrl).slice(0, pageSize);
  },

  async getLatest(page, pageSize, context): Promise<CatalogMediaItem[]> {
    const fetched = await fetchFromMirrors(`anime?sort=updated&page=${page}`, context);
    if (!fetched) return [];
    return parseGridItems(fetched.html, fetched.baseUrl).slice(0, pageSize);
  },

  async getPoster(mediaRef, context): Promise<string | null> {
    const rawTitle = mediaRef.title || "";
    if (!rawTitle.trim()) return null;
    const cleanTitle = cleanForSearch(rawTitle);

    const fetched = await fetchFromMirrors(`search/anime?q=${encodeURIComponent(cleanTitle || rawTitle)}`, context);
    if (!fetched) return null;

    const $ = loadHtml(fetched.html);
    const posterEl = $(".ani-grid__item-picture img, .ani-grid__item-image img, .anime-grid-lazy img, [data-original]").first();
    const posterSrc = posterEl.attr("data-original") || posterEl.attr("src") || null;
    return resolveUrl(fetched.baseUrl, posterSrc);
  },
});
