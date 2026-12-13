import { defineProvider } from "@zenith-anime/sdk/provider";
import type { MediaRef, ProviderContext, SkipInterval } from "@zenith-anime/sdk";
import "@zenith-anime/sdk/dispatcher";

export function extractMalId(mediaRef: MediaRef): number | null {
  const candidate =
    mediaRef.externalIds?.mal ??
    mediaRef.externalIds?.myanimelist ??
    mediaRef.externalIds?.shikimori;
  if (candidate) {
    const parsed = parseInt(String(candidate), 10);
    if (!isNaN(parsed) && parsed > 0) return parsed;
  }
  const idStr = String(mediaRef.id || "");
  const match = idStr.match(/\d+/);
  if (match) {
    const parsed = parseInt(match[0], 10);
    if (!isNaN(parsed) && parsed > 0) return parsed;
  }
  return null;
}

export async function getBaseUrl(context: ProviderContext): Promise<string> {
  const configured = (await context.getSetting("base_url"))?.trim();
  if (configured && configured.startsWith("http")) {
    return configured.endsWith("/") ? configured : `${configured}/`;
  }
  return "https://api.aniskip.com/v2/";
}

export default defineProvider({
  async test(context) {
    const start = Date.now();
    try {
      const base = await getBaseUrl(context);
      const url = `${base}skip-times/54856/1?types[]=op&types[]=ed&types[]=recap&types[]=mixed-op&types[]=mixed-ed&episodeLength=1420`;
      const res = await context.fetch(url, {
        headers: {
          "User-Agent": "Zenith-App/0.1.0",
          Accept: "application/json",
        },
      });
      const latencyMs = Date.now() - start;
      if (res.status === 200) {
        const json = await res.json();
        const count = Array.isArray(json?.results) ? json.results.length : 0;
        return {
          success: true,
          message: `AniSkip API активен (найдено интервалов: ${count})`,
          latencyMs,
        };
      } else if (res.status === 404) {
        return {
          success: true,
          message: "AniSkip API активен (интервалы для тестового тайтла отсутствуют)",
          latencyMs,
        };
      } else {
        return {
          success: false,
          error: `AniSkip HTTP ${res.status}: ${res.statusText || "Server Error"}`,
          latencyMs,
        };
      }
    } catch (e: any) {
      return {
        success: false,
        error: `Ошибка доступа к AniSkip API: ${e?.message || String(e)}`,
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
      details: { baseUrl: base },
      latencyMs: Date.now() - start,
    };
  },

  async getSkipTimes(mediaRef, episodeNumber, episodeLength, translationName, context) {
    const malId = extractMalId(mediaRef);
    if (!malId) {
      return [];
    }

    const base = await getBaseUrl(context);
    const validLength =
      episodeLength != null && isFinite(episodeLength) && episodeLength > 0
        ? episodeLength
        : 0.0;

    const url = `${base}skip-times/${malId}/${episodeNumber}?types[]=op&types[]=ed&types[]=recap&types[]=mixed-op&types[]=mixed-ed&episodeLength=${validLength}`;

    try {
      const response = await context.fetch(url, {
        headers: {
          "User-Agent": "Zenith-App/0.1.0",
          Accept: "application/json",
        },
      });

      if (response.status === 404) {
        return [];
      }

      if (!response.ok) {
        return [];
      }

      const json = await response.json();
      if (!json || !json.found || !Array.isArray(json.results)) {
        return [];
      }

      const intervals: SkipInterval[] = [];
      for (const item of json.results) {
        const interval = item.interval;
        const start = interval?.startTime ?? item.start;
        const end = interval?.endTime ?? item.end;
        const skipType = item.skipType || "";

        if (start != null && end != null && typeof start === "number" && typeof end === "number" && end > start) {
          intervals.push({
            startTime: start,
            endTime: end,
            skipType,
            episodeLength: item.episodeLength ?? (validLength > 0 ? validLength : null),
          });
        }
      }

      return intervals;
    } catch {
      return [];
    }
  },

  async getSkipTimings(mediaRef, episodeNumber, context) {
    return this.getSkipTimes!(mediaRef, episodeNumber, null, null, context);
  },
});
