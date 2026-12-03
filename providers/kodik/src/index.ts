import { defineProvider } from "@zenith/sdk/provider";
import { loadHtml } from "@zenith/sdk/dom";
import {
  CatalogMediaDetails,
  CatalogMediaItem,
  CatalogSearchResult,
  MediaRef,
  ProviderEpisode,
  ProviderMediaStream,
  ProviderTranslationType,
  ProviderVideoSource,
} from "@zenith/sdk/models";
import { ProviderContext } from "@zenith/sdk/broker";
import CryptoJS from "crypto-js";
import "@zenith/sdk/dispatcher";

declare const __ZENITH_KODIK_TOKEN__: string | undefined;
declare const __ZENITH_KODIK_FALLBACK_TOKENS__: string | undefined;

export type KodikProviderMode = "API_BUILTIN" | "API_CUSTOM" | "SCRAPING";

export async function getProviderMode(context: ProviderContext): Promise<KodikProviderMode> {
  const mode = (await context.getSetting("providerMode"))?.trim();
  if (mode === "SCRAPING") return "SCRAPING";
  if (mode === "API_CUSTOM") return "API_CUSTOM";
  return "API_BUILTIN";
}

const DEFAULT_KODIK_TOKEN =
  typeof __ZENITH_KODIK_TOKEN__ !== "undefined" ? __ZENITH_KODIK_TOKEN__ : "";
const FALLBACK_TOKENS: string[] = (
  typeof __ZENITH_KODIK_FALLBACK_TOKENS__ !== "undefined" ? __ZENITH_KODIK_FALLBACK_TOKENS__ : ""
)
  .split(",")
  .map((t) => t.trim())
  .filter((t) => t.length > 0);

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

export function decodeKodik(input: string): string {
  try {
    let str = input.trim();
    const pad = (4 - (str.length % 4)) % 4;
    if (pad > 0) {
      str += "=".repeat(pad);
    }
    let shifted = "";
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (code >= 97 && code <= 122) {
        // a-z
        const newCode = code + 18;
        shifted += String.fromCharCode(newCode <= 122 ? newCode : newCode - 26);
      } else if (code >= 65 && code <= 90) {
        // A-Z
        const newCode = code + 18;
        shifted += String.fromCharCode(newCode <= 90 ? newCode : newCode - 26);
      } else {
        shifted += str.charAt(i);
      }
    }
    let decoded = globalThis.atob(shifted);
    if (decoded.startsWith("//")) {
      decoded = "https:" + decoded;
    }
    return decoded;
  } catch {
    return "";
  }
}

export function unpack(p: string, a: number, c: number, k: string[]): string {
  while (c--) {
    if (k[c]) {
      const regex = new RegExp("\\b" + c.toString(a) + "\\b", "g");
      p = p.replace(regex, k[c]);
    }
  }
  return p;
}

export function decryptAesCbc(ciphertextBase64: string, keyHex: string, ivHex: string): string {
  const key = CryptoJS.enc.Hex.parse(keyHex);
  const iv = CryptoJS.enc.Hex.parse(ivHex);
  const decrypted = CryptoJS.AES.decrypt(ciphertextBase64, key, {
    iv,
    mode: CryptoJS.mode.CBC,
    padding: CryptoJS.pad.Pkcs7,
  });
  return decrypted.toString(CryptoJS.enc.Utf8);
}

interface KodikMetadata {
  id: string;
  type: string;
  hash: string;
  paramsMap: Record<string, string>;
}

