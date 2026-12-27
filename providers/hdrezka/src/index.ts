import { defineProvider } from "@zenith-anime/sdk/provider";
import { loadHtml } from "@zenith-anime/sdk/dom";
import {
  buildMirrorList,
  classifyTranslationType,
  cleanForSearch,
  extractQueryCandidates,
  fetchWithMirrors,
  formatHttpError,
  mergeCookies,
  normalizeBaseUrl,
  parseIntSafe,
  resolveUrl,
  runProbe,
  runTest,
  safeJsonParse,
  sha256Hex,
  type FetchInit,
  type ProviderContext,
  type ProviderEpisode,
  type ProviderMediaStream,
  type ProviderVideoSource,
} from "@zenith-anime/sdk";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const DEFAULT_MIRROR = "https://hdrezka.website";

export const CANDIDATE_MIRRORS = [
  "https://hdrezka.website",
  "https://hdrezka-home.tv",
  "https://rezka.pub",
  "https://hdrezka.club",
  "https://rezka-kz.tv",
  "https://rezka-ua.pub",
  "https://hdrezka.sh",
  "https://rezkery.com",
  "https://rezka.ag",
  "https://hdrezka.ag",
  "https://hdrezka.me",
  "https://hdrezka.sb",
  "https://hdrezka.la",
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
  const result = data.replace(/#h/g, "");
  if (!result || result.trim().length === 0) return "";
  if (result.startsWith("[") && result.includes("http")) return result;

  let working = result.split("//_//").join("");
  for (const code of TRASH_CODES_SET) {
    if (code) working = working.split(code).join("");
  }
  for (const t of STATIC_TRASH) {
    if (t) working = working.split(t).join("");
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
      if (decoded.includes("http")) return decoded;
    } catch {
      return null;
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
  return parseIntSafe(q.replace(/[^0-9]/g, "")) ?? 0;
}

export function parseQualities(data: string, includePremium = true): Record<string, string> {
  const qualities: Record<string, string> = {};
  const unescaped = data.replace(/\\\//g, "/");
  const qualityRegex = /^\[(.*?)\]/;
  const tagRegex = /<[^>]*>/g;

  for (const part of unescaped.split(",")) {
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

export async function getEffectiveMirror(context: ProviderContext): Promise<string> {
  const raw = (await context.getMirror(DEFAULT_MIRROR)).trim();
  return normalizeBaseUrl(raw || DEFAULT_MIRROR);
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

  const root = safeJsonParse<{
    challenge?: { id?: string; randomData?: string };
    rules?: { difficulty?: number };
  }>(challengeMatch[1].trim());
  const randomData = root?.challenge?.randomData;
  const challengeId = root?.challenge?.id;
  const difficulty = root?.rules?.difficulty ?? 2;
  if (!randomData || !challengeId) return null;

  const targetPrefix = "0".repeat(difficulty);
  for (let nonce = 0; nonce < 1_000_000; nonce++) {
    if (sha256Hex(`${randomData}${nonce}`).startsWith(targetPrefix)) {
      return { challengeId, nonce };
    }
  }
  return null;
}

export function isBlockedResponse(body: string): boolean {
  return (
    body.includes("Ошибка доступа") ||
    /ошибка\s+доступа\s*\(?105\)?/i.test(body) ||
    /\berror\s*105\b/i.test(body) ||
    body.includes("Доступ ограничен") ||
    body.includes("доступ к сайту ограничен")
  );
}

export async function getAuthCookies(
  context: ProviderContext,
  mirror: string
): Promise<string | null> {
  const manualCookies = (await context.getSetting("auth_cookies"))?.trim();
  if (manualCookies) return manualCookies;

  const login = (await context.getSetting("login"))?.trim();
  const password = (await context.getSetting("password"))?.trim();
  if (!login || !password) return null;

  try {
    const cached = await context.storage.get("hdrezka_session_cookies");
    if (cached && cached.trim().length > 0) return cached;
  } catch {
    // Storage unavailable; proceed with fresh login.
  }

  try {
    const base = normalizeBaseUrl(mirror);
    const res = await context.fetch(`${base}/ajax/login/`, {
      method: "POST",
      headers: {
        "User-Agent": USER_AGENT,
        "X-Requested-With": "XMLHttpRequest",
        Referer: `${base}/`,
      },
      form: {
        login_name: login,
        login_password: password,
        login_not_save: 0,
      },
    });

    if (res.ok) {
      const dleSetCookies = res.headers
        .getSetCookie()
        .filter((c) => c.trim().startsWith("dle_"));
      const cookies = mergeCookies("", dleSetCookies);
      if (cookies) {
        try {
          await context.storage.set("hdrezka_session_cookies", cookies);
        } catch {
          // Non-fatal if storage persistence fails.
        }
        return cookies;
      }
    }
  } catch {
    return null;
  }

  return null;
}

function toRelativePath(pathOrUrl: string): string {
  if (pathOrUrl.startsWith("http://") || pathOrUrl.startsWith("https://")) {
    try {
      const u = new URL(pathOrUrl);
      return `${u.pathname}${u.search}${u.hash}`;
    } catch {
      return pathOrUrl;
    }
  }
  return pathOrUrl;
}

export async function fetchWithMirror(
  pathOrUrl: string,
  context: ProviderContext,
  init?: FetchInit
): Promise<{ text: string; mirror: string }> {
  const activeMirror = await getEffectiveMirror(context);
  const mirrors = buildMirrorList(activeMirror, CANDIDATE_MIRRORS);
  const relativePath = toRelativePath(pathOrUrl);
  let blockedMirrorsCount = 0;

  try {
    const { mirror, result } = await fetchWithMirrors(
      mirrors,
      async (candidateMirror) => {
        const url = relativePath.startsWith("http")
          ? relativePath
          : `${candidateMirror}/${relativePath.replace(/^\/+/, "")}`;
        const authCookies = await getAuthCookies(context, candidateMirror);
        const headers: Record<string, string> = {
          "User-Agent": USER_AGENT,
          Referer: `${candidateMirror}/`,
          ...(authCookies ? { Cookie: authCookies } : {}),
          ...(init?.headers ?? {}),
        };

        const res = await context.fetch(url, {
          ...init,
          headers,
          timeoutMillis: init?.timeoutMillis ?? 4000,
        });
        if (!res.ok) {
          if (res.status === 403 || res.status === 451) {
            blockedMirrorsCount++;
            context.logger.warn(`HDRezka mirror ${candidateMirror} returned HTTP ${res.status} (blocked)`);
          }
          throw new Error(await formatHttpError(res));
        }

        let body = await res.text();
        if (isAnubisChallenge(body)) {
          const solution = solveAnubisChallenge(body);
          if (solution) {
            const passRes = await context.fetch(`${candidateMirror}/pass-challenge`, {
              method: "POST",
              headers: {
                "User-Agent": USER_AGENT,
                Referer: url,
                ...(authCookies ? { Cookie: authCookies } : {}),
              },
              form: {
                challenge_id: solution.challengeId,
                nonce: solution.nonce,
              },
            });
            if (passRes.ok) {
              const retryRes = await context.fetch(url, { ...init, headers });
              if (retryRes.ok) {
                body = await retryRes.text();
              }
            }
          }
        }

        if (isAnubisChallenge(body)) {
          throw new Error(
            "Зеркало HDRezka защищено anti-bot проверкой (Anubis). Укажите cookie сессии в настройках провайдера."
          );
        }

        if (isBlockedResponse(body)) {
          blockedMirrorsCount++;
          context.logger.warn(`HDRezka mirror ${candidateMirror} is blocked (Ошибка доступа 105)`);
          throw new Error("Ошибка доступа 105");
        }

        if (!body) {
          throw new Error(`Empty response from ${candidateMirror}`);
        }

        return body;
      },
      {
        logger: context.logger,
        onMirrorSuccess: async (mirror) => {
          if (mirror !== activeMirror) {
            try {
              await context.setSetting("mirror", mirror);
              context.logger.info(`Switched HDRezka active mirror to: ${mirror}`);
            } catch {
              // Setting persistence is best-effort.
            }
          }
        },
      }
    );

    return { text: result, mirror };
  } catch (err) {
    if (blockedMirrorsCount > 0 && blockedMirrorsCount >= mirrors.length) {
      throw new Error(
        "Все зеркала HDRezka заблокированы (Ошибка доступа 105). Укажите рабочее зеркало в настройках провайдера."
      );
    }
    throw err;
  }
}

export default defineProvider({
  async test(context) {
    return runTest(async () => {
      try {
        const { text, mirror } = await fetchWithMirror(
          "search/?do=search&subaction=search&q=Horimiya",
          context
        );
        if (text.length > 0) {
          return `HDRezka зеркало ${mirror} отвечает нормально`;
        }
      } catch {
        // Fallback to live AJAX search when /search/ returns 404 on guest mirrors.
      }
      const { text, mirror } = await fetchWithMirror(
        "engine/ajax/search.php?q=Horimiya",
        context,
        { headers: { "X-Requested-With": "XMLHttpRequest" } }
      );
      if (text.length > 0) {
        return `HDRezka зеркало ${mirror} отвечает нормально`;
      }
      return { ok: false, message: `Пустой ответ от зеркала ${mirror}` };
    });
  },

  async probeStatus(context) {
    return runProbe(async () => {
      const mirror = await getEffectiveMirror(context);
      const authCookies = (await context.getSetting("auth_cookies"))?.trim();
      const login = (await context.getSetting("login"))?.trim();
      return {
        ok: true,
        details: {
          mirror,
          hasAuth: String(Boolean(authCookies || login)),
        },
      };
    });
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
    const queries = extractQueryCandidates(mediaRef, { includeCleaned: true });
    let pageHtml: string | null = null;

    for (const q of queries) {
      let firstLink: string | undefined;
      try {
        const searchPath = `search/?do=search&subaction=search&q=${encodeURIComponent(q)}`;
        const { text } = await fetchWithMirror(searchPath, context);
        const $ = loadHtml(text);
        const items = $(".b-content__inline_item");
        if (items.length > 0) {
          firstLink = items.first().find("a").attr("href");
        } else if ($("#post_id").length > 0) {
          pageHtml = text;
          break;
        }
      } catch {
        // Fall through to AJAX live search.
      }

      if (!firstLink) {
        try {
          const ajaxPath = `engine/ajax/search.php?q=${encodeURIComponent(q)}`;
          const { text } = await fetchWithMirror(ajaxPath, context, {
            headers: { "X-Requested-With": "XMLHttpRequest" },
          });
          const $ = loadHtml(text);
          firstLink = $(".b-search__section_list a").first().attr("href");
        } catch {
          continue;
        }
      }

      if (firstLink) {
        try {
          const pageRes = await fetchWithMirror(firstLink, context);
          pageHtml = pageRes.text;
          break;
        } catch {
          continue;
        }
      }
    }

    if (!pageHtml) return [];

    const $ = loadHtml(pageHtml);
    const postId = String($("#post_id").val() || $("#post_id").attr("value") || "").trim();
    if (!postId) return [];

    const isSeries =
      pageHtml.includes("initCDNSeriesEvents") || $(".b-simple_episode__item").length > 0;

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
      translators.default = "По умолчанию";
    }

    const activeTranslatorId = $("#translators-list li.active").attr("data-translator_id") || "";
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
              form: {
                id: postId,
                translator_id: actualTId,
                action: "get_episodes",
              },
            });
            const obj = safeJsonParse<{ episodes?: string }>(epRes.text);
            episodesHtml = obj?.episodes || "";
          } catch {
            episodesHtml = "";
          }
        }

        if (episodesHtml) {
          const $ep = loadHtml(episodesHtml);
          const episodes: ProviderEpisode[] = [];

          $ep(".b-simple_episode__item").each((_, el) => {
            const $item = $ep(el);
            const sId = $item.attr("data-season_id") || "";
            const eId = $item.attr("data-episode_id") || "";
            const num =
              parseIntSafe(eId) ?? parseIntSafe($item.text().replace(/[^0-9]/g, "")) ?? 1;

            if (sId && eId) {
              episodes.push({
                number: num,
                url: `hdrezka://${postId}/${actualTId || "default"}/${sId}/${eId}`,
              });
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
        try {
          const streamRes = await fetchWithMirror(`ajax/get_cdn_series/?t=${Date.now()}`, context, {
            method: "POST",
            form: {
              id: postId,
              translator_id: actualTId,
              action: "get_movie",
            },
          });

          const obj = safeJsonParse<{ url?: string }>(streamRes.text);
          if (obj?.url) {
            const decoded = clearTrash(obj.url);
            const qualities = parseQualities(decoded);
            const bestUrl = qualities[getBestQuality(qualities)];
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
          continue;
        }
      }
    }

    return sources;
  },

  async resolveEpisode(episode, context) {
    const url = episode.url;
    if (!url.startsWith("hdrezka://")) {
      return [{ url, quality: "Auto", isHls: url.includes(".m3u8") }];
    }

    const parts = url.replace("hdrezka://", "").split("/");
    if (parts.length < 2) return [];

    const postId = parts[0];
    const translatorId = parts[1] === "default" ? "" : parts[1];
    const season = parts.length >= 4 ? parts[2] : null;
    const epNum = parts.length >= 4 ? parts[3] : null;

    let resText = "";
    try {
      const res = await fetchWithMirror(`ajax/get_cdn_series/?t=${Date.now()}`, context, {
        method: "POST",
        form: {
          id: postId,
          translator_id: translatorId,
          action: season ? "get_stream" : "get_movie",
          ...(season ? { season } : {}),
          ...(epNum ? { episode: epNum } : {}),
        },
      });
      resText = res.text;
    } catch {
      return [];
    }

    const obj = safeJsonParse<{ success?: boolean; url?: string }>(resText);
    if (!obj || obj.success === false || !obj.url) return [];

    const manualCookies = (await context.getSetting("auth_cookies"))?.trim();
    const login = (await context.getSetting("login"))?.trim();
    const hasAuth = Boolean(manualCookies || login);
    const qualities = parseQualities(clearTrash(obj.url), hasAuth);

    const streams: ProviderMediaStream[] = Object.entries(qualities).map(([q, u]) => ({
      url: u,
      quality: q,
      isHls: u.includes(".m3u8"),
    }));

    return streams.sort(
      (a, b) => getQualityWeight(b.quality || "") - getQualityWeight(a.quality || "")
    );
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
      return resolveUrl(mirror, src);
    } catch {
      return null;
    }
  },

  async getAccountProfile(context) {
    const manualCookies = (await context.getSetting("auth_cookies"))?.trim();
    const login = (await context.getSetting("login"))?.trim();
    const password = (await context.getSetting("password"))?.trim();
    if (manualCookies) {
      return {
        isAuthenticated: true,
        username: login || "Cookie session",
        displayName: login || "Аккаунт HDRezka",
        statusText: "Сессия по cookies",
        method: "COOKIES",
      };
    }
    if (login && password) {
      return {
        isAuthenticated: true,
        username: login,
        displayName: login,
        statusText: "Сохранены логин и пароль",
        method: "LOGIN_PASSWORD",
      };
    }
    return { isAuthenticated: false };
  },

  async authenticate(method, payload, context) {
    if (method === "COOKIES") {
      const cookies = (payload.cookies || "").trim();
      if (!cookies) throw new Error("Вставьте cookies авторизации HDRezka");
      await context.setSetting("auth_cookies", cookies);
      return {
        isAuthenticated: true,
        username: "Cookie session",
        displayName: "Аккаунт HDRezka",
        statusText: "Сессия по cookies",
        method: "COOKIES",
      };
    }
    if (method === "LOGIN_PASSWORD") {
      const login = (payload.login || "").trim();
      const password = payload.password || "";
      if (!login || !password) throw new Error("Укажите логин и пароль HDRezka");
      await context.setSetting("login", login);
      await context.setSetting("password", password);
      try {
        await context.storage.delete("hdrezka_session_cookies");
      } catch {
        // Non-fatal if storage is unavailable.
      }
      return {
        isAuthenticated: true,
        username: login,
        displayName: login,
        statusText: "Сохранены логин и пароль",
        method: "LOGIN_PASSWORD",
      };
    }
    throw new Error(`Метод ${method} не поддерживается HDRezka`);
  },

  async logout(context) {
    await context.setSetting("auth_cookies", "");
    await context.setSetting("login", "");
    await context.setSetting("password", "");
    try {
      await context.storage.delete("hdrezka_session_cookies");
    } catch {
      // Non-fatal if storage is unavailable.
    }
  },
});
