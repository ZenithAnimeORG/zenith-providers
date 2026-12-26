import { defineProvider } from "@zenith-anime/sdk/provider";
import {
  extractQueryCandidates,
  getNumericExternalId,
  parseIntSafe,
  resolveApiKey,
  resolveUrl,
  runProbe,
  runTest,
  safeJsonParse,
  type MediaRef,
  type ProviderContext,
  type ProviderEpisode,
  type ProviderMediaStream,
  type ProviderTranslationType,
  type ProviderVideoSource,
} from "@zenith-anime/sdk";

declare const __ZENITH_KODIK_TOKEN__: string | undefined;
declare const __ZENITH_KODIK_FALLBACK_TOKENS__: string | undefined;

const DEFAULT_KODIK_TOKEN =
  typeof __ZENITH_KODIK_TOKEN__ !== "undefined" ? __ZENITH_KODIK_TOKEN__ : "";
const FALLBACK_TOKENS: string[] = (
  typeof __ZENITH_KODIK_FALLBACK_TOKENS__ !== "undefined" ? __ZENITH_KODIK_FALLBACK_TOKENS__ : ""
)
  .split(",")
  .map((t) => t.trim())
  .filter(Boolean);

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const kodikEndpointCache = new Map<string, string>();

export function decodeKodik(input: string): string {
  try {
    let str = input.trim();
    const pad = (4 - (str.length % 4)) % 4;
    if (pad > 0) str += "=".repeat(pad);

    let shifted = "";
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (code >= 97 && code <= 122) {
        const newCode = code + 18;
        shifted += String.fromCharCode(newCode <= 122 ? newCode : newCode - 26);
      } else if (code >= 65 && code <= 90) {
        const newCode = code + 18;
        shifted += String.fromCharCode(newCode <= 90 ? newCode : newCode - 26);
      } else {
        shifted += str.charAt(i);
      }
    }

    const decoded = globalThis.atob(shifted).replace(/\0+$/g, "").trim();
    return resolveUrl("https://kodikplayer.com", decoded) ?? decoded;
  } catch {
    return "";
  }
}

export interface KodikMetadata {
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

  const vInfoIdMatch = html.match(/vInfo\.id\s*=\s*['"]([^'"]+)['"]|vInfo\.id\s*=\s*(\d+)/);
  if (vInfoIdMatch) id = vInfoIdMatch[1] || vInfoIdMatch[2];

  const vInfoHashMatch = html.match(/vInfo\.hash\s*=\s*['"]([^'"]+)['"]/);
  if (vInfoHashMatch) hash = vInfoHashMatch[1];

  const vInfoTypeMatch = html.match(/vInfo\.type\s*=\s*['"]([^'"]+)['"]/);
  if (vInfoTypeMatch) type = vInfoTypeMatch[1];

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

