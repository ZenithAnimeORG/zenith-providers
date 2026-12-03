import { defineProvider } from "@zenith/sdk/provider";
import {
  CatalogMediaDetails,
  CatalogMediaItem,
  CatalogSearchResult,
  CatalogSection,
  MediaRef,
  ProviderEpisode,
  ProviderMediaStream,
  ProviderTranslationType,
  ProviderVideoSource,
} from "@zenith/sdk/models";
import { ProviderContext } from "@zenith/sdk/broker";
import { loadHtml } from "@zenith/sdk/dom";
import "@zenith/sdk/dispatcher";

export const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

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

export function parseSearchHtml(
  html: string,
  baseUrl: string,
  animeName: string,
  russianName?: string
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

  const targetTitles = [animeName, russianName].filter(Boolean).map((t) => (t as string).toLowerCase().trim());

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
  if (!chosen) return null;

  if (chosen.startsWith("http://") || chosen.startsWith("https://")) {
    return chosen;
  }
  return `${baseUrl.replace(/\/+$/, "")}/${chosen.replace(/^\/+/, "")}`;
}

export function extractPlayerUrlFromPage(pageHtml: string, baseUrl: string): string | null {
  if (!pageHtml) return null;
  const $ = loadHtml(pageHtml);

  const loaderUrl = $("[data-anime-player-loader-url-value]").first().attr("data-anime-player-loader-url-value");
  if (loaderUrl) {
    if (loaderUrl.startsWith("http://") || loaderUrl.startsWith("https://")) {
      return loaderUrl;
    }
    return `${baseUrl.replace(/\/+$/, "")}/${loaderUrl.replace(/^\/+/, "")}`;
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
      const parsed = parseInt(raw, 10);
      if (!isNaN(parsed) && !episodeNumbers.includes(parsed)) {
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
    if (m) {
      paramsString = m[1];
    }
  }

  if (!paramsString) return [];

  // Decode HTML entities if present (&quot; etc.)
  paramsString = paramsString
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");

  try {
    const params = JSON.parse(paramsString);

    function normalizeStreamUrl(url: any): string | null {
      if (!url) return null;
      const str = String(url).trim();
      if (!str) return null;
      if (str.startsWith("//")) return `https:${str}`;
      if (str.startsWith("http://") || str.startsWith("https://")) return str;
      return null;
    }

    function extractSrc(val: any): string | null {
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
    }

    const hlsSrc = extractSrc(params.hls);
    const dashSrc = extractSrc(params.dash);

    const streams: ProviderMediaStream[] = [];
    if (hlsSrc) {
      streams.push({
        url: hlsSrc,
        quality: "1080p",
        isHls: true,
        headers: {
          Referer: "https://aniboom.one/",
          Origin: "https://aniboom.one",
          "User-Agent": DEFAULT_USER_AGENT,
        },
      });
    }

    if (dashSrc && streams.length === 0) {
      streams.push({
        url: dashSrc,
        quality: "DASH",
        isHls: false,
        headers: {
          Referer: "https://aniboom.one/",
          Origin: "https://aniboom.one",
          "User-Agent": DEFAULT_USER_AGENT,
        },
      });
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

  $(".ani-grid__item, .anime-grid-item").each((_, el) => {
    const $el = $(el);
    const link = $el.find(".ani-grid__item-title a, a[href*='/anime/']").first();
    const href = link.attr("href")?.trim();
    const title = link.text().trim();
    if (!href || !title) return;

    const fullUrl = href.startsWith("http") ? href : `${baseUrl.replace(/\/+$/, "")}/${href.replace(/^\/+/, "")}`;
    const img = $el.find("img").first();
    const posterSrc = img.attr("data-original") || img.attr("src") || null;
    let posterUrl: string | null = null;
    if (posterSrc) {
      if (posterSrc.startsWith("//")) posterUrl = `https:${posterSrc}`;
      else if (posterSrc.startsWith("http")) posterUrl = posterSrc;
      else posterUrl = `${baseUrl.replace(/\/+$/, "")}/${posterSrc.replace(/^\/+/, "")}`;
    }

    const yearText = $el.find(".ani-grid__item-info a[href*='/year/'], .anime-year").text().trim();
    const yearMatch = yearText.match(/\b(19\d\d|20\d\d)\b/);
    const year = yearMatch ? parseInt(yearMatch[1], 10) : null;

    const ratingText = $el.find(".ani-grid__item-rating, .rating-value").text().trim();
    const ratingFloat = parseFloat(ratingText.replace(",", "."));
    const score = !isNaN(ratingFloat) ? ratingFloat : null;

    items.push({
      mediaRef: {
        id: fullUrl,
        title,
      },
      title,
      posterUrl,
      score,
      year,
    });
  });

  return items;
}

export default defineProvider({
  async test(context) {
    const start = Date.now();
    try {
      const baseUrl = await getEffectiveBaseUrl(context);
      const url = `${baseUrl}search/anime?q=Horimiya`;
      const res = await context.fetch(url, {
        headers: {
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "User-Agent": DEFAULT_USER_AGENT,
        },
      });
      const latencyMs = Date.now() - start;
      if (res.status >= 200 && res.status < 400) {
        return {
          success: true,
          message: `AnimeGO доступен (${baseUrl})`,
          latencyMs,
        };
      }
      return {
        success: false,
        error: `AnimeGO вернул статус HTTP ${res.status}`,
        latencyMs,
      };
    } catch (e: any) {
      return {
        success: false,
        error: `Ошибка подключения к AnimeGO: ${e?.message || String(e)}`,
        latencyMs: Date.now() - start,
      };
    }
  },

  async probeStatus(context) {
    const start = Date.now();
    const baseUrl = await getEffectiveBaseUrl(context);
    return {
      status: "OK",
      isOperational: true,
      details: { baseUrl },
      latencyMs: Date.now() - start,
    };
  },

  async getSources(
    mediaRef: MediaRef,
    context: ProviderContext,
    episodeNumber?: number
  ): Promise<ProviderVideoSource[]> {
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

    const baseUrl = await getEffectiveBaseUrl(context);
    let animePageUrl: string | null = null;

    for (const query of queries) {
      try {
        const searchUrl = `${baseUrl}search/anime?q=${encodeURIComponent(query)}`;
        const searchRes = await context.fetch(searchUrl, {
          headers: {
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "User-Agent": DEFAULT_USER_AGENT,
          },
        });
        if (!searchRes.ok) continue;

        const searchHtml = await searchRes.text();
        const candidate = parseSearchHtml(searchHtml, baseUrl, mediaRef.title || "", mediaRef.alternateTitles?.[0]);
        if (candidate) {
          animePageUrl = candidate;
          break;
        }
      } catch (e: any) {
        context.logger.warn(`AnimeGO search error for '${query}': ${e?.message || e}`);
      }
    }

    if (!animePageUrl) return [];

    try {
      const pageRes = await context.fetch(animePageUrl, {
        headers: {
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "User-Agent": DEFAULT_USER_AGENT,
        },
      });
      if (!pageRes.ok) return [];

      const pageHtml = await pageRes.text();
      const playerUrl = extractPlayerUrlFromPage(pageHtml, baseUrl);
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
        return sources.map((s) => ({
          ...s,
          episodes: s.episodes.filter((e) => e.number === episodeNumber),
        })).filter((s) => s.episodes.length > 0);
      }
      return sources;
    } catch (e: any) {
      context.logger.warn(`AnimeGO player fetch error for '${animePageUrl}': ${e?.message || e}`);
      return [];
    }
  },

  async resolveEpisode(episode: ProviderEpisode, context: ProviderContext): Promise<ProviderMediaStream[]> {
    const rawUrl = episode.url.startsWith("//") ? `https:${episode.url}` : episode.url;
    const baseUrl = await getEffectiveBaseUrl(context);

    if (rawUrl.includes("aniboom.one")) {
      try {
        const res = await context.fetch(rawUrl, {
          headers: {
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "User-Agent": DEFAULT_USER_AGENT,
            Referer: baseUrl,
          },
        });
        if (res.ok) {
          const html = await res.text();
          const streams = extractAniBoomStreams(html);
          if (streams.length > 0) return streams;
        }
      } catch (e: any) {
        context.logger.warn(`AniBoom stream extraction error for '${rawUrl}': ${e?.message || e}`);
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

  async getSearch(
    query: string,
    page: number,
    pageSize: number,
    context: ProviderContext
  ): Promise<CatalogSearchResult> {
    const cleanQuery = cleanForSearch(query || "");
    if (!cleanQuery) return { items: [], hasNextPage: false };
    const baseUrl = await getEffectiveBaseUrl(context);
    try {
      const searchUrl = `${baseUrl.replace(/\/+$/, "")}/search/anime?q=${encodeURIComponent(cleanQuery)}&page=${page}`;
      const res = await context.fetch(searchUrl, {
        headers: {
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "User-Agent": DEFAULT_USER_AGENT,
          Referer: baseUrl,
        },
      });
      if (!res.ok) return { items: [], hasNextPage: false };
      const html = await res.text();
      const items = parseGridItems(html, baseUrl);
      return {
        items,
        hasNextPage: items.length >= pageSize,
      };
    } catch {
      return { items: [], hasNextPage: false };
    }
  },

  async getDetails(mediaRef: MediaRef, context: ProviderContext): Promise<CatalogMediaDetails> {
    const baseUrl = await getEffectiveBaseUrl(context);
    let pageUrl = mediaRef.id;
    if (!pageUrl || !pageUrl.startsWith("http")) {
      const searchRes = await this.getSearch!(mediaRef.title, 1, 1, context);
      pageUrl = searchRes.items[0]?.mediaRef?.id || null;
    }
    if (!pageUrl) {
      return {
        mediaRef,
        title: mediaRef.title || "",
      };
    }

    try {
      const res = await context.fetch(pageUrl, {
        headers: {
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "User-Agent": DEFAULT_USER_AGENT,
          Referer: baseUrl,
        },
      });
      if (!res.ok) {
        return { mediaRef, title: mediaRef.title || "" };
      }
      const html = await res.text();
      const $ = loadHtml(html);

      const title = $("h1").first().text().trim() || mediaRef.title || "";
      const originalTitle = $(".anime-title-orig, .text-gray-dark-6").first().text().trim() || undefined;
      const description = $(".description, [itemprop='description']").first().text().trim() || undefined;
      const img = $(".anime-poster img, .ani-grid__item-image img").first();
      const posterSrc = img.attr("data-original") || img.attr("src") || null;
      let posterUrl: string | null = null;
      if (posterSrc) {
        if (posterSrc.startsWith("//")) posterUrl = `https:${posterSrc}`;
        else if (posterSrc.startsWith("http")) posterUrl = posterSrc;
        else posterUrl = `${baseUrl.replace(/\/+$/, "")}/${posterSrc.replace(/^\/+/, "")}`;
      }

      const yearText = $("a[href*='/year/'], .anime-year").first().text().trim();
      const yearMatch = yearText.match(/\b(19\d\d|20\d\d)\b/);
      const year = yearMatch ? parseInt(yearMatch[1], 10) : undefined;

      const genres = $("a[href*='/genre/'], a[href*='/genres/']")
        .map((_, el) => $(el).text().trim())
        .get()
        .filter(Boolean);

      const studios = $("a[href*='/studio/'], a[href*='/studios/']")
        .map((_, el) => $(el).text().trim())
        .get()
        .filter(Boolean);

      const ratingText = $(".rating-value").first().text().trim();
      const score = parseFloat(ratingText.replace(",", ".")) || undefined;

      return {
        mediaRef: { ...mediaRef, id: pageUrl, title },
        title,
        originalTitle,
        description,
        posterUrl,
        genres,
        studios,
        year,
        score: !isNaN(score as number) ? score : undefined,
      };
    } catch {
      return { mediaRef, title: mediaRef.title || "" };
    }
  },

  async getHomeSections(context: ProviderContext): Promise<CatalogSection[]> {
    const [popular, latest] = await Promise.all([
      this.getPopular!(1, 10, context).catch(() => []),
      this.getLatest!(1, 10, context).catch(() => []),
    ]);
    const sections: CatalogSection[] = [];
    if (popular.length > 0) {
      sections.push({ title: "Популярные онгоинги", items: popular });
    }
    if (latest.length > 0) {
      sections.push({ title: "Последние обновления", items: latest });
    }
    return sections;
  },

  async getPopular(page: number, pageSize: number, context: ProviderContext): Promise<CatalogMediaItem[]> {
    const baseUrl = await getEffectiveBaseUrl(context);
    try {
      const res = await context.fetch(`${baseUrl.replace(/\/+$/, "")}/anime?sort=rating&page=${page}`, {
        headers: {
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "User-Agent": DEFAULT_USER_AGENT,
          Referer: baseUrl,
        },
      });
      if (!res.ok) return [];
      const html = await res.text();
      return parseGridItems(html, baseUrl).slice(0, pageSize);
    } catch {
      return [];
    }
  },

  async getLatest(page: number, pageSize: number, context: ProviderContext): Promise<CatalogMediaItem[]> {
    const baseUrl = await getEffectiveBaseUrl(context);
    try {
      const res = await context.fetch(`${baseUrl.replace(/\/+$/, "")}/anime?sort=updated&page=${page}`, {
        headers: {
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "User-Agent": DEFAULT_USER_AGENT,
          Referer: baseUrl,
        },
      });
      if (!res.ok) return [];
      const html = await res.text();
      return parseGridItems(html, baseUrl).slice(0, pageSize);
    } catch {
      return [];
    }
  },

  async getPoster(mediaRef: MediaRef, context: ProviderContext): Promise<string | null> {
    const rawTitle = mediaRef.title || "";
    if (!rawTitle.trim()) return null;
    const cleanTitle = cleanForSearch(rawTitle);
    const baseUrl = await getEffectiveBaseUrl(context);

    try {
      const searchUrl = `${baseUrl.replace(/\/+$/, "")}/search/anime?q=${encodeURIComponent(cleanTitle || rawTitle)}`;
      const searchRes = await context.fetch(searchUrl, {
        headers: {
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "User-Agent": DEFAULT_USER_AGENT,
          Referer: baseUrl,
        },
      });
      if (!searchRes.ok) return null;
      const html = await searchRes.text();
      const $ = loadHtml(html);
      const posterEl = $(".ani-grid__item-image img, .anime-grid-lazy img, [data-original]").first();
      const posterSrc = posterEl.attr("data-original") || posterEl.attr("src") || null;
      if (posterSrc) {
        if (posterSrc.startsWith("//")) return `https:${posterSrc}`;
        if (posterSrc.startsWith("http")) return posterSrc;
        return `${baseUrl.replace(/\/+$/, "")}/${posterSrc.replace(/^\/+/, "")}`;
      }
    } catch {
      return null;
    }
    return null;
  },
});
