import { defineProvider } from "@zenith-anime/sdk/provider";
import {
  getNumericExternalId,
  normalizeBaseUrl,
  parseIntSafe,
  runProbe,
  runTest,
  safeJson,
  type MediaRef,
  type ProviderContext,
  type SkipInterval,
} from "@zenith-anime/sdk";

const DEFAULT_BASE_URL = "https://api.aniskip.com/v2";
const USER_AGENT = "Zenith-App/0.1.0";
const SKIP_TYPES = ["op", "ed", "recap", "mixed-op", "mixed-ed"] as const;

export function extractMalId(mediaRef: MediaRef): number | null {
  const direct = getNumericExternalId(mediaRef, ["mal", "myanimelist", "shikimori"], { allowBareId: true });
  if (direct) return direct;

  const match = String(mediaRef.id || "").match(/\d+/);
  const parsed = match ? parseIntSafe(match[0]) : null;
  return parsed && parsed > 0 ? parsed : null;
}

export async function getBaseUrl(context: ProviderContext): Promise<string> {
  const mirror = await context.getMirror(DEFAULT_BASE_URL);
  return `${normalizeBaseUrl(mirror || DEFAULT_BASE_URL)}/`;
}

export default defineProvider({
  async test(context) {
    return runTest(async () => {
      const base = await getBaseUrl(context);
      const res = await context.fetch(`${base}skip-times/54856/1`, {
        params: { "types[]": SKIP_TYPES, episodeLength: 1420 },
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "application/json",
        },
      });
      if (res.status === 200) {
        const json = await safeJson<{ results?: unknown[] }>(res);
        const count = Array.isArray(json?.results) ? json.results.length : 0;
        return { ok: true, message: `AniSkip API активен (найдено интервалов: ${count})` };
      }
      if (res.status === 404) {
        return { ok: true, message: "AniSkip API активен (интервалы для тестового тайтла отсутствуют)" };
      }
      return {
        ok: false,
        message: `AniSkip HTTP ${res.status}: ${res.statusText || "Server Error"}`,
      };
    });
  },

  async probeStatus(context) {
    return runProbe(async () => {
      const base = await getBaseUrl(context);
      const res = await context.fetch(`${base}skip-times/54856/1`, {
        params: { "types[]": ["op"], episodeLength: 0 },
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "application/json",
        },
      });
      if (res.ok || res.status === 404) {
        return { ok: true, status: "OK", details: { baseUrl: base } };
      }
      return {
        ok: false,
        status: "ERROR",
        details: { baseUrl: base },
        message: `HTTP ${res.status}`,
      };
    });
  },

  async getSkipTimes(mediaRef, episodeNumber, episodeLength, _translationName, context) {
    const malId = extractMalId(mediaRef);
    if (!malId) return [];

    const base = await getBaseUrl(context);
    const validLength =
      episodeLength != null && Number.isFinite(episodeLength) && episodeLength > 0 ? episodeLength : 0;

    try {
      const response = await context.fetch(`${base}skip-times/${malId}/${episodeNumber}`, {
        params: { "types[]": SKIP_TYPES, episodeLength: validLength },
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "application/json",
        },
      });

      if (!response.ok) return [];

      const json = await safeJson<{ found?: boolean; results?: any[] }>(response);
      if (!json || !json.found || !Array.isArray(json.results)) {
        return [];
      }

      const intervals: SkipInterval[] = [];
      for (const item of json.results) {
        const interval = item.interval;
        const start = interval?.startTime ?? item.start;
        const end = interval?.endTime ?? item.end;
        const skipType = item.skipType || "";

        if (typeof start === "number" && typeof end === "number" && end > start) {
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
});