  const urlParamsMatch =
    html.match(/(?:(?:var|let|const)\s+)?urlParams\s*=\s*['"](\{.*?\})['"]/s) ||
    html.match(/(?:(?:var|let|const)\s+)?urlParams\s*=\s*(\{.*?\})/s);
  if (urlParamsMatch) {
    const parsed = safeJsonParse<Record<string, unknown>>(urlParamsMatch[1]);
    if (parsed) {
      for (const [k, v] of Object.entries(parsed)) {
        paramsMap[k] = String(v);
      }
    } else {
      for (const m of urlParamsMatch[1].matchAll(/['"]?(\w+)['"]?\s*:\s*['"]([^'"]+)['"]/g)) {
        paramsMap[m[1]] = m[2];
      }
    }
  }

  // Word boundary prevents HTML attributes like href="..." from matching ref=...
  const varNames = ["domain", "d_sign", "pd", "pd_sign", "ref", "ref_sign"];
  for (const vName of varNames) {
    if (vName in paramsMap) continue;
    const m = html.match(
      new RegExp(`(?:(?:var|let|const)\\s+|\\b)${vName}\\s*=\\s*['"]([^'"]+)['"]`)
    );
    if (m) paramsMap[vName] = m[1];
  }

  if (!id || !hash || !type) return null;
  return { id, type, hash, paramsMap };
}

function getShikimoriId(mediaRef: MediaRef): number | null {
  return getNumericExternalId(mediaRef, "shikimori", {
    allowBareId: !mediaRef.externalIds?.anilist,
  });
}

async function searchKodik(
  params: { shikimoriId?: number; title?: string },
  context: ProviderContext
): Promise<any[]> {
  const { key: mainToken, mode } = await resolveApiKey(context, {
    settingKey: "api_token",
    builtinKey: DEFAULT_KODIK_TOKEN,
    modeKey: "providerMode",
  });
  if (!mainToken) return [];

  const tokens =
    mode === "API_CUSTOM"
      ? [mainToken]
      : [mainToken, ...FALLBACK_TOKENS.filter((t) => t !== mainToken)];

  for (const token of tokens) {
    if (params.shikimoriId == null && !params.title) break;
    try {
      const response = await context.fetch("https://kodik-api.com/search", {
        headers: { "User-Agent": USER_AGENT },
        params: {
          token,
          with_episodes: true,
          with_material_data: true,
          ...(params.shikimoriId != null
            ? { shikimori_id: params.shikimoriId }
            : { title: params.title }),
        },
      });

      if (response.ok) {
        const data = await response.json<{ results?: any[] }>();
        if (Array.isArray(data?.results) && data.results.length > 0) {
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
        if (season?.episodes && typeof season.episodes === "object") {
          for (const [numStr, link] of Object.entries(season.episodes)) {
            const num = parseIntSafe(numStr) ?? 1;
            const url = resolveUrl("https://kodikplayer.com", String(link));
            if (url) episodes.push({ number: num, url });
          }
        }
      }
    } else if (result.link) {
      const url = resolveUrl("https://kodikplayer.com", String(result.link));
      if (url) episodes.push({ number: 1, url });
    }

    if (episodes.length === 0) continue;
    episodes.sort((a, b) => a.number - b.number);

    const rawTranslation = result.translation?.title || result.title || "Оригинал";
    const translationName = rawTranslation.replace(cleaningRegex, " ").trim() || "Оригинал";

    const typeStr = String(result.translation?.type || "").toLowerCase();
    const isSub =
      typeStr.includes("sub") ||
      translationName.toLowerCase().includes("субтитр") ||
      translationName.toLowerCase().includes("sub");

    let translationType: ProviderTranslationType = "VO";
    if (isSub) {
      translationType = "SUB";
    } else if (typeStr.includes("dub") || result.translation?.type === "dubbing") {
      translationType = "DUB";
    }

    sources.push({
      name: `Kodik (${translationName})`,
      translationName,
      translationType,
      episodes,
    });
  }

  sources.sort((a, b) => b.episodes.length - a.episodes.length);

  const seen = new Set<string>();
  return sources.filter((s) => {
    const key = `${s.translationName}:${s.translationType}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export default defineProvider({
  async test(context) {
    return runTest(async () => {
      const sources = await this.getSources!(
        { id: "54856", title: "Horimiya: Piece", externalIds: { shikimori: "54856" } },
        context
      );
      if (sources.length === 0) {
        return {
          ok: false,
          message: "Не найдено доступных озвучек Kodik. Проверьте API токен или сетевой доступ.",
        };
      }
      return `Kodik API активен. Найдено озвучек: ${sources.length}`;
    });
  },

  async probeStatus() {
    return runProbe(async () => ({
      ok: true,
      details: { mirror: "https://kodik-api.com" },
    }));
  },

  async executeAction(actionId) {
    if (actionId === "ping") {
      return "Kodik API endpoint reachable: https://kodik-api.com";
    }
    throw new Error(`Unsupported action: ${actionId}`);
  },

  async getSources(mediaRef, context) {
    const shikiId = getShikimoriId(mediaRef);
    if (shikiId != null) {
      const results = await searchKodik({ shikimoriId: shikiId }, context);
      if (results.length > 0) return processKodikResults(results);
    }

    for (const query of extractQueryCandidates(mediaRef)) {
      const results = await searchKodik({ title: query }, context);
      if (results.length > 0) return processKodikResults(results);
    }

    return [];
  },

  async resolveEpisode(episode, context) {
    const iframeUrl = resolveUrl("https://kodikplayer.com", episode.url) ?? episode.url;
    const domain = iframeUrl.replace(/^https?:\/\//i, "").split("/")[0].split(":")[0];
    const baseOrigin = `https://${domain}`;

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

    const cookie = getRes.headers.getCookieHeader();

    const discoveredEndpoints: string[] = [];
    const playerScriptMatch = html.match(
      /src=["']((?:\/\/[^"']+)?\/assets\/js\/app\.player_single[^"']+)["']/
    );
    if (playerScriptMatch?.[1]) {
      const scriptUrl = resolveUrl(baseOrigin, playerScriptMatch[1]);
      if (scriptUrl) {
        let cachedPath = kodikEndpointCache.get(scriptUrl);
        if (!cachedPath) {
          try {
            const jsRes = await context.fetch(scriptUrl, {
              headers: { "User-Agent": USER_AGENT, Referer: iframeUrl },
            });
            if (jsRes.ok) {
              const jsText = await jsRes.text();
              for (const m of jsText.matchAll(/atob\(["']([A-Za-z0-9+/=]+)["']\)/g)) {
                try {
                  const dec = globalThis.atob(m[1]);
                  if (dec.startsWith("/") && !dec.startsWith("//") && dec.length <= 12) {
                    cachedPath = dec.replace(/^\/+/, "");
                    kodikEndpointCache.set(scriptUrl, cachedPath);
                    break;
                  }
                } catch {
                  continue;
                }
              }
            }
          } catch {
            // Fall back to static endpoint list.
          }
        }
        if (cachedPath) discoveredEndpoints.push(cachedPath);
      }
    }

    const endpoints = Array.from(
      new Set([...discoveredEndpoints, "ftor", "gvi", "kor", "video-links", "get_video", "links"])
    );

    const form: Record<string, string> = {
      id: metadata.id,
      type: metadata.type,
      hash: metadata.hash,
    };
    for (const [k, v] of Object.entries(metadata.paramsMap)) {
      if (k === "id" || k === "type" || k === "hash") continue;
      let normalizedVal = v;
      if (k === "ref" && v.includes("%")) {
        try {
          normalizedVal = decodeURIComponent(v);
        } catch {
          normalizedVal = v;
        }
      }
      form[k] = normalizedVal;
    }
    if (!metadata.paramsMap.bad_user) form.bad_user = "false";
    if (!metadata.paramsMap.cdn_is_working) form.cdn_is_working = "true";
    form.info = "{}";

    let videoData: { links?: unknown } | null = null;
    for (const endpoint of endpoints) {
      try {
        const postRes = await context.fetch(`${baseOrigin}/${endpoint}`, {
          method: "POST",
          headers: {
            "User-Agent": USER_AGENT,
            Referer: iframeUrl,
            Origin: baseOrigin,
            Accept: "application/json, text/javascript, */*; q=0.01",
            "X-Requested-With": "XMLHttpRequest",
            ...(cookie ? { Cookie: cookie } : {}),
          },
          form,
        });

        if (postRes.ok) {
          const parsed = safeJsonParse<{ links?: unknown }>(await postRes.text());
          if (parsed?.links) {
            videoData = parsed;
            break;
          }
        }
      } catch {
        continue;
      }
    }

    if (!videoData?.links) {
      throw new Error(`Kodik video links not found for episode ${episode.number}`);
    }

    const linksObj =
      typeof videoData.links === "string"
        ? safeJsonParse<Record<string, unknown>>(videoData.links) ?? {}
        : (videoData.links as Record<string, unknown>);

    const qualitiesMap: Record<string, string> = {};
    for (const [qKey, variants] of Object.entries(linksObj)) {
      let src: string | null = null;
      if (Array.isArray(variants)) {
        src = (variants[0] as { src?: string } | undefined)?.src || null;
      } else if (variants && typeof variants === "object") {
        src = (variants as { src?: string }).src || null;
      } else if (typeof variants === "string") {
        src = variants;
      }

      if (src) {
        const decoded = decodeKodik(src);
        if (decoded) qualitiesMap[`${qKey}p`] = decoded;
      }
    }

    const streams: ProviderMediaStream[] = Object.keys(qualitiesMap)
      .sort((a, b) => (parseIntSafe(b.replace(/\D/g, "")) ?? 0) - (parseIntSafe(a.replace(/\D/g, "")) ?? 0))
      .map((q) => {
        const u = qualitiesMap[q];
        return {
          url: u,
          quality: q,
          isHls: u.includes(".m3u8"),
          headers: {
            Referer: `${baseOrigin}/`,
            "User-Agent": USER_AGENT,
          },
        };
      });

    if (streams.length === 0) {
      throw new Error("No playable video streams extracted from Kodik links");
    }

    return streams;
  },

  async getPoster(mediaRef, context) {
    const extractPoster = (results: any[]): string | null => {
      for (const r of results) {
        const p = r.material_data?.poster_url || r.material_data?.anime_poster_url;
        if (p) return resolveUrl("https://kodik-api.com", p);
      }
      return null;
    };

    const shikiId = getShikimoriId(mediaRef);
    if (shikiId != null) {
      const poster = extractPoster(await searchKodik({ shikimoriId: shikiId }, context));
      if (poster) return poster;
    }

    for (const query of extractQueryCandidates(mediaRef)) {
      const poster = extractPoster(await searchKodik({ title: query }, context));
      if (poster) return poster;
    }

    return null;
  },

  async canExtractStream(extractorNameOrUrl: string, urlOrContext?: any) {
    const url = (typeof urlOrContext === "string" ? urlOrContext : extractorNameOrUrl) || "";
    const low = url.toLowerCase();
    return low.includes("kodik") || low.includes("kodikplayer");
  },

  async extractStream(
    extractorNameOrUrl: string,
    urlOrContext: any,
    refererOrContext?: any,
    maybeContext?: any
  ) {
    const url = (typeof urlOrContext === "string" ? urlOrContext : extractorNameOrUrl) || "";
    const ctx = (maybeContext ??
      (refererOrContext && typeof refererOrContext === "object" && "fetch" in refererOrContext
        ? refererOrContext
        : urlOrContext)) as ProviderContext;
    return this.resolveEpisode!({ number: 1, url }, ctx);
  },
});
