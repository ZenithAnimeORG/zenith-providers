import { defineProvider } from "@zenith-anime/sdk/provider";
import {
  parseIntSafe,
  resolveApiKey,
  runProbe,
  runTest,
  type ProviderContext,
  type ProviderSubtitle,
} from "@zenith-anime/sdk";

declare const __ZENITH_OPENSUBTITLES_API_KEY__: string | undefined;

export const OPEN_SUBTITLES_USER_AGENT = "ZenithApp v1.0";
export const OPEN_SUBTITLES_BASE_URL = "https://api.opensubtitles.com/api/v1";

const BUILTIN_OPENSUBTITLES_API_KEY =
  typeof __ZENITH_OPENSUBTITLES_API_KEY__ !== "undefined" ? __ZENITH_OPENSUBTITLES_API_KEY__ : "";

export async function getApiKey(context: ProviderContext): Promise<string | null> {
  const { key } = await resolveApiKey(context, {
    settingKey: "api_key",
    builtinKey: BUILTIN_OPENSUBTITLES_API_KEY,
    modeKey: "providerMode",
  });
  return key || null;
}

export default defineProvider({
  async test(context) {
    return runTest(async () => {
      const apiKey = await getApiKey(context);
      if (!apiKey) {
        return {
          ok: false,
          message:
            "Требуется API-ключ OpenSubtitles. Укажите ваш API Key в настройках расширения.",
        };
      }

      const res = await context.fetch(`${OPEN_SUBTITLES_BASE_URL}/subtitles`, {
        params: {
          query: "horimiya",
          languages: "ru,en",
          episode_number: 1,
          season_number: 1,
        },
        headers: {
          "Api-Key": apiKey,
          "User-Agent": OPEN_SUBTITLES_USER_AGENT,
          Accept: "application/json",
        },
      });
      if (!res.ok) {
        return {
          ok: false,
          message: `OpenSubtitles HTTP ${res.status}: ${res.statusText || "Unauthorized or error"}`,
        };
      }

      const json = await res.json<{ data?: unknown[] }>();
      const count = Array.isArray(json?.data) ? json.data.length : 0;
      return `OpenSubtitles API активен. Найдено субтитров: ${count}`;
    });
  },

  async probeStatus(context) {
    return runProbe(async () => {
      const hasKey = Boolean(await getApiKey(context));
      return {
        ok: hasKey,
        status: hasKey ? "OK" : "DEGRADED",
        details: {
          service: "OpenSubtitles REST API v1",
          hasApiKey: String(hasKey),
          note: hasKey ? "API key configured" : "API key required in extension settings",
        },
      };
    });
  },

  async searchSubtitles(query, languages, episodeNumber, seasonNumber, context) {
    const cleanQuery = query.trim();
    if (!cleanQuery) return [];

    const apiKey = await getApiKey(context);
    if (!apiKey) {
      context.logger.warn("OpenSubtitles: API key is not configured");
      return [];
    }

    const cleanLangs = (languages || "ru,en").replace(/\s+/g, "");

    try {
      const res = await context.fetch(`${OPEN_SUBTITLES_BASE_URL}/subtitles`, {
        params: {
          query: cleanQuery.toLowerCase(),
          languages: cleanLangs,
          ...(episodeNumber != null && episodeNumber > 0 ? { episode_number: episodeNumber } : {}),
          ...(seasonNumber != null && seasonNumber > 0 ? { season_number: seasonNumber } : {}),
          order_by: "download_count",
          order_direction: "desc",
        },
        headers: {
          "Api-Key": apiKey,
          "User-Agent": OPEN_SUBTITLES_USER_AGENT,
          Accept: "application/json",
        },
      });
      if (!res.ok) return [];

      const json = await res.json<{ data?: any[] }>();
      if (!Array.isArray(json?.data)) return [];

      const subtitles: ProviderSubtitle[] = [];
      for (const item of json.data) {
        const attr = item?.attributes;
        const file = attr?.files?.[0];
        if (!attr || !file) continue;

        const fileId = parseIntSafe(file.file_id);
        if (fileId == null || fileId <= 0) continue;

        subtitles.push({
          fileId: String(fileId),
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

  async getSubtitleDownloadLink(fileId, context) {
    const numericId = parseIntSafe(fileId);
    if (numericId == null || numericId <= 0) return null;

    const apiKey = await getApiKey(context);
    if (!apiKey) {
      context.logger.warn("OpenSubtitles: API key is not configured");
      return null;
    }

    try {
      const res = await context.fetch(`${OPEN_SUBTITLES_BASE_URL}/download`, {
        method: "POST",
        headers: {
          "Api-Key": apiKey,
          "User-Agent": OPEN_SUBTITLES_USER_AGENT,
          Accept: "application/json",
        },
        json: { file_id: numericId },
      });
      if (!res.ok) return null;

      const json = await res.json<{ link?: string }>();
      return json?.link || null;
    } catch {
      return null;
    }
  },
});
