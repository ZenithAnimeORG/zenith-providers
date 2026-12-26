import { defineProvider } from "@zenith-anime/sdk/provider";
import {
  classifyTranslationType,
  extractBalancedJson,
  getNumericExternalId,
  normalizeBaseUrl,
  parseIntSafe,
  resolveUrl,
  runProbe,
  runTest,
  safeJson,
  type MediaRef,
  type ProviderContext,
  type ProviderEpisode,
  type ProviderMediaStream,
  type ProviderVideoSource,
  type SkipInterval,
} from "@zenith-anime/sdk";

export { classifyTranslationType };

const DEFAULT_BASE_URL = "https://wwwanitype.fun";
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

export async function getBaseUrl(context: ProviderContext): Promise<string> {
  const configured = (await context.getSetting("domain"))?.trim();
  const base = configured && configured.startsWith("http") ? configured : DEFAULT_BASE_URL;
  return `${normalizeBaseUrl(base)}/`;
}

export async function getAccessToken(context: ProviderContext): Promise<string | null> {
  const token = (await context.getSetting("access_token"))?.trim();
  return token && token.length > 0 ? token : null;
}

export function extractNumericId(mediaRef: MediaRef): number | null {
  return getNumericExternalId(mediaRef, ["shikimori", "mal", "anitype"], { allowBareId: true });
}

export function unescapeJsString(s: string): string {
  return s
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\")
    .replace(/\\\//g, "/")
    .replace(/\\n/g, "\n")
    .replace(/\\t/g, "\t")
    .replace(/\\r/g, "\r");
}

export function parseOtherAnimeInfo(html: string): any[] {
  const scriptRegex = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let concatenated = "";
  let match: RegExpExecArray | null;

  while ((match = scriptRegex.exec(html)) !== null) {
    const content = match[1] || "";
    if (content.includes("__next_f.push")) {
      const pushRegex = /__next_f\.push\(\[\d+,\s*"(.*?)"\]\)/gs;
      let pushMatch: RegExpExecArray | null;
      while ((pushMatch = pushRegex.exec(content)) !== null) {
        concatenated += unescapeJsString(pushMatch[1] || "");
      }
    }
  }

  if (!concatenated) {
    const directPushRegex = /__next_f\.push\(\[\d+,\s*"(.*?)"\]\)/gs;
    let pushMatch: RegExpExecArray | null;
    while ((pushMatch = directPushRegex.exec(html)) !== null) {
      concatenated += unescapeJsString(pushMatch[1] || "");
    }
  }

  if (!concatenated) return [];

  const pos = concatenated.indexOf("otherAnimeInfo");
  if (pos === -1) return [];

  const startIdx = concatenated.indexOf("[", pos);
  if (startIdx === -1) return [];

  const extracted = extractBalancedJson<unknown>(concatenated, startIdx);
  if (extracted && Array.isArray(extracted.value)) {
    return extracted.value;
  }

  // Fallback for payloads with trailing commas before closing brackets.
  const sanitized = concatenated.slice(startIdx).replace(/,\s*([}\]])/g, "$1");
  const retry = extractBalancedJson<unknown>(sanitized, 0);
  return retry && Array.isArray(retry.value) ? retry.value : [];
}

function getPlayerOrigin(base: string): string {
  try {
    const parsed = new URL(base);
    return `${parsed.protocol}//player.${parsed.host}`;
  } catch {
    return "https://player.wwwanitype.fun";
  }
}

