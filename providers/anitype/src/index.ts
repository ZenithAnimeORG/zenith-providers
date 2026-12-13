import { defineProvider } from "@zenith-anime/sdk/provider";
import type {
  MediaRef,
  ProviderContext,
  ProviderEpisode,
  ProviderMediaStream,
  ProviderTranslationType,
  ProviderVideoSource,
  SkipInterval,
} from "@zenith-anime/sdk";
import "@zenith-anime/sdk/dispatcher";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

export async function getBaseUrl(context: ProviderContext): Promise<string> {
  const configured = (await context.getSetting("domain"))?.trim();
  if (configured && configured.startsWith("http")) {
    return configured.endsWith("/") ? configured : `${configured}/`;
  }
  return "https://wwwanitype.fun/";
}

export async function getAccessToken(context: ProviderContext): Promise<string | null> {
  const token = (await context.getSetting("access_token"))?.trim();
  return token && token.length > 0 ? token : null;
}

export function extractNumericId(mediaRef: MediaRef): number | null {
  if (mediaRef.externalIds?.shikimori) {
    const parsed = parseInt(String(mediaRef.externalIds.shikimori), 10);
    if (!isNaN(parsed)) return parsed;
  }
  if (mediaRef.externalIds?.mal) {
    const parsed = parseInt(String(mediaRef.externalIds.mal), 10);
    if (!isNaN(parsed)) return parsed;
  }
  const idStr = String(mediaRef.id || "");
  const raw = idStr.includes(":") ? idStr.substring(idStr.lastIndexOf(":") + 1) : idStr;
  const parsed = parseInt(raw.replace(/[^0-9]/g, ""), 10);
  return isNaN(parsed) ? null : parsed;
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
  // Extract all script tags containing __next_f.push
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
    // Also try direct pattern on full HTML in case script tags are stripped
    const directPushRegex = /__next_f\.push\(\[\d+,\s*"(.*?)"\]\)/gs;
    let pushMatch: RegExpExecArray | null;
    while ((pushMatch = directPushRegex.exec(html)) !== null) {
      concatenated += unescapeJsString(pushMatch[1] || "");
    }
  }

  if (!concatenated) return [];

  const term = "otherAnimeInfo";
  const pos = concatenated.indexOf(term);
  if (pos === -1) return [];

  const startIdx = concatenated.indexOf("[", pos);
  if (startIdx === -1) return [];

  let brackets = 0;
  let endIdx = -1;
  for (let i = startIdx; i < concatenated.length; i++) {
    const char = concatenated[i];
    if (char === "[") {
      brackets++;
    } else if (char === "]") {
      brackets--;
      if (brackets === 0) {
        endIdx = i + 1;
        break;
      }
    }
  }

  if (endIdx === -1) return [];

  const jsonStr = concatenated.substring(startIdx, endIdx);
  try {
    const sanitizedJson = jsonStr.replace(/,\s*([}\]])/g, "$1");
    const parsed = JSON.parse(sanitizedJson);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function classifyTranslationType(translationTitle: string): ProviderTranslationType {
  const lower = translationTitle.toLowerCase();
  if (lower.includes("субтитр") || /\bsub\b/i.test(translationTitle)) {
    return "SUB";
  }
  if (lower.includes("дубляж") || /\bdub\b/i.test(translationTitle)) {
    return "DUB";
  }
  return "VO";
}

