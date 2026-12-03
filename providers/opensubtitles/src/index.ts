import { defineProvider } from "@zenith/sdk/provider";
import { ProviderSubtitle } from "@zenith/sdk/models";
import { ProviderContext } from "@zenith/sdk/broker";
import "@zenith/sdk/dispatcher";

declare const __ZENITH_OPENSUBTITLES_API_KEY__: string | undefined;

export const OPEN_SUBTITLES_USER_AGENT = "ZenithApp v1.0";
export const OPEN_SUBTITLES_BASE_URL = "https://api.opensubtitles.com/api/v1";

const BUILTIN_OPENSUBTITLES_API_KEY =
  typeof __ZENITH_OPENSUBTITLES_API_KEY__ !== "undefined" ? __ZENITH_OPENSUBTITLES_API_KEY__ : "";

export type OpenSubtitlesMode = "API_BUILTIN" | "API_CUSTOM";

export async function getProviderMode(context: ProviderContext): Promise<OpenSubtitlesMode> {
  const mode = (await context.getSetting("providerMode"))?.trim();
  return mode === "API_CUSTOM" ? "API_CUSTOM" : "API_BUILTIN";
}

export async function getApiKey(context: ProviderContext): Promise<string | null> {
  const mode = await getProviderMode(context);
  const customKey = (await context.getSetting("api_key"))?.trim();
  if (mode === "API_CUSTOM") {
    return customKey && customKey.length > 0 ? customKey : null;
  }
  if (customKey && customKey.length > 0) return customKey;
  return BUILTIN_OPENSUBTITLES_API_KEY.length > 0 ? BUILTIN_OPENSUBTITLES_API_KEY : null;
}

export default defineProvider({
  async test(context) {
    const start = Date.now();
    try {
      const apiKey = await getApiKey(context);
      if (!apiKey) {
        return {
          success: false,
          error: "Требуется API-ключ OpenSubtitles. Укажите ваш API Key в настройках расширения.",
          latencyMs: 0,
        };
      }

      const url = `${OPEN_SUBTITLES_BASE_URL}/subtitles?query=horimiya&languages=ru,en&episode_number=1&season_number=1`;
      const res = await context.fetch(url, {
        headers: {
          "Api-Key": apiKey,
          "User-Agent": OPEN_SUBTITLES_USER_AGENT,
          Accept: "application/json",
        },
      });
      const latencyMs = Date.now() - start;
      if (res.ok) {
        const json = await res.json();
        const count = Array.isArray(json?.data) ? json.data.length : 0;
        return {
          success: true,
          message: `OpenSubtitles API активен. Найдено субтитров: ${count}`,
          latencyMs,
        };
      } else {
        return {
          success: false,
          error: `OpenSubtitles HTTP ${res.status}: ${res.statusText || "Unauthorized or error"}`,
          latencyMs,
        };
      }
    } catch (e: any) {
      return {
        success: false,
        error: `Ошибка доступа к OpenSubtitles: ${e?.message || String(e)}`,
        latencyMs: Date.now() - start,
      };
    }
  },

  async probeStatus(context) {
    const start = Date.now();
    const apiKey = await getApiKey(context);
    const hasKey = Boolean(apiKey);
    return {
      status: hasKey ? "OK" : "DEGRADED",
      isOperational: hasKey,
      details: {
        service: "OpenSubtitles REST API v1",
        hasApiKey: hasKey,
        note: hasKey ? "API key configured" : "API key required in extension settings",
      },
      latencyMs: Date.now() - start,
    };
  },

  async searchSubtitles(query, languages, episodeNumber, seasonNumber, context) {
    const cleanQuery = query.trim();
    if (!cleanQuery) return [];

    const apiKey = await getApiKey(context);
    if (!apiKey) {
      context.logger?.warn("OpenSubtitles: API key is not configured");
      return [];
    }

    const cleanLangs = (languages || "ru,en").replace(/\s+/g, "");
    const queryParts: string[] = [
      `query=${encodeURIComponent(cleanQuery.toLowerCase())}`,
      `languages=${encodeURIComponent(cleanLangs)}`,
    ];
    if (episodeNumber != null && episodeNumber > 0) {
      queryParts.push(`episode_number=${encodeURIComponent(String(episodeNumber))}`);
    }
    if (seasonNumber != null && seasonNumber > 0) {
      queryParts.push(`season_number=${encodeURIComponent(String(seasonNumber))}`);
    }
    queryParts.push("order_by=download_count");
    queryParts.push("order_direction=desc");

    const url = `${OPEN_SUBTITLES_BASE_URL}/subtitles?${queryParts.join("&")}`;

    try {
      const res = await context.fetch(url, {
        headers: {
          "Api-Key": apiKey,
          "User-Agent": OPEN_SUBTITLES_USER_AGENT,
          Accept: "application/json",
        },
      });

      if (!res.ok) {
        return [];
      }

      const json = await res.json();
      const items = json?.data;
      if (!Array.isArray(items)) {
        return [];
      }

      const subtitles: ProviderSubtitle[] = [];
      for (const item of items) {
        const attr = item?.attributes;
        if (!attr) continue;
        const file = attr.files?.[0];
        if (!file || file.file_id == null) continue;

        const fileId = Number(file.file_id);
        if (isNaN(fileId) || fileId <= 0) continue;

        subtitles.push({
          fileId,
          language: attr.language || "en",
          releaseName: attr.release || file.file_name || cleanQuery,
          isHearingImpaired: Boolean(attr.hearing_impaired),
          isAiTranslated: Boolean(attr.ai_translated || attr.machine_translated),
          downloadCount: typeof attr.download_count === "number" ? attr.download_count : 0,
          directUrl: null,
          provider: "OpenSubtitles",
        });
      }

      return subtitles;
    } catch {
      return [];
    }
  },

  async getSubtitles(mediaRef, episodeNumber, context) {
    const title = mediaRef.title || mediaRef.id;
    return this.searchSubtitles!(title, "ru,en", episodeNumber, 1, context);
  },

  async getSubtitleDownloadLink(fileId, context) {
    if (!fileId || fileId <= 0) return null;

    const apiKey = await getApiKey(context);
    if (!apiKey) {
      context.logger?.warn("OpenSubtitles: API key is not configured");
      return null;
    }

    const url = `${OPEN_SUBTITLES_BASE_URL}/download`;

    try {
      const res = await context.fetch(url, {
        method: "POST",
        headers: {
          "Api-Key": apiKey,
          "User-Agent": OPEN_SUBTITLES_USER_AGENT,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ file_id: fileId }),
      });

      if (!res.ok) {
        return null;
      }

      const json = await res.json();
      return json?.link || null;
    } catch {
      return null;
    }
  },
});