export default defineProvider({
  async test(context) {
    return runTest(async () => {
      const base = await getBaseUrl(context);
      const res = await context.fetch(`${base}skips/find/54856/1`, {
        headers: { "User-Agent": USER_AGENT },
      });
      if (res.ok) {
        return { ok: true, message: `AniType API активен. Зеркало: ${base}` };
      }
      return { ok: false, message: `HTTP ${res.status}: ${res.statusText}` };
    });
  },

  async probeStatus(context) {
    return runProbe(async () => {
      const base = await getBaseUrl(context);
      const res = await context.fetch(`${base}skips/find/54856/1`, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      });
      if (res.ok || res.status === 404) {
        return { ok: true, status: "OK", details: { mirror: base } };
      }
      return {
        ok: false,
        status: "ERROR",
        message: `HTTP ${res.status}`,
        details: { mirror: base },
      };
    });
  },

  async executeAction(actionId, context) {
    if (actionId === "ping") {
      const base = await getBaseUrl(context);
      return `AniType endpoint: ${base}`;
    }
    throw new Error(`Unsupported action: ${actionId}`);
  },

  async getSources(mediaRef, context) {
    const shikimoriId = extractNumericId(mediaRef);
    if (!shikimoriId) return [];

    const base = await getBaseUrl(context);

    let html = "";
    try {
      html = await context.fetchText(`${base}play/${shikimoriId}`, {
        headers: { "User-Agent": USER_AGENT },
      });
    } catch {
      return [];
    }

    const items = parseOtherAnimeInfo(html);
    if (items.length === 0) return [];

    const episodesByTranslation: Record<string, ProviderEpisode[]> = {};

    for (const item of items) {
      const episodeNum = parseIntSafe(item.episode) ?? 1;
      const translationTitle = item.translation?.title || "Original";
      const kodikUrl = resolveUrl(base, item.links?.kodik);
      if (!kodikUrl) continue;

      const playUrl = new URL(`play/${shikimoriId}/${episodeNum}`, base);
      playUrl.searchParams.set("translation", translationTitle);
      playUrl.searchParams.set("kodik", kodikUrl);

      if (!episodesByTranslation[translationTitle]) {
        episodesByTranslation[translationTitle] = [];
      }

      episodesByTranslation[translationTitle].push({
        number: episodeNum,
        url: playUrl.toString(),
      });
    }

    const sources: ProviderVideoSource[] = [];
    for (const [translationTitle, episodes] of Object.entries(episodesByTranslation)) {
      sources.push({
        name: "Kodik (AniType)",
        translationName: translationTitle,
        translationType: classifyTranslationType(translationTitle),
        episodes: episodes.sort((a, b) => a.number - b.number),
      });
    }

    return sources;
  },

  async resolveEpisode(episode, context) {
    const urlStr = episode.url;
    const base = await getBaseUrl(context);
    const token = await getAccessToken(context);

    let parsedUrl: URL | null = null;
    try {
      parsedUrl = new URL(urlStr, base);
    } catch {
      parsedUrl = null;
    }

    if (token && parsedUrl && parsedUrl.pathname.includes("/play/")) {
      try {
        const parts = parsedUrl.pathname.split("/").filter(Boolean);
        const playIdx = parts.indexOf("play");
        const shikimoriId = playIdx !== -1 ? parts[playIdx + 1] : null;
        const epNum = playIdx !== -1 ? parts[playIdx + 2] : null;
        const translation = parsedUrl.searchParams.get("translation") ?? "";

        if (shikimoriId && epNum) {
          const playerOrigin = getPlayerOrigin(base);
          const response = await context.fetch(`${base}kodik/additional/${shikimoriId}/${epNum}`, {
            params: { translation },
            headers: {
              "User-Agent": USER_AGENT,
              Origin: playerOrigin,
              Referer: `${playerOrigin}/`,
              Authorization: `Bearer ${token}`,
            },
          });

          if (response.ok) {
            const list = await safeJson<any[]>(response);
            if (Array.isArray(list) && list.length > 0) {
              const streams: ProviderMediaStream[] = [];
              for (const item of list) {
                if (item.src && item.src !== "only_sub" && !item.only_sub) {
                  streams.push({
                    url: item.src,
                    quality: item.quality ? `${item.quality}p` : "Auto",
                    isHls: item.src.includes(".m3u8"),
                  });
                }
              }
              if (streams.length > 0) {
                return streams;
              }
            }
          }
        }
      } catch {
        // Fall back to kodik param or direct URL.
      }
    }

    const kodikParam = parsedUrl?.searchParams.get("kodik");
    if (kodikParam) {
      return [
        {
          url: kodikParam,
          quality: "Auto",
          isHls: kodikParam.includes(".m3u8"),
          headers: { Referer: base },
        },
      ];
    }

    return [
      {
        url: urlStr,
        quality: "Auto",
        isHls: urlStr.includes(".m3u8"),
      },
    ];
  },

  async getSkipTimes(mediaRef, episodeNumber, _episodeLength, translationName, context) {
    const shikimoriId = extractNumericId(mediaRef);
    if (!shikimoriId) return [];

    const base = await getBaseUrl(context);

    try {
      const response = await context.fetch(`${base}skips/find/${shikimoriId}/${episodeNumber}`, {
        headers: { "User-Agent": USER_AGENT },
      });
      if (!response.ok) return [];

      const list = await safeJson<any[]>(response);
      if (!Array.isArray(list)) return [];

      const skips: SkipInterval[] = [];

      for (const item of list) {
        const from = item.from != null ? Number(item.from) : null;
        const to = item.to != null ? Number(item.to) : null;
        if (from == null || to == null || !Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
          continue;
        }

        if (
          translationName &&
          item.translation &&
          String(item.translation).toLowerCase() !== translationName.toLowerCase()
        ) {
          continue;
        }

        const moment = String(item.momentType || "").toLowerCase();
        const skipType = moment === "эндинг" || moment === "ed" || moment === "ending" ? "ed" : "op";

        skips.push({
          startTime: from,
          endTime: to,
          skipType,
        });
      }

      return skips;
    } catch {
      return [];
    }
  },
});