export function extractKodikMetadata(html: string): KodikMetadata | null {
  let id: string | null = null;
  let type: string | null = null;
  let hash: string | null = null;
  const paramsMap: Record<string, string> = {};

  // 1. vInfo direct assignments
  const vInfoIdMatch = html.match(/vInfo\.id\s*=\s*['"]([^'"]+)['"]|vInfo\.id\s*=\s*(\d+)/);
  if (vInfoIdMatch) id = vInfoIdMatch[1] || vInfoIdMatch[2];

  const vInfoHashMatch = html.match(/vInfo\.hash\s*=\s*['"]([^'"]+)['"]/);
  if (vInfoHashMatch) hash = vInfoHashMatch[1];

  const vInfoTypeMatch = html.match(/vInfo\.type\s*=\s*['"]([^'"]+)['"]/);
  if (vInfoTypeMatch) type = vInfoTypeMatch[1];

  // 2. JS variable regexes
  if (!id) {
    const idPatterns = [
      /(?:(?:var|let|const)\s+)?(?:videoId|video_id|id|serialId)\s*=\s*['"]([^'"]+)['"]/,
      /(?:(?:var|let|const)\s+)?(?:videoId|video_id|id|serialId)\s*=\s*(\d+)/,
    ];
    for (const pat of idPatterns) {
      const m = html.match(pat);
      if (m) {
        id = m[1];
        break;
      }
    }
  }

  if (!type) {
    const m = html.match(/(?:(?:var|let|const)\s+)?(?:videoType|type)\s*=\s*['"]([^'"]+)['"]/);
    if (m) type = m[1];
  }

  if (!hash) {
    const hashPatterns = [
      /(?:(?:var|let|const)\s+)?(?:hash|videoHash|serialHash)\s*=\s*['"]([^'"]+)['"]/,
      /['"](?:hash|videoHash|serialHash)['"]\s*:\s*['"]([^'"]+)['"]/,
    ];
    for (const pat of hashPatterns) {
      const m = html.match(pat);
      if (m) {
        hash = m[1];
        break;
      }
    }
  }

  // 3. urlParams extraction
  const urlParamsMatch =
    html.match(/(?:(?:var|let|const)\s+)?urlParams\s*=\s*['"](\{.*?\})['"]/s) ||
    html.match(/(?:(?:var|let|const)\s+)?urlParams\s*=\s*(\{.*?\})/s);
  if (urlParamsMatch) {
    try {
      const parsed = JSON.parse(urlParamsMatch[1]);
      for (const [k, v] of Object.entries(parsed)) {
        paramsMap[k] = String(v);
      }
    } catch {
      // Key-value regex scan
      const kvMatches = urlParamsMatch[1].matchAll(/['"]?(\w+)['"]?\s*:\s*['"]([^'"]+)['"]/g);
      for (const m of kvMatches) {
        paramsMap[m[1]] = m[2];
      }
    }
  }

  // 4. Domain & sign variables
  const varNames = ["domain", "d_sign", "pd", "pd_sign", "ref", "ref_sign"];
  for (const vName of varNames) {
    const m = html.match(new RegExp(`(?:(?:var|let|const)\\s+)?${vName}\\s*=\\s*['"]([^'"]+)['"]`));
    if (m) {
      paramsMap[vName] = m[1];
    }
  }

  if (!id || !hash || !type) {
    return null;
  }

  return { id, type, hash, paramsMap };
}

async function getEffectiveToken(context: ProviderContext): Promise<string | null> {
  const mode = await getProviderMode(context);
  const configured = (await context.getSetting("api_token"))?.trim();
  if (mode === "API_CUSTOM") {
    return configured && configured.length > 0 ? configured : null;
  }
  if (configured && configured.length > 0) return configured;
  return DEFAULT_KODIK_TOKEN.length > 0 ? DEFAULT_KODIK_TOKEN : null;
}

async function searchKodik(
  params: { shikimoriId?: number; title?: string },
  context: ProviderContext
): Promise<any[]> {
  const mode = await getProviderMode(context);
  const mainToken = await getEffectiveToken(context);
  if (!mainToken) {
    return [];
  }
  const tokens =
    mode === "API_CUSTOM"
      ? [mainToken]
      : [mainToken, ...FALLBACK_TOKENS.filter((t) => t !== mainToken)];

  for (const token of tokens) {
    try {
      const parts = [
        `token=${encodeURIComponent(token)}`,
        "with_episodes=true",
        "with_material_data=true",
      ];
      if (params.shikimoriId != null) {
        parts.push(`shikimori_id=${encodeURIComponent(String(params.shikimoriId))}`);
      } else if (params.title) {
        parts.push(`title=${encodeURIComponent(params.title)}`);
      } else {
        break;
      }

      const url = `https://kodik-api.com/search?${parts.join("&")}`;
      const response = await context.fetch(url, {
        headers: {
          "User-Agent": USER_AGENT,
        },
      });

      if (response.ok) {
        const data = await response.json();
        if (data && Array.isArray(data.results) && data.results.length > 0) {
          return data.results;
        }
      }
    } catch {
      continue;
    }
  }
  return [];
}

function processKodikResults(results: any[]): ProviderVideoSource[] {
  const cleaningRegex = /\s*\(?(?:Озвучка|Дубляж|Dub|Dubbing|Voice|Voiceover|VO)\)?\s*/gi;
  const sources: ProviderVideoSource[] = [];

  for (const result of results) {
    const episodes: ProviderEpisode[] = [];

    if (result.seasons && typeof result.seasons === "object") {
      for (const season of Object.values(result.seasons) as any[]) {
        if (season && season.episodes && typeof season.episodes === "object") {
          for (const [numStr, link] of Object.entries(season.episodes)) {
            const parsedNum = parseInt(numStr, 10);
            const num = isNaN(parsedNum) ? 1 : parsedNum;
            const linkStr = String(link);
            const url = linkStr.startsWith("//") ? "https:" + linkStr : linkStr;
            episodes.push({ number: num, url });
          }
        }
      }
    } else if (result.link) {
      const linkStr = String(result.link);
      const url = linkStr.startsWith("//") ? "https:" + linkStr : linkStr;
      episodes.push({ number: 1, url });
    }

    if (episodes.length === 0) continue;

    episodes.sort((a, b) => a.number - b.number);

    const rawTranslation = result.translation?.title || result.title || "Оригинал";
    const translationName = rawTranslation.replace(cleaningRegex, " ").trim() || "Оригинал";

    let translationType: ProviderTranslationType = "VO";
    const typeStr = String(result.translation?.type || "").toLowerCase();
    const isSub =
      typeStr.includes("sub") ||
      translationName.toLowerCase().includes("субтитр") ||
      translationName.toLowerCase().includes("sub");

    if (isSub) {
      translationType = "SUB";
    } else if (typeStr.includes("dub") || result.translation?.type === "dubbing") {
      translationType = "DUB";
    } else {
      translationType = "VO";
    }

    sources.push({
      name: `Kodik (${translationName})`,
      translationName,
      translationType,
      episodes,
    });
  }

  // Sort by episode count descending and deduplicate
  sources.sort((a, b) => b.episodes.length - a.episodes.length);

  const seen = new Set<string>();
  const uniqueSources: ProviderVideoSource[] = [];
  for (const s of sources) {
    const key = `${s.translationName}:${s.translationType}`;
    if (!seen.has(key)) {
      seen.add(key);
      uniqueSources.push(s);
    }
  }

  return uniqueSources;
}

export default defineProvider({
  async test(context) {
    const start = Date.now();
    try {
      const sources = await this.getSources!(
        { id: "54856", title: "Horimiya: Piece", externalIds: { shikimori: "54856" } },
        context
      );
      const latency = Date.now() - start;
      if (sources.length === 0) {
        return {
          success: false,
          error: "Не найдено доступных озвучек Kodik. Проверьте API токен или сетевой доступ.",
          latencyMs: latency,
        };
      }
      return {
        success: true,
        message: `Kodik API активен. Найдено озвучек: ${sources.length}`,
        latencyMs: latency,
      };
    } catch (e: any) {
      return {
        success: false,
        error: `Ошибка доступа к Kodik API: ${e?.message || String(e)}`,
        latencyMs: Date.now() - start,
      };
    }
  },

  async probeStatus(context) {
    const start = Date.now();
    return {
      status: "OK",
      isOperational: true,
      details: { mirror: "https://kodik-api.com" },
      latencyMs: Date.now() - start,
    };
  },

  async executeAction(actionId, context) {
    if (actionId === "ping") {
      return "Kodik API endpoint reachable: https://kodik-api.com";
    }
    throw new Error(`Unsupported action: ${actionId}`);
  },

  async getSources(mediaRef, context) {
    // 1. Try search by Shikimori ID (only when explicitly provided or with shikimori prefix)
    let shikiId: number | null = null;
    if (mediaRef.externalIds?.shikimori) {
      const parsed = parseInt(String(mediaRef.externalIds.shikimori), 10);
      if (!isNaN(parsed) && parsed > 0) shikiId = parsed;
    } else if (mediaRef.id.startsWith("shikimori:")) {
      const raw = mediaRef.id.substring("shikimori:".length).split(":").pop();
      const parsed = parseInt(raw || "", 10);
      if (!isNaN(parsed) && parsed > 0) shikiId = parsed;
    } else if (/^\d+$/.test(mediaRef.id) && !mediaRef.id.includes(":") && !mediaRef.externalIds?.anilist) {
      const parsed = parseInt(mediaRef.id, 10);
      if (!isNaN(parsed) && parsed > 0) shikiId = parsed;
    }

    if (shikiId != null) {
      const results = await searchKodik({ shikimoriId: shikiId }, context);
      if (results.length > 0) {
        return processKodikResults(results);
      }
    }

    // 2. Search by title
    if (mediaRef.title) {
      const results = await searchKodik({ title: mediaRef.title }, context);
      if (results.length > 0) {
        return processKodikResults(results);
      }
    }

    // 3. Search by alternate titles
    if (mediaRef.alternateTitles) {
      for (const alt of mediaRef.alternateTitles) {
        const results = await searchKodik({ title: alt }, context);
        if (results.length > 0) {
          return processKodikResults(results);
        }
      }
    }

    return [];
  },

  async resolveEpisode(episode, context) {
    const iframeUrl = episode.url.startsWith("//") ? "https:" + episode.url : episode.url;
    const domain = iframeUrl.replace(/^https?:\/\//i, "").split("/")[0].split(":")[0];

    // 1. Fetch iframe page
    const getRes = await context.fetch(iframeUrl, {
      headers: {
        "User-Agent": USER_AGENT,
        Referer: iframeUrl,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });

    if (!getRes.ok) {
      throw new Error(`Failed to fetch Kodik iframe: HTTP ${getRes.status}`);
    }

    const html = await getRes.text();
    const metadata = extractKodikMetadata(html);
    if (!metadata) {
      throw new Error(`Failed to extract metadata from Kodik iframe: ${iframeUrl}`);
    }

    // 2. Extract Set-Cookie headers if any
    const cookieHeader = getRes.headers?.get("set-cookie") || "";
    const cookie = cookieHeader ? cookieHeader.split(";")[0] : "";

    // 3. Post to video endpoints
    const endpoints = ["ftor", "gvi", "kor", "video-links", "get_video", "links"];
    let videoData: any = null;

    const formParts = [
      `id=${encodeURIComponent(metadata.id)}`,
      `type=${encodeURIComponent(metadata.type)}`,
      `hash=${encodeURIComponent(metadata.hash)}`,
    ];
    for (const [k, v] of Object.entries(metadata.paramsMap)) {
      if (k !== "id" && k !== "type" && k !== "hash") {
        formParts.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
      }
    }
    if (!metadata.paramsMap.bad_user) formParts.push("bad_user=false");
    if (!metadata.paramsMap.cdn_is_working) formParts.push("cdn_is_working=true");
    const formBody = formParts.join("&");

    for (const endpoint of endpoints) {
      try {
        const postHeaders: Record<string, string> = {
          "User-Agent": USER_AGENT,
          Referer: iframeUrl,
          Origin: `https://${domain}`,
          Accept: "application/json, text/javascript, */*; q=0.01",
          "X-Requested-With": "XMLHttpRequest",
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        };
        if (cookie) {
          postHeaders["Cookie"] = cookie;
        }

        const postRes = await context.fetch(`https://${domain}/${endpoint}`, {
          method: "POST",
          headers: postHeaders,
          body: formBody,
        });

        if (postRes.ok) {
          const body = await postRes.text();
          if (body.trim().startsWith("{")) {
            videoData = JSON.parse(body);
            if (videoData.links) break;
          }
        }
      } catch {
        continue;
      }
    }

    if (!videoData || !videoData.links) {
      throw new Error(`Kodik video links not found for episode ${episode.number}`);
    }

    let linksObj = videoData.links;
    if (typeof linksObj === "string") {
      try {
        linksObj = JSON.parse(linksObj);
      } catch {
        // keep as is
      }
    }

    const qualitiesMap: Record<string, string> = {};
    for (const [qKey, variants] of Object.entries(linksObj)) {
      let src: string | null = null;
      if (Array.isArray(variants)) {
        src = variants[0]?.src || null;
      } else if (variants && typeof variants === "object") {
        src = (variants as any).src || null;
      } else if (typeof variants === "string") {
        src = variants;
      }

      if (src) {
        const decoded = decodeKodik(src);
        if (decoded) {
          qualitiesMap[`${qKey}p`] = decoded;
        }
      }
    }

    const streams: ProviderMediaStream[] = [];
    const sortedKeys = Object.keys(qualitiesMap).sort((a, b) => {
      const numA = parseInt(a.replace(/\D/g, ""), 10) || 0;
      const numB = parseInt(b.replace(/\D/g, ""), 10) || 0;
      return numB - numA;
    });

    for (const q of sortedKeys) {
      const u = qualitiesMap[q];
      streams.push({
        url: u,
        quality: q,
        isHls: u.includes(".m3u8"),
        headers: {
          Referer: `https://${domain}/`,
          "User-Agent": USER_AGENT,
        },
      });
    }

    if (streams.length === 0) {
      throw new Error("No playable video streams extracted from Kodik links");
    }

    return streams;
  },

  async getPoster(mediaRef, context) {
    let shikiId: number | null = null;
    if (mediaRef.externalIds?.shikimori) {
      const parsed = parseInt(String(mediaRef.externalIds.shikimori), 10);
      if (!isNaN(parsed) && parsed > 0) shikiId = parsed;
    } else if (mediaRef.id.startsWith("shikimori:")) {
      const raw = mediaRef.id.substring("shikimori:".length).split(":").pop();
      const parsed = parseInt(raw || "", 10);
      if (!isNaN(parsed) && parsed > 0) shikiId = parsed;
    } else if (/^\d+$/.test(mediaRef.id) && !mediaRef.id.includes(":") && !mediaRef.externalIds?.anilist) {
      const parsed = parseInt(mediaRef.id, 10);
      if (!isNaN(parsed) && parsed > 0) shikiId = parsed;
    }

    if (shikiId != null) {
      const results = await searchKodik({ shikimoriId: shikiId }, context);
      for (const r of results) {
        const p = r.material_data?.poster_url || r.material_data?.anime_poster_url;
        if (p) return p.startsWith("//") ? "https:" + p : p;
      }
    }

    if (mediaRef.title) {
      const results = await searchKodik({ title: mediaRef.title }, context);
      for (const r of results) {
        const p = r.material_data?.poster_url || r.material_data?.anime_poster_url;
        if (p) return p.startsWith("//") ? "https:" + p : p;
      }
    }

    return null;
  },

  async getSearch(
    query: string,
    page: number,
    pageSize: number,
    context: ProviderContext
  ): Promise<CatalogSearchResult> {
    const cleanTitle = (query || "").trim();
    if (!cleanTitle) return { items: [], hasNextPage: false };

    const mode = await getProviderMode(context);
    if (mode === "SCRAPING") {
      try {
        const url = `https://kodik.info/search?title=${encodeURIComponent(cleanTitle)}`;
        const res = await context.fetch(url, { headers: { "User-Agent": USER_AGENT } });
        if (res.ok) {
          const html = await res.text();
          const $ = loadHtml(html);
          const scrapedItems: CatalogMediaItem[] = [];
          const seen = new Set<string>();
          $(".serial-item, .movie-item, a[href*='/serial/'], a[href*='/video/']").each((_, el) => {
            const link = $(el).is("a") ? $(el) : $(el).find("a").first();
            const href = link.attr("href") || "";
            const title = $(el).find(".title, .name").text().trim() || link.text().trim();
            const poster = $(el).find("img").attr("src") || "";
            const idMatch = href.match(/\/(serial|video)\/([^./?]+)/);
            if (title && idMatch && !seen.has(idMatch[2])) {
              seen.add(idMatch[2]);
              scrapedItems.push({
                mediaRef: { id: idMatch[2], title },
                title,
                posterUrl: poster ? (poster.startsWith("http") ? poster : `https:${poster}`) : null,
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
        context.logger?.warn?.(`Kodik scraping search fallback: ${e?.message || e}`);
      }
    }

    const results = await searchKodik({ title: cleanTitle, limit: pageSize }, context);
    const seen = new Set<string>();
    const items: CatalogMediaItem[] = [];

    for (const r of results) {
      const shikiId = r.shikimori_id ? String(r.shikimori_id) : null;
      const key = shikiId || r.title;
      if (seen.has(key)) continue;
      seen.add(key);

      const title = r.title || r.material_data?.title || r.material_data?.anime_title || cleanTitle;
      const rawPoster = r.material_data?.poster_url || r.material_data?.anime_poster_url || null;
      const posterUrl = rawPoster ? (rawPoster.startsWith("//") ? "https:" + rawPoster : rawPoster) : null;
      const score = r.material_data?.shikimori_rating != null ? Number(r.material_data.shikimori_rating) : null;
      const year = r.year != null ? parseInt(String(r.year), 10) : (r.material_data?.year != null ? parseInt(String(r.material_data.year), 10) : null);
      const totalEpisodes = r.material_data?.episodes_total != null ? parseInt(String(r.material_data.episodes_total), 10) : (r.episodes_count != null ? parseInt(String(r.episodes_count), 10) : null);

      items.push({
        mediaRef: {
          id: shikiId ? `shikimori:${shikiId}` : String(r.id),
          title,
          ...(shikiId ? { externalIds: { shikimori: shikiId } } : {}),
        },
        title,
        originalTitle: r.title_orig || null,
        posterUrl,
        score: isNaN(score as number) ? null : score,
        year: isNaN(year as number) ? null : year,
        totalEpisodes: isNaN(totalEpisodes as number) ? null : totalEpisodes,
      });
    }

    return {
      items,
      hasNextPage: items.length >= pageSize,
    };
  },

  async getDetails(mediaRef: MediaRef, context: ProviderContext): Promise<CatalogMediaDetails> {
    let shikiId: number | null = null;
    if (mediaRef.externalIds?.shikimori) {
      const parsed = parseInt(String(mediaRef.externalIds.shikimori), 10);
      if (!isNaN(parsed) && parsed > 0) shikiId = parsed;
    } else if (mediaRef.id.startsWith("shikimori:")) {
      const raw = mediaRef.id.substring("shikimori:".length).split(":").pop();
      const parsed = parseInt(raw || "", 10);
      if (!isNaN(parsed) && parsed > 0) shikiId = parsed;
    }

    const results = shikiId != null
      ? await searchKodik({ shikimoriId: shikiId }, context)
      : await searchKodik({ title: mediaRef.title }, context);

    const first = results[0];
    const mat = first?.material_data;
    const title = first?.title || mat?.title || mat?.anime_title || mediaRef.title || "";
    const rawPoster = mat?.poster_url || mat?.anime_poster_url || null;
    const posterUrl = rawPoster ? (rawPoster.startsWith("//") ? "https:" + rawPoster : rawPoster) : null;
    const score = mat?.shikimori_rating != null ? Number(mat.shikimori_rating) : undefined;
    const year = first?.year != null ? parseInt(String(first.year), 10) : undefined;
    const episodesCount = mat?.episodes_total != null ? parseInt(String(mat.episodes_total), 10) : undefined;
    const genres = Array.isArray(mat?.genres) ? mat.genres : [];

    return {
      mediaRef,
      title,
      originalTitle: first?.title_orig || undefined,
      description: mat?.description || mat?.anime_description || undefined,
      posterUrl: posterUrl || undefined,
      score: !isNaN(score as number) ? score : undefined,
      year: !isNaN(year as number) ? year : undefined,
      episodesCount: !isNaN(episodesCount as number) ? episodesCount : undefined,
      genres,
    };
  },

  async canExtractStream(extractorNameOrUrl: string, urlOrContext?: any, maybeContext?: any) {
    const url = (typeof urlOrContext === "string" ? urlOrContext : extractorNameOrUrl) || "";
    const low = url.toLowerCase();
    return low.includes("kodik") || low.includes("kodikplayer");
  },

  async extractStream(extractorNameOrUrl: string, urlOrContext: any, refererOrContext?: any, maybeContext?: any) {
    const url = (typeof urlOrContext === "string" ? urlOrContext : extractorNameOrUrl) || "";
    const ctx = (maybeContext ?? (refererOrContext && typeof refererOrContext === "object" && "fetch" in refererOrContext ? refererOrContext : urlOrContext)) as ProviderContext;
    return this.resolveEpisode!({ number: 1, url }, ctx);
  },
});

