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
import CryptoJS from "crypto-js";
import "@zenith/sdk/dispatcher";

export async function getProviderMode(context: ProviderContext): Promise<"API" | "SCRAPING"> {
  const mode = (await context.getSetting("providerMode"))?.trim();
  return mode === "SCRAPING" ? "SCRAPING" : "API";
}

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

export const CANDIDATE_MIRRORS = [
  "hdrezka.me",
  "rezka.ag",
  "hdrezka.ag",
  "hdrzk.org",
  "hdrezka.la",
  "hdrezka-home.tv",
];

const TRASH_CHARS = ["@", "#", "!", "^", "$"];
function generateCombos(chars: string[], len: number): string[] {
  if (len === 0) return [""];
  const sub = generateCombos(chars, len - 1);
  return chars.flatMap((c) => sub.map((sc) => c + sc));
}

const TRASH_CODES_SET = new Set<string>();
for (let i = 2; i <= 3; i++) {
  for (const combo of generateCombos(TRASH_CHARS, i)) {
    TRASH_CODES_SET.add(globalThis.btoa(combo));
  }
}

const STATIC_TRASH = ["//_//", "!!@@##$$%%^^&&**", "^~^", "_|_"];
const MARKERS = ["#@~^", "@#@^", "#@^", "^#@"];