export default defineProvider({
  async test(context) {
    const start = Date.now();
    try {
      const base = await getBaseUrl(context);
      const url = `${base}skips/find/54856/1`;
      const res = await context.fetch(url, {
        headers: { "User-Agent": USER_AGENT },
      });
      const latency = Date.now() - start;
      if (res.ok) {
        return {
          success: true,
          message: `AniType API активен. Зеркало: ${base}`,
          latencyMs: latency,
        };
      }
      return {
        success: false,
        error: `HTTP ${res.status}: ${res.statusText}`,
        latencyMs: latency,
      };
    } catch (e: any) {
      return {
        success: false,
        error: `Ошибка доступа к AniType API: ${e?.message || String(e)}`,
        latencyMs: Date.now() - start,
      };
    }
  },

  async probeStatus(context) {
    const start = Date.now();
    const base = await getBaseUrl(context);
    try {
      const res = await context.fetch(`${base}skips/find/54856/1`, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      });
      if (res.ok || res.status === 404) {
        return {
          status: "OK",
          isOperational: true,
          details: { mirror: base },
          latencyMs: Date.now() - start,
        };
      }
      return {
        status: "ERROR",
        isOperational: false,
        message: `HTTP ${res.status}`,
        details: { mirror: base },
        latencyMs: Date.now() - start,
      };
    } catch (e: any) {
      return {
        status: "ERROR",
        isOperational: false,
        message: e?.message || String(e),
        details: { mirror: base },
        latencyMs: Date.now() - start,
      };
    }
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
    const url = `${base}play/${shikimoriId}`;

    let html = "";
    try {
      const response = await context.fetch(url, {
        headers: { "User-Agent": USER_AGENT },
      });
      if (!response.ok) return [];
      html = await response.text();
    } catch {
      return [];
    }

    const items = parseOtherAnimeInfo(html);
    if (items.length === 0) return [];

    const episodesByTranslation: Record<string, ProviderEpisode[]> = {};

    for (const item of items) {
      let episodeNum =
        typeof item.episode === "number"
          ? item.episode
          : parseInt(String(item.episode ?? 1), 10);
      if (isNaN(episodeNum)) episodeNum = 1;
      const translationTitle = item.translation?.title || "Original";
      const rawKodik = item.links?.kodik || "";
      if (!rawKodik) continue;

      let kodikUrl = rawKodik;
      if (kodikUrl.startsWith("//")) {
        kodikUrl = `https:${kodikUrl}`;
      }

      const tParam = encodeURIComponent(translationTitle);
      const kParam = encodeURIComponent(kodikUrl);
      const playUrl = `${base}play/${shikimoriId}/${episodeNum}?translation=${tParam}&kodik=${kParam}`;

      if (!episodesByTranslation[translationTitle]) {
        episodesByTranslation[translationTitle] = [];
      }

      episodesByTranslation[translationTitle].push({
        number: episodeNum,
        url: playUrl,
      });
    }

    const sources: ProviderVideoSource[] = [];

    for (const [translationTitle, episodes] of Object.entries(episodesByTranslation)) {
      const tType = classifyTranslationType(translationTitle);
      sources.push({
        name: "Kodik (AniType)",
        translationName: translationTitle,
        translationType: tType,
        episodes: episodes.sort((a, b) => a.number - b.number),
      });
    }

    return sources;
  },

  async resolveEpisode(episode, context) {
    const urlStr = episode.url;
    const base = await getBaseUrl(context);
    const token = await getAccessToken(context);

    // Check if additional streams are available with authorization token
    if (token && urlStr.includes("/play/")) {
      try {
        const urlWithoutQuery = urlStr.split("?")[0] || "";
        const parts = urlWithoutQuery.split("/").filter(Boolean);
        // /play/:shikimoriId/:episodeNum
        const playIdx = parts.indexOf("play");
        const shikimoriId = playIdx !== -1 ? parts[playIdx + 1] : null;
        const epNum = playIdx !== -1 ? parts[playIdx + 2] : null;
        const tMatch = /[?&]translation=([^&]+)/.exec(urlStr);
        const translation = tMatch ? decodeURIComponent(tMatch[1] || "") : "";

        if (shikimoriId && epNum) {
          const additionalUrl = `${base}kodik/additional/${shikimoriId}/${epNum}?translation=${encodeURIComponent(translation)}`;
          const response = await context.fetch(additionalUrl, {
            headers: {
              "User-Agent": USER_AGENT,
              Origin: "https://player.wwwanitype.fun",
              Referer: "https://player.wwwanitype.fun/",
              Authorization: `Bearer ${token}`,
            },
          });

          if (response.ok) {
            const list = await response.json();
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
        // Fall back to kodik param or direct URL
      }
    }

    // Extract Kodik URL parameter if present
    if (urlStr.includes("kodik=")) {
      const match = /[?&]kodik=([^&]+)/.exec(urlStr);
      if (match && match[1]) {
        const kodikParam = decodeURIComponent(match[1]);
        return [
          {
            url: kodikParam,
            quality: "Auto",
            isHls: kodikParam.includes(".m3u8"),
            headers: { Referer: "https://wwwanitype.fun/" },
          },
        ];
      }
    }

    return [
      {
        url: urlStr,
        quality: "Auto",
        isHls: urlStr.includes(".m3u8"),
      },
    ];
  },

  async getSkipTimes(mediaRef, episodeNumber, episodeLength, translationName, context) {
    const shikimoriId = extractNumericId(mediaRef);
    if (!shikimoriId) return [];

    const base = await getBaseUrl(context);
    const url = `${base}skips/find/${shikimoriId}/${episodeNumber}`;

    try {
      const response = await context.fetch(url, {
        headers: { "User-Agent": USER_AGENT },
      });
      if (!response.ok) return [];

      const list = await response.json();
      if (!Array.isArray(list)) return [];

      const skips: SkipInterval[] = [];

      for (const item of list) {
        const from = item.from != null ? Number(item.from) : null;
        const to = item.to != null ? Number(item.to) : null;
        if (from == null || to == null || isNaN(from) || isNaN(to)) continue;

        if (
          translationName &&
          item.translation &&
          String(item.translation).toLowerCase() !== translationName.toLowerCase()
        ) {
          continue;
        }

        const moment = String(item.momentType || "").toLowerCase();
        const skipType =
          moment === "эндинг" || moment === "ed" || moment === "ending"
            ? "ed"
            : "op";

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

  async getSkipTimings(mediaRef, episodeNumber, context) {
    return this.getSkipTimes!(mediaRef, episodeNumber, null, null, context);
  },
});