export function clearTrash(data: string): string {
  let result = data.replace(/#h/g, "");
  if (!result || result.trim().length === 0) return "";
  if (result.startsWith("[") && result.includes("http")) return result;

  let working = result.split("//_//").join("");
  for (const code of TRASH_CODES_SET) {
    if (code) {
      working = working.split(code).join("");
    }
  }
  for (const t of STATIC_TRASH) {
    if (t) {
      working = working.split(t).join("");
    }
  }
  for (const m of MARKERS) {
    if (working.startsWith(m)) {
      working = working.substring(m.length);
    }
  }

  const cleaned = working.replace(/[^A-Za-z0-9+/=]/g, "");

  function tryDecode(input: string): string | null {
    try {
      const decoded = globalThis.atob(input);
      if (decoded.includes("http")) {
        return decoded;
      }
    } catch {
      // Ignored
    }
    return null;
  }

  const reversed = cleaned.split("").reverse().join("");
  return tryDecode(reversed) || tryDecode(cleaned) || working;
}

export function isPremiumQuality(q: string): boolean {
  const low = q.toLowerCase();
  return low.includes("pjs-prem-quality") || low.includes("prem-icon") || low.includes("ultra");
}

export function getQualityWeight(q: string): number {
  const low = q.toLowerCase();
  if (low.includes("ultra")) return 3000;
  if (low.includes("1080p")) return 2000;
  if (low.includes("720p")) return 1000;
  if (low.includes("480p")) return 500;
  if (low.includes("360p")) return 300;
  const num = parseInt(q.replace(/[^0-9]/g, ""), 10);
  return isNaN(num) ? 0 : num;
}

export function parseQualities(data: string, includePremium = true): Record<string, string> {
  const qualities: Record<string, string> = {};
  const unescaped = data.replace(/\\\//g, "/");
  const parts = unescaped.split(",");

  const qualityRegex = /^\[(.*?)\]/;
  const tagRegex = /<[^>]*>/g;

  for (const part of parts) {
    const trimmed = part.trim();
    const match = qualityRegex.exec(trimmed);
    if (!match) continue;

    const rawQuality = match[1];
    if (!includePremium && isPremiumQuality(rawQuality)) continue;

    const content = trimmed.substring(trimmed.indexOf("]") + 1).trim();
    const urls = content.split(" or ");

    const lowQ = rawQuality.toLowerCase();
    const isHighQuality = lowQ.includes("1080p") || lowQ.includes("ultra");

    const selectedUrl = isHighQuality
      ? urls.find((u) => u.endsWith(".mp4") && !u.includes(":hls:")) || urls[0]
      : urls.find((u) => u.includes(":hls:")) || urls[0];

    const cleanQuality = rawQuality.replace(tagRegex, "").trim();
    if (selectedUrl) {
      qualities[cleanQuality] = selectedUrl.trim();
    }
  }

  return qualities;
}

export function getBestQuality(qualities: Record<string, string>): string {
  const nonPrem = Object.keys(qualities).filter((k) => !isPremiumQuality(k));
  const pool = nonPrem.length > 0 ? nonPrem : Object.keys(qualities);
  if (pool.length === 0) return "";
  return pool.sort((a, b) => getQualityWeight(b) - getQualityWeight(a))[0];
}

export function cleanForSearch(query: string): string {
  if (typeof query !== "string") return "";
  return query
    .replace(/[()[\]{}«»"']/g, " ")
    .replace(/\s*:\s*/g, " ")
    .replace(/\s*-\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function getEffectiveMirror(context: ProviderContext): Promise<string> {
  const configured = (await context.getSetting("mirror"))?.trim();
  const raw = configured && configured.length > 0 ? configured : "hdrezka.me";
  return raw
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "")
    .trim();
}

export function isAnubisChallenge(html: string): boolean {
  return (
    html.includes("anubis_challenge") ||
    (html.includes("anubis") && html.includes("pass-challenge")) ||
    html.includes("anubis_base_prefix")
  );
}

export function solveAnubisChallenge(html: string): { challengeId: string; nonce: number } | null {
  const challengeMatch = /id=["']anubis_challenge["'][^>]*>(.*?)<\/(?:script|div)>/s.exec(html);
  if (!challengeMatch) return null;
  try {
    const root = JSON.parse(challengeMatch[1].trim());
    const randomData = root.challenge?.randomData;
    const difficulty = root.rules?.difficulty ?? 2;
    const challengeId = root.challenge?.id;
    if (!randomData || !challengeId) return null;

    const targetPrefix = "0".repeat(difficulty);
    let nonce = 0;
    while (nonce < 1000000) {
      const hash = CryptoJS.SHA256(`${randomData}${nonce}`).toString(CryptoJS.enc.Hex);
      if (hash.startsWith(targetPrefix)) {
        return { challengeId, nonce };
      }
      nonce++;
    }
  } catch {
    return null;
  }
  return null;
}

export function classifyTranslationType(name: string): ProviderTranslationType {
  const lower = name.toLowerCase();
  if (lower.includes("субтитр") || /\bsub\b/i.test(name)) {
    return "SUB";
  }
  if (lower.includes("дубляж") || /\bdub\b/i.test(name)) {
    return "DUB";
  }
  return "VO";
}

export async function getAuthCookies(
  context: ProviderContext,
  mirror: string
): Promise<string | null> {
  const manualCookies = (await context.getSetting("auth_cookies"))?.trim();
  if (manualCookies && manualCookies.length > 0) {
    return manualCookies;
  }

  const login = (await context.getSetting("login"))?.trim();
  const password = (await context.getSetting("password"))?.trim();
  if (!login || !password) {
    return null;
  }

  try {
    const cached = await context.storage?.get?.("hdrezka_session_cookies");
    if (cached && cached.trim().length > 0) {
      return cached;
    }
  } catch {
    // Storage access fallback
  }

  try {
    const loginUrl = `https://${mirror}/ajax/login/`;
    const res = await context.fetch(loginUrl, {
      method: "POST",
      headers: {
        "User-Agent": USER_AGENT,
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest",
        Referer: `https://${mirror}/`,
      },
      body: `login_name=${encodeURIComponent(login)}&login_password=${encodeURIComponent(password)}&login_not_save=0`,
    });

    if (res.ok) {
      const rawSetCookie = res.headers?.get?.("set-cookie");
      if (rawSetCookie) {
        const cookies = rawSetCookie
          .split(/,\s*(?=[a-zA-Z0-9_-]+=)/)
          .map((c) => c.split(";")[0].trim())
          .filter((c) => c.startsWith("dle_"))
          .join("; ");
        if (cookies) {
          try {
            await context.storage?.set?.("hdrezka_session_cookies", cookies);
          } catch {
            // Ignored
          }
          return cookies;
        }
      }
    }
  } catch {
    // Automated login error ignored
  }

  return null;
}

export async function fetchWithMirror(
  pathOrUrl: string,
  context: ProviderContext,
  init?: any
): Promise<{ text: string; mirror: string }> {
  const activeMirror = await getEffectiveMirror(context);
  const mirrors = [activeMirror, ...CANDIDATE_MIRRORS.filter((m) => m !== activeMirror)];

  let lastError: any = null;
  let blockedMirrorsCount = 0;

  for (const mirror of mirrors) {
    try {
      let relativePath = pathOrUrl;
      if (relativePath.startsWith("http://") || relativePath.startsWith("https://")) {
        try {
          const u = new URL(relativePath);
          relativePath = u.pathname + u.search + u.hash;
        } catch {
          // Keep as is if URL parse fails
        }
      }
      const url = relativePath.startsWith("http")
        ? relativePath
        : `https://${mirror}/${relativePath.replace(/^\/+/, "")}`;

      const authCookies = await getAuthCookies(context, mirror);
      const headers: Record<string, string> = {
        "User-Agent": USER_AGENT,
        Referer: `https://${mirror}/`,
        ...(authCookies ? { Cookie: authCookies } : {}),
        ...(init?.headers || {}),
      };

      const res = await context.fetch(url, { ...init, headers });
      if (!res.ok) {
        if (res.status === 403 || res.status === 451) {
          blockedMirrorsCount++;
          context.logger?.warn?.(`HDRezka mirror ${mirror} returned HTTP ${res.status} (blocked)`);
        }
        continue;
      }

      let body = "";
      if (typeof res.text === "function") {
        body = await res.text();
      } else if (typeof res.json === "function") {
        body = JSON.stringify(await res.json());
      }
      if (isAnubisChallenge(body)) {
        const solution = solveAnubisChallenge(body);
        if (solution) {
          const passUrl = `https://${mirror}/pass-challenge`;
          const passRes = await context.fetch(passUrl, {
            method: "POST",
            headers: {
              "User-Agent": USER_AGENT,
              "Content-Type": "application/x-www-form-urlencoded",
              Referer: url,
              ...(authCookies ? { Cookie: authCookies } : {}),
            },
            body: `challenge_id=${solution.challengeId}&nonce=${solution.nonce}`,
          });
          if (passRes.ok) {
            const retryRes = await context.fetch(url, { ...init, headers });
            if (retryRes.ok) {
              body = await retryRes.text();
            }
          }
        }
      }

      const isBlocked =
        body.includes("Ошибка доступа") ||
        body.includes("105") ||
        body.includes("Доступ ограничен") ||
        body.includes("доступ к сайту ограничен");

      if (isBlocked) {
        blockedMirrorsCount++;
        context.logger?.warn?.(`HDRezka mirror ${mirror} is blocked (Ошибка доступа 105)`);
        continue;
      }

      if (body) {
        if (mirror !== activeMirror) {
          try {
            await context.setSetting("mirror", mirror);
            context.logger?.info?.(`Switched HDRezka active mirror to: ${mirror}`);
          } catch {
            // Ignored
          }
        }
        return { text: body, mirror };
      }
    } catch (e: any) {
      lastError = e;
    }
  }

  if (blockedMirrorsCount > 0 && blockedMirrorsCount >= mirrors.length) {
    throw new Error(
      "Все зеркала HDRezka заблокированы (Ошибка доступа 105). Укажите рабочее зеркало в настройках провайдера."
    );
  }

  throw lastError || new Error(`Все зеркала HDRezka недоступны для ${pathOrUrl}`);
}

export function parseInlineItems(html: string, mirror: string): CatalogMediaItem[] {
  if (!html) return [];
  const $ = loadHtml(html);
  const elements = $(".b-content__inline_item");
  const items: CatalogMediaItem[] = [];

  elements.each((_, el) => {
    const $el = $(el);
    const link = $el.find(".b-content__inline_item-link a").first().length
      ? $el.find(".b-content__inline_item-link a").first()
      : $el.find("a").first();
    const href = link.attr("href") || "";
    const title = link.text().trim();
    if (!title && !href) return;

    const img = $el.find("img").first();
    const rawImg = img.attr("src") || img.attr("data-src") || null;
    let posterUrl: string | null = null;
    if (rawImg) {
      if (rawImg.startsWith("//")) posterUrl = `https:${rawImg}`;
      else if (rawImg.startsWith("/")) posterUrl = `https://${mirror}${rawImg}`;
      else posterUrl = rawImg;
    }

    const misc = $el.find(".b-content__inline_item-misc").text().trim();
    const yearMatch = misc.match(/\b(19\d\d|20\d\d)\b/);
    const year = yearMatch ? parseInt(yearMatch[1], 10) : null;

    items.push({
      mediaRef: {
        id: href,
        title,
      },
      title,
      posterUrl,
      score: null,
      year,
    });
  });

  return items;
}

export default defineProvider({
  async test(context) {
    const start = Date.now();
    try {
      const { text, mirror } = await fetchWithMirror("search/?do=search&subaction=search&q=Horimiya", context);
      const latency = Date.now() - start;
      if (text.length > 0) {
        return {
          success: true,
          message: `HDRezka зеркало ${mirror} отвечает нормально`,
          latencyMs: latency,
        };
      }
      return {
        success: false,
        error: `Пустой ответ от зеркала ${mirror}`,
        latencyMs: latency,
      };
    } catch (e: any) {
      return {
        success: false,
        error: `Ошибка доступа к HDRezka: ${e?.message || String(e)}`,
        latencyMs: Date.now() - start,
      };
    }
  },

  async probeStatus(context) {
    const start = Date.now();
    const mirror = await getEffectiveMirror(context);
    const authCookies = (await context.getSetting("auth_cookies"))?.trim();
    const login = (await context.getSetting("login"))?.trim();
    return {
      status: "OK",
      isOperational: true,
      details: {
        mirror,
        hasAuth: Boolean(authCookies || login),
      },
      latencyMs: Date.now() - start,
    };
  },

  async executeAction(actionId, context) {
    if (actionId === "ping") {
      const mirror = await getEffectiveMirror(context);
      return `HDRezka active mirror: ${mirror}`;
    }
    if (actionId === "rotate_mirror") {
      const { mirror } = await fetchWithMirror("films/best/", context);
      return `HDRezka switched to mirror: ${mirror}`;
    }
    throw new Error(`Unsupported action: ${actionId}`);
  },

  async getSources(mediaRef, context) {
    const animeName = mediaRef.title || "";
    const cleanEn = cleanForSearch(animeName);
    const queries = [animeName, cleanEn].filter(Boolean);

    let pageHtml: string | null = null;
    let activeMirror = await getEffectiveMirror(context);

    for (const q of queries) {
      try {
        const searchPath = `search/?do=search&subaction=search&q=${encodeURIComponent(q)}`;
        const { text, mirror } = await fetchWithMirror(searchPath, context);
        activeMirror = mirror;

        const $ = loadHtml(text);
        const items = $(".b-content__inline_item");

        if (items.length > 0) {
          const firstLink = items.first().find("a").attr("href");
          if (firstLink) {
            const pageRes = await fetchWithMirror(firstLink, context);
            pageHtml = pageRes.text;
            activeMirror = pageRes.mirror;
            break;
          }
        } else if ($("#post_id").length > 0) {
          pageHtml = text;
          break;
        }
      } catch {
        // Try next query
      }
    }

    if (!pageHtml) return [];

    const $ = loadHtml(pageHtml);
    const postId = $("#post_id").val() || $("#post_id").attr("value");
    if (!postId) return [];

    const isSeries =
      pageHtml.includes("initCDNSeriesEvents") ||
      $(".b-simple_episode__item").length > 0;

    const translators: Record<string, string> = {};
    const translatorElements = $("#translators-list li");

    if (translatorElements.length > 0) {
      translatorElements.each((_, el) => {
        const $el = $(el);
        const tId = $el.attr("data-translator_id") || "";
        const tName = $el.text().trim();
        if (tId) translators[tId] = tName;
      });
    } else {
      translators["default"] = "По умолчанию";
    }

    const activeTranslatorId =
      $("#translators-list li.active").attr("data-translator_id") || "";

    const sources: ProviderVideoSource[] = [];

    for (const [tId, tName] of Object.entries(translators)) {
      const actualTId = tId === "default" ? "" : tId;
      const tType = classifyTranslationType(tName);

      if (isSeries) {
        let episodesHtml = "";
        if (actualTId === activeTranslatorId || Object.keys(translators).length === 1) {
          const listHtml = $(`#simple-episodes-list-${actualTId}`).html();
          episodesHtml = listHtml || $(".b-simple_episode__item").parent().html() || "";
        } else {
          try {
            const epRes = await fetchWithMirror("ajax/get_cdn_series/", context, {
              method: "POST",
              headers: {
                "User-Agent": USER_AGENT,
                "Content-Type": "application/x-www-form-urlencoded",
              },
              body: `id=${postId}&translator_id=${actualTId}&action=get_episodes`,
            });
            const obj = JSON.parse(epRes.text);
            episodesHtml = obj.episodes || "";
          } catch {
            // Ignored
          }
        }

        if (episodesHtml) {
          const $ep = loadHtml(episodesHtml);
          const epItems = $ep(".b-simple_episode__item");
          const episodes: ProviderEpisode[] = [];

          epItems.each((_, el) => {
            const $item = $ep(el);
            const sId = $item.attr("data-season_id") || "";
            const eId = $item.attr("data-episode_id") || "";
            const num = parseInt(eId, 10) || parseInt($item.text().replace(/[^0-9]/g, ""), 10) || 1;

            if (sId && eId) {
              const url = `hdrezka://${postId}/${actualTId || "default"}/${sId}/${eId}`;
              episodes.push({ number: num, url });
            }
          });

          if (episodes.length > 0) {
            sources.push({
              name: "HDRezka",
              translationName: tName,
              translationType: tType,
              episodes: episodes.sort((a, b) => a.number - b.number),
            });
          }
        }
      } else {
        // Single movie
        try {
          const timestamp = Date.now();
          const targetPath = `ajax/get_cdn_series/?t=${timestamp}`;
          const streamRes = await fetchWithMirror(targetPath, context, {
            method: "POST",
            headers: {
              "User-Agent": USER_AGENT,
              "Content-Type": "application/x-www-form-urlencoded",
            },
            body: `id=${postId}&translator_id=${actualTId}&action=get_movie`,
          });

          const obj = JSON.parse(streamRes.text);
          const urlStr = obj.url || "";
          if (urlStr) {
            const decoded = clearTrash(urlStr);
            const qualities = parseQualities(decoded);
            const bestQ = getBestQuality(qualities);
            const bestUrl = qualities[bestQ];

            if (bestUrl) {
              sources.push({
                name: "HDRezka",
                translationName: tName,
                translationType: tType,
                episodes: [{ number: 1, url: bestUrl }],
              });
            }
          }
        } catch {
          // Ignored
        }
      }
    }

    return sources;
  },

  async resolveEpisode(episode, context) {
    const url = episode.url;
    if (!url.startsWith("hdrezka://")) {
      return [
        {
          url,
          quality: "Auto",
          isHls: url.includes(".m3u8"),
        },
      ];
    }

    const parts = url.replace("hdrezka://", "").split("/");
    if (parts.length < 2) return [];

    const postId = parts[0];
    const translatorId = parts[1] === "default" ? "" : parts[1];
    const season = parts.length >= 4 ? parts[2] : null;
    const epNum = parts.length >= 4 ? parts[3] : null;

    const timestamp = Date.now();
    const action = season ? "get_stream" : "get_movie";
    const postPath = `ajax/get_cdn_series/?t=${timestamp}`;

    let body = `id=${postId}&translator_id=${translatorId}&action=${action}`;
    if (season) body += `&season=${season}`;
    if (epNum) body += `&episode=${epNum}`;

    let resText = "";
    try {
      const res = await fetchWithMirror(postPath, context, {
        method: "POST",
        headers: {
          "User-Agent": USER_AGENT,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body,
      });
      resText = res.text;
    } catch {
      return [];
    }

    let obj: any = null;
    try {
      obj = JSON.parse(resText);
    } catch {
      return [];
    }

    if (!obj || obj.success === false) return [];

    const urlStr = obj.url || "";
    if (!urlStr) return [];

    const manualCookies = (await context.getSetting("auth_cookies"))?.trim();
    const login = (await context.getSetting("login"))?.trim();
    const hasAuth = Boolean(manualCookies || login);
    const decoded = clearTrash(urlStr);
    const qualities = parseQualities(decoded, hasAuth);

    const streams: ProviderMediaStream[] = [];
    for (const [q, u] of Object.entries(qualities)) {
      streams.push({
        url: u,
        quality: q,
        isHls: u.includes(".m3u8"),
      });
    }

    return streams.sort((a, b) => getQualityWeight(b.quality || "") - getQualityWeight(a.quality || ""));
  },

  async getSearch(query, page, pageSize, context) {
    const cleanQuery = cleanForSearch(query || "");
    if (!cleanQuery) return { items: [], hasNextPage: false };

    const mode = await getProviderMode(context);
    if (mode === "API") {
      try {
        const ajaxPath = `engine/ajax/search.php?q=${encodeURIComponent(cleanQuery)}`;
        const { text, mirror } = await fetchWithMirror(ajaxPath, context);
        const items = parseInlineItems(text, mirror);
        if (items.length > 0) {
          return {
            items: items.slice(0, pageSize),
            hasNextPage: items.length >= pageSize,
          };
        }
      } catch {
        // Fallback to scraping
      }
    }

    try {
      const searchPath = `search/?do=search&subaction=search&q=${encodeURIComponent(cleanQuery)}&page=${page}`;
      const { text, mirror } = await fetchWithMirror(searchPath, context);
      const items = parseInlineItems(text, mirror);
      return {
        items,
        hasNextPage: items.length >= pageSize,
      };
    } catch {
      return { items: [], hasNextPage: false };
    }
  },

  async getHomeSections(context: ProviderContext): Promise<CatalogSection[]> {
    try {
      const popRes = await fetchWithMirror("films/best/", context);
      const popItems = parseInlineItems(popRes.text, popRes.mirror);
      const latestRes = await fetchWithMirror("new/", context);
      const latestItems = parseInlineItems(latestRes.text, latestRes.mirror);
      return [
        { title: "Популярные фильмы и сериалы", items: popItems.slice(0, 20) },
        { title: "Новинки", items: latestItems.slice(0, 20) },
      ];
    } catch {
      return [];
    }
  },

  async getPopular(page: number, pageSize: number, context: ProviderContext): Promise<CatalogMediaItem[]> {
    try {
      const { text, mirror } = await fetchWithMirror(`films/best/?page=${page}`, context);
      return parseInlineItems(text, mirror).slice(0, pageSize);
    } catch {
      return [];
    }
  },

  async getLatest(page: number, pageSize: number, context: ProviderContext): Promise<CatalogMediaItem[]> {
    try {
      const { text, mirror } = await fetchWithMirror(`new/?page=${page}`, context);
      return parseInlineItems(text, mirror).slice(0, pageSize);
    } catch {
      return [];
    }
  },

  async getDetails(mediaRef, context) {
    let pageHtml: string | null = null;
    let activeMirror = await getEffectiveMirror(context);

    if (mediaRef.id && (mediaRef.id.startsWith("http") || mediaRef.id.includes("/"))) {
      try {
        const res = await fetchWithMirror(mediaRef.id, context);
        pageHtml = res.text;
        activeMirror = res.mirror;
      } catch {
        pageHtml = null;
      }
    }

    if (!pageHtml) {
      const cleanName = cleanForSearch(mediaRef.title || "");
      if (cleanName) {
        try {
          const searchPath = `search/?do=search&subaction=search&q=${encodeURIComponent(cleanName)}`;
          const { text, mirror } = await fetchWithMirror(searchPath, context);
          const $ = loadHtml(text);
          const firstLink = $(".b-content__inline_item a").first().attr("href");
          if (firstLink) {
            const res = await fetchWithMirror(firstLink, context);
            pageHtml = res.text;
            activeMirror = res.mirror;
          }
        } catch {
          pageHtml = null;
        }
      }
    }

    if (!pageHtml) {
      return {
        mediaRef,
        title: mediaRef.title || "",
      };
    }

    const $ = loadHtml(pageHtml);
    const title = $(".b-post__title h1").text().trim() || mediaRef.title || "";
    const origTitle = $(".b-post__origtitle").text().trim() || null;
    const desc = $(".b-post__description_text").text().trim() || null;
    const img = $(".b-sidecover img").first();
    const rawImg = img.attr("src") || img.attr("data-src") || null;
    let posterUrl: string | null = null;
    if (rawImg) {
      if (rawImg.startsWith("//")) posterUrl = `https:${rawImg}`;
      else if (rawImg.startsWith("/")) posterUrl = `https://${activeMirror}${rawImg}`;
      else posterUrl = rawImg;
    }

    return {
      mediaRef: {
        ...mediaRef,
        title,
      },
      title,
      originalTitle: origTitle,
      description: desc,
      posterUrl,
    };
  },

  async getPoster(mediaRef, context) {
    const cleanName = cleanForSearch(mediaRef.title || "");
    if (!cleanName) return null;

    try {
      const searchPath = `search/?do=search&subaction=search&q=${encodeURIComponent(cleanName)}`;
      const { text, mirror } = await fetchWithMirror(searchPath, context);
      const $ = loadHtml(text);
      const img = $(".b-content__inline_item img").first().length
        ? $(".b-content__inline_item img").first()
        : $(".b-sidecover img").first();

      const src = img.attr("src") || img.attr("data-src") || null;
      if (!src) return null;
      if (src.startsWith("//")) return `https:${src}`;
      if (src.startsWith("/")) return `https://${mirror}${src}`;
      return src;
    } catch {
      return null;
    }
  },
});
