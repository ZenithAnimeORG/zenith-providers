import { defineProvider } from "@zenith-anime/sdk/provider";
import {
  buildMirrorList,
  classifyTranslationType,
  cleanForSearch as sdkCleanForSearch,
  extractQueryCandidates,
  fetchWithMirrors,
  normalizeBaseUrl,
  parseFloatSafe,
  parseIntSafe,
  parseYear,
  resolveUrl,
  runProbe,
  runTest,
  safeJsonParse,
  titleSimilarity,
  type CatalogMediaDetails,
  type CatalogMediaItem,
  type CatalogSearchResult,
  type CatalogSection,
  type FetchInit,
  type FilterGroup,
  type ProviderContext,
  type ProviderEpisode,
  type ProviderMediaStream,
  type ProviderVideoSource,
} from "@zenith-anime/sdk";
import { loadHtml } from "@zenith-anime/sdk/dom";

export const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

const DEFAULT_MIRRORS = ["https://animego.me", "https://animego.org"] as const;
const CVH_API_BASE = "https://plapi.cdnvideohub.com/api/v1";
const CVH_PLAYER_JS_URL = "https://player.cdnvideohub.com/s2/stable/video-player.umd.js";
const CVH_DEFAULT_VP_PREFIX = "k7m2p9x4v8q1n6w3r5t8y2b4";

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function encodeUtf8Bytes(input: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    let code = input.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(++i);
      code = 0x10000 + (((code - 0xd800) << 10) | (next - 0xdc00));
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return bytes;
}

export function sha256Hex(input: string): string {
  const msg = encodeUtf8Bytes(input);
  const bitLen = msg.length * 8;
  const totalLen = Math.ceil((msg.length + 9) / 64) * 64;
  const buf = new Uint8Array(totalLen);
  buf.set(msg);
  buf[msg.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(totalLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, "0")).join("");
}

export function buildCvhVideoProof(videoToken: string, vkId: string, prefix = CVH_DEFAULT_VP_PREFIX): string {
  const token = videoToken.trim();
  if (!token) return "";
  return `1.${sha256Hex(`${prefix}|${token}|${vkId}`).slice(0, 16)}`;
}

export function buildCvhEpisodeUrl(rawPlayerUrl: string, episodeNumber: number): string {
  const marker = "/cdn-iframe/";
  const idx = rawPlayerUrl.indexOf(marker);
  if (idx === -1) return rawPlayerUrl;

  const withoutHash = rawPlayerUrl.split("#")[0];
  const [urlPart, queryPart] = withoutHash.split("?");
  const originAndPrefix = urlPart.slice(0, idx + marker.length);
  const rest = urlPart.slice(idx + marker.length).replace(/\/+$/, "");
  const segments = rest.split("/").map((seg) => {
    try {
      return encodeURIComponent(decodeURIComponent(seg));
    } catch {
      return encodeURIComponent(seg);
    }
  });

  if (segments.length >= 4) {
    segments[3] = String(episodeNumber);
  } else if (segments.length === 3) {
    segments.push(String(episodeNumber));
  }

  const rebuilt = `${originAndPrefix}${segments.join("/")}`;
  return queryPart ? `${rebuilt}?${queryPart}` : rebuilt;
}

export interface CvhPlayerConfig {
  titleId: string;
  publisherId: string;
  aggregator?: string;
  episode?: number;
  season?: number;
  priorityVoice?: string;
}

export function extractCvhPlayerConfig(iframeHtml: string): CvhPlayerConfig | null {
  if (!iframeHtml) return null;
  const $ = loadHtml(iframeHtml);
  const el = $("video-player[data-title-id][data-publisher-id]").first();
  if (el.length === 0) return null;

  const titleId = el.attr("data-title-id")?.trim() || "";
  const publisherId = el.attr("data-publisher-id")?.trim() || "";
  if (!titleId || !publisherId) return null;

  const aggregator = el.attr("data-aggregator")?.trim() || undefined;
  const episode = parseIntSafe(el.attr("episode")) ?? undefined;
  const season = parseIntSafe(el.attr("season") || el.attr("data-season")) ?? undefined;
  const priorityVoice = el.attr("priority-voice")?.trim() || undefined;

  return { titleId, publisherId, aggregator, episode, season, priorityVoice };
}

interface CvhPlaylistItem {
  vkId?: string | number;
  voiceStudio?: string;
  voiceType?: string;
  season?: number;
  episode?: number;
}

interface CvhPlaylistResponse {
  vt?: string;
  items?: CvhPlaylistItem[];
}

interface CvhVideoResponse {
  sources?: {
    hlsUrl?: string;
    dashUrl?: string;
    mpeg4kUrl?: string;
    mpeg2kUrl?: string;
    mpegQhdUrl?: string;
    mpegFullHdUrl?: string;
    mpegHighUrl?: string;
    mpegMediumUrl?: string;
    mpegLowUrl?: string;
  };
}

function normalizeVoiceName(name?: string): string {
  return (name || "").toLowerCase().replace(/[^a-zа-яё0-9]+/gi, "");
}

function pickCvhPlaylistItem(
  items: CvhPlaylistItem[],
  config: CvhPlayerConfig,
  episodeNumber: number,
): CvhPlaylistItem | null {
  const validItems = items.filter((item) => item.vkId != null && String(item.vkId).trim().length > 0);
  if (validItems.length === 0) return null;

  const targetEp = config.episode ?? episodeNumber;
  const epMatches = validItems.filter(
    (item) =>
      Number(item.episode) === targetEp &&
      (config.season == null || item.season == null || Number(item.season) === config.season),
  );
  const pool = epMatches.length > 0 ? epMatches : validItems;

  const wantedVoice = config.priorityVoice?.trim();
  if (wantedVoice) {
    const wantedLower = wantedVoice.toLowerCase();
    const wantedNorm = normalizeVoiceName(wantedVoice);
    const exactMatch = pool.find(
      (item) =>
        item.voiceStudio?.trim().toLowerCase() === wantedLower ||
        item.voiceType?.trim().toLowerCase() === wantedLower,
    );
    if (exactMatch) return exactMatch;

    const relaxedMatch = pool.find((item) => {
      const studioNorm = normalizeVoiceName(item.voiceStudio);
      const typeNorm = normalizeVoiceName(item.voiceType);
      return (
        (studioNorm && (studioNorm.includes(wantedNorm) || wantedNorm.includes(studioNorm))) ||
        (typeNorm && (typeNorm.includes(wantedNorm) || wantedNorm.includes(typeNorm)))
      );
    });
    if (relaxedMatch) return relaxedMatch;
  }

  return pool[0] ?? null;
}

export function extractCvhStreams(videoData: CvhVideoResponse, referer: string): ProviderMediaStream[] {
  const sources = videoData?.sources;
  if (!sources) return [];

  const headers = {
    Referer: referer,
    "User-Agent": DEFAULT_USER_AGENT,
  };
  const streams: ProviderMediaStream[] = [];
  const hlsUrl = sources.hlsUrl?.trim();
  if (hlsUrl) {
    streams.push({ url: hlsUrl, quality: "Auto", isHls: true, headers });
  }

  const mp4Candidates: Array<[string | undefined, string]> = [
    [sources.mpeg4kUrl, "2160p"],
    [sources.mpeg2kUrl, "1440p"],
    [sources.mpegQhdUrl, "1440p"],
    [sources.mpegFullHdUrl, "1080p"],
    [sources.mpegHighUrl, "720p"],
    [sources.mpegMediumUrl, "480p"],
    [sources.mpegLowUrl, "360p"],
  ];
  for (const [raw, quality] of mp4Candidates) {
    const url = raw?.trim();
    if (url) {
      streams.push({ url, quality, isHls: false, headers });
    }
  }

  if (streams.length === 0 && sources.dashUrl?.trim()) {
    streams.push({ url: sources.dashUrl.trim(), quality: "DASH", isHls: false, headers });
  }
  return streams;
}

async function fetchCvhSigningPrefix(context: ProviderContext, referer: string): Promise<string | null> {
  try {
    const js = await context.fetchText(CVH_PLAYER_JS_URL, {
      headers: {
        "User-Agent": DEFAULT_USER_AGENT,
        Referer: referer,
      },
    });
    const match = js.match(/Ma=\[([0-9,\s]+)\]/);
    if (!match) return null;
    const codes = match[1]
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));
    if (codes.length === 0) return null;
    return codes.map((c) => String.fromCharCode(90 ^ c)).join("");
  } catch {
    return null;
  }
}

async function resolveCvhStreams(
  iframeUrl: string,
  episodeNumber: number,
  baseUrl: string,
  context: ProviderContext,
): Promise<ProviderMediaStream[]> {
  const iframeHtml = await context.fetchText(iframeUrl, { headers: htmlHeaders(baseUrl) });
  const config = extractCvhPlayerConfig(iframeHtml);
  if (!config) return [];

  const origin = baseUrl.replace(/\/+$/, "");
  const apiHeaders = {
    Accept: "application/json",
    Origin: origin,
    Referer: baseUrl,
    "User-Agent": DEFAULT_USER_AGENT,
  };

  const playlistParams: Record<string, string | number> = {
    pub: config.publisherId,
    id: config.titleId,
    inct: "true",
    ep: config.episode ?? episodeNumber,
  };
  if (config.aggregator) playlistParams.aggr = config.aggregator;
  if (config.season != null) playlistParams.sn = config.season;

  const playlist = await context.fetchJson<CvhPlaylistResponse>(`${CVH_API_BASE}/player/sv/playlist`, {
    headers: apiHeaders,
    params: playlistParams,
  });
  const selected = pickCvhPlaylistItem(playlist?.items ?? [], config, episodeNumber);
  if (!selected?.vkId) return [];

  const vkId = String(selected.vkId).trim();
  const vt = playlist?.vt?.trim() || "";

  const fetchVideoWithPrefix = async (prefix: string): Promise<CvhVideoResponse> => {
    const params: Record<string, string> = {};
    if (vt) {
      params.vt = vt;
      params.vp = buildCvhVideoProof(vt, vkId, prefix);
    }
    return context.fetchJson<CvhVideoResponse>(`${CVH_API_BASE}/player/sv/video/${encodeURIComponent(vkId)}`, {
      headers: apiHeaders,
      params,
    });
  };

  let videoData: CvhVideoResponse;
  try {
    videoData = await fetchVideoWithPrefix(CVH_DEFAULT_VP_PREFIX);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!vt || !msg.includes("403")) throw err;
    const freshPrefix = await fetchCvhSigningPrefix(context, baseUrl);
    if (!freshPrefix || freshPrefix === CVH_DEFAULT_VP_PREFIX) throw err;
    videoData = await fetchVideoWithPrefix(freshPrefix);
  }

  return extractCvhStreams(videoData, baseUrl);
}

export function cleanForSearch(raw: string): string {
  const withoutSeasonSuffix = raw.replace(/\s*(Season|2nd Season|Part|TV|Vost|AniLibria).*|[:!]/gi, "");
  return sdkCleanForSearch(withoutSeasonSuffix);
}

export function normalizeMirrorUrl(rawUrl: string): string {
  return `${normalizeBaseUrl(rawUrl)}/`;
}

export async function getEffectiveBaseUrl(context: ProviderContext): Promise<string> {
  const configured = (await context.getSetting("base_url"))?.trim();
  return normalizeMirrorUrl(configured || DEFAULT_MIRRORS[0]);
}

async function getMirrorCandidates(context: ProviderContext): Promise<string[]> {
  const configured = (await context.getSetting("base_url"))?.trim();
  return buildMirrorList(configured, DEFAULT_MIRRORS).map((mirror) => `${mirror}/`);
}

function htmlHeaders(referer?: string): Record<string, string> {
  return {
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "User-Agent": DEFAULT_USER_AGENT,
    ...(referer ? { Referer: referer } : {}),
  };
}

export function parseSearchHtml(
  html: string,
  baseUrl: string,
  animeName: string,
  russianName?: string,
): string | null {
  if (!html) return null;
  const $ = loadHtml(html);

  let links = $(".ani-grid__item-title a[href*='/anime/']");
  if (links.length === 0) {
    links = $("a[href*='/anime/']").filter((_, a) => {
      const href = $(a).attr("href") || "";
      return (
        !href.includes("/top-250") &&
        !href.includes("/status/") &&
        !href.includes("/season/") &&
        !href.includes("/random")
      );
    });
  }
  if (links.length === 0) return null;

  const targets = [animeName, russianName].filter((t): t is string => Boolean(t && t.trim()));

  let bestHref: string | null = null;
  let bestScore = -1;

  links.each((_, el) => {
    const text = $(el).text().trim();
    const href = $(el).attr("href")?.trim();
    if (!href) return;

    const score = targets.reduce((max, target) => Math.max(max, titleSimilarity(target, text)), 0);
    if (score > bestScore) {
      bestScore = score;
      bestHref = href;
    }
  });

  const chosen = bestHref || links.first().attr("href")?.trim();
  return chosen ? resolveUrl(baseUrl, chosen) : null;
}

export function extractPlayerUrlFromPage(pageHtml: string, baseUrl: string): string | null {
  if (!pageHtml) return null;
  const $ = loadHtml(pageHtml);

  const loaderUrl = $("[data-anime-player-loader-url-value]").first().attr("data-anime-player-loader-url-value");
  if (loaderUrl) {
    return resolveUrl(baseUrl, loaderUrl);
  }

  const animeId = $("[data-anime-player-anime-id-value]").first().attr("data-anime-player-anime-id-value");
  if (animeId) {
    return resolveUrl(baseUrl, `/player/${animeId.replace(/^\/+/, "")}`);
  }

  return null;
}

export function parsePlayerContent(playerHtml: string): ProviderVideoSource[] {
  if (!playerHtml) return [];
  const $ = loadHtml(playerHtml);

  const episodeNumbers: number[] = [];
  $("[data-anime-player-episodes-target='episode'], [data-episode-number]").each((_, el) => {
    const parsed = parseIntSafe($(el).attr("data-episode-number"));
    if (parsed != null && !episodeNumbers.includes(parsed)) {
      episodeNumbers.push(parsed);
    }
  });

  if (episodeNumbers.length === 0) {
    episodeNumbers.push(1);
  } else {
    episodeNumbers.sort((a, b) => a - b);
  }

  const sources: ProviderVideoSource[] = [];

  $("[data-anime-player-target='provider']").each((_, btn) => {
    const providerTitle = $(btn).attr("data-provider-title")?.trim() || "AniBoom";
    const translationTitle = $(btn).attr("data-translation-title")?.trim() || "Оригинал";
    const translationId = $(btn).attr("data-translation-id")?.trim() || "";
    const rawPlayerUrl = resolveUrl("https://animego.me", $(btn).attr("data-player")?.trim());
    if (!rawPlayerUrl) return;

    const translationType = classifyTranslationType(translationTitle);

    const episodes: ProviderEpisode[] = [];
    if (rawPlayerUrl.includes("aniboom.one/embed/")) {
      const baseEmbedUrl = rawPlayerUrl.split("?")[0];
      for (const epNum of episodeNumbers) {
        episodes.push({
          number: epNum,
          url: `${baseEmbedUrl}?episode=${epNum}&translation=${translationId}`,
          providerId: "animego",
        });
      }
    } else if (rawPlayerUrl.includes("/cdn-iframe/")) {
      for (const epNum of episodeNumbers) {
        episodes.push({
          number: epNum,
          url: buildCvhEpisodeUrl(rawPlayerUrl, epNum),
          providerId: "animego",
        });
      }
    } else {
      for (const epNum of episodeNumbers) {
        episodes.push({
          number: epNum,
          url: rawPlayerUrl,
          providerId: "animego",
        });
      }
    }

    sources.push({
      name: `AnimeGO: ${translationTitle} (${providerTitle})`,
      translationName: translationTitle,
      translationType,
      episodes,
    });
  });

  return sources;
}

export function extractAniBoomStreams(aniboomHtml: string): ProviderMediaStream[] {
  if (!aniboomHtml) return [];
  const $ = loadHtml(aniboomHtml);

  let paramsString = $("video[data-parameters]").first().attr("data-parameters")?.trim();
  if (!paramsString) {
    const m = aniboomHtml.match(/data-parameters="([^"]+)"/);
    if (m) paramsString = m[1];
  }
  if (!paramsString) return [];

  const decodedParams = paramsString
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");

  const params = safeJsonParse<Record<string, any>>(decodedParams);
  if (!params) return [];

  const extractSrc = (val: unknown): string | null => {
    if (!val) return null;
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (trimmed.startsWith("{")) {
        const inner = safeJsonParse<{ src?: string }>(trimmed);
        return resolveUrl("https://aniboom.one", inner?.src);
      }
      return resolveUrl("https://aniboom.one", trimmed);
    }
    if (typeof val === "object" && "src" in val) {
      return resolveUrl("https://aniboom.one", String((val as { src?: unknown }).src ?? ""));
    }
    return null;
  };

  const hlsSrc = extractSrc(params.hls);
  const dashSrc = extractSrc(params.dash);
  const headers = {
    Referer: "https://aniboom.one/",
    Origin: "https://aniboom.one",
    "User-Agent": DEFAULT_USER_AGENT,
  };

  const streams: ProviderMediaStream[] = [];
  if (hlsSrc) {
    streams.push({ url: hlsSrc, quality: "1080p", isHls: true, headers });
  }
  if (dashSrc && streams.length === 0) {
    streams.push({ url: dashSrc, quality: "DASH", isHls: false, headers });
  }
  return streams;
}

export function parseGridItems(html: string, baseUrl: string): CatalogMediaItem[] {
  if (!html) return [];
  const $ = loadHtml(html);
  const items: CatalogMediaItem[] = [];

  $(".ani-grid__item, .ani-list__item, .anime-grid-item").each((_, el) => {
    const $el = $(el);
    if ($el.attr("aria-hidden") === "true") return;
    let link = $el.find(".ani-grid__item-title a, .ani-list__item-title a").first();
    if (link.length === 0) {
      link = $el
        .find("a[href*='/anime/']")
        .filter((_, a) => $(a).text().trim().length > 0)
        .first();
    }
    const href = link.attr("href")?.trim();
    const title = link.text().trim() || link.attr("title")?.trim() || "";
    if (!href || !title) return;

    const fullUrl = resolveUrl(baseUrl, href);
    if (!fullUrl) return;
    const img = $el.find("img").first();
    const posterSrc = img.attr("data-original") || img.attr("src") || null;
    const posterUrl = resolveUrl(baseUrl, posterSrc);

    const yearText = $el.find(".ani-grid__item-info a[href*='/year/'], .anime-year, a[href*='/year/']").text().trim();
    const year = parseYear(yearText) ?? null;

    const ratingText = $el.find(".rating-badge, .ani-grid__item-rating, .rating-value").first().text().trim();
    const score = parseFloatSafe(ratingText) ?? null;

    items.push({
      mediaRef: { id: fullUrl, title },
      title,
      posterUrl,
      score,
      year,
    });
  });

  return items;
}

async function fetchFromMirrors(
  path: string,
  context: ProviderContext,
  params?: FetchInit["params"],
): Promise<{ html: string; baseUrl: string } | null> {
  const mirrors = await getMirrorCandidates(context);
  const cleanPath = path.replace(/^\/+/, "");
  try {
    const { mirror, result } = await fetchWithMirrors(
      mirrors,
      async (baseUrl) =>
        context.fetchText(`${baseUrl}${cleanPath}`, {
          headers: htmlHeaders(baseUrl),
          params,
        }),
      { logger: context.logger },
    );
    return { html: result, baseUrl: mirror };
  } catch {
    return null;
  }
}

export default defineProvider({
  async test(context) {
    return runTest(async () => {
      const mirrors = await getMirrorCandidates(context);
      const { mirror } = await fetchWithMirrors(
        mirrors,
        async (baseUrl) => {
          const res = await context.fetch(`${baseUrl}search/anime`, {
            headers: htmlHeaders(),
            params: { q: "Horimiya" },
          });
          if (res.status >= 200 && res.status < 400) return res;
          throw new Error(`HTTP ${res.status}`);
        },
        { logger: context.logger },
      );
      return { ok: true, message: `AnimeGO доступен (${mirror})` };
    });
  },

  async probeStatus(context) {
    return runProbe(async () => {
      const mirrors = await getMirrorCandidates(context);
      const { mirror } = await fetchWithMirrors(
        mirrors,
        async (baseUrl) => {
          const res = await context.fetch(baseUrl, { headers: htmlHeaders() });
          if (res.status >= 200 && res.status < 400) return res;
          throw new Error(`HTTP ${res.status}`);
        },
        { logger: context.logger },
      );
      return { ok: true, status: "OK", details: { baseUrl: mirror } };
    });
  },

  async getContentPolicy(context) {
    const en = context?.locale?.toLowerCase().startsWith("en") === true;
    return {
      supportsAgeRating: false,
      ratingTiers: [],
      supportsAdultToggle: false,
      unsupportedReason: en
        ? "AnimeGO does not expose age-rating or 18+ catalog filtering."
        : "AnimeGO не предоставляет фильтрацию по возрастному рейтингу или 18+.",
    };
  },

  async getFilters(context): Promise<FilterGroup[]> {
    const en = context?.locale?.toLowerCase().startsWith("en") === true;
    return [
      {
        name: en ? "Catalog" : "Каталог",
        filters: [
          {
            type: "select",
            id: "sort",
            name: en ? "Sort" : "Сортировка",
            options: ["rating", "updated", "year"],
            optionLabels: en
              ? { rating: "By rating", updated: "Recently updated", year: "By year" }
              : { rating: "По рейтингу", updated: "По дате обновления", year: "По году" },
            defaultIndex: 0,
          },
        ],
      },
    ];
  },

  async getSources(mediaRef, context, episodeNumber): Promise<ProviderVideoSource[]> {
    const rawCandidates = extractQueryCandidates(mediaRef, { preferRussian: true, includeCleaned: true });
    const queries: string[] = [];
    for (const q of rawCandidates) {
      if (!queries.includes(q)) queries.push(q);
      const cleaned = cleanForSearch(q);
      if (cleaned && !queries.includes(cleaned)) queries.push(cleaned);
    }

    let animePageUrl: string | null = null;
    let activeBaseUrl = await getEffectiveBaseUrl(context);

    for (const query of queries) {
      const fetched = await fetchFromMirrors("search/anime", context, { q: query });
      if (!fetched) continue;
      activeBaseUrl = fetched.baseUrl;
      const candidate = parseSearchHtml(fetched.html, activeBaseUrl, mediaRef.title || "", mediaRef.alternateTitles?.[0]);
      if (candidate) {
        animePageUrl = candidate;
        break;
      }
    }

    if (!animePageUrl) return [];

    try {
      const pageHtml = await context.fetchText(animePageUrl, { headers: htmlHeaders(activeBaseUrl) });
      const playerUrl = extractPlayerUrlFromPage(pageHtml, activeBaseUrl);
      if (!playerUrl) return [];

      const json = await context.fetchJson<any>(playerUrl, {
        headers: {
          Accept: "application/json, text/javascript, */*; q=0.01",
          "X-Requested-With": "XMLHttpRequest",
          "User-Agent": DEFAULT_USER_AGENT,
          Referer: animePageUrl,
        },
      });
      const contentHtml = json?.data?.content || json?.content || "";
      if (!contentHtml) return [];

      const sources = parsePlayerContent(contentHtml);
      if (episodeNumber != null) {
        return sources
          .map((s) => ({
            ...s,
            episodes: s.episodes.filter((e: ProviderEpisode) => e.number === episodeNumber),
          }))
          .filter((s) => s.episodes.length > 0);
      }
      return sources;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      context.logger.warn(`AnimeGO player fetch error for '${animePageUrl}': ${msg}`);
      return [];
    }
  },

  async resolveEpisode(episode, context): Promise<ProviderMediaStream[]> {
    const baseUrl = await getEffectiveBaseUrl(context);
    const rawUrl = resolveUrl(baseUrl, episode.url) ?? episode.url;

    if (rawUrl.includes("aniboom.one")) {
      try {
        const html = await context.fetchText(rawUrl, { headers: htmlHeaders(baseUrl) });
        const streams = extractAniBoomStreams(html);
        if (streams.length > 0) return streams;
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        context.logger.warn(`AniBoom stream extraction error for '${rawUrl}': ${msg}`);
      }
    }

    if (rawUrl.includes("/cdn-iframe/")) {
      try {
        const streams = await resolveCvhStreams(rawUrl, episode.number, baseUrl, context);
        if (streams.length > 0) return streams;
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        context.logger.warn(`CVH stream extraction error for '${rawUrl}': ${msg}`);
      }
    }

    return [
      {
        url: rawUrl,
        quality: "Auto",
        isHls: rawUrl.includes(".m3u8"),
        headers: {
          Referer: baseUrl,
          "User-Agent": DEFAULT_USER_AGENT,
        },
      },
    ];
  },

  async getSearch(query, page, pageSize, context, filters): Promise<CatalogSearchResult> {
    const cleanQuery = cleanForSearch(query || "");
    const safePage = Math.max(1, Math.floor(Number(page) || 1));
    const safeSize = Math.max(1, Math.min(50, Math.floor(Number(pageSize) || 20)));

    const fetched = cleanQuery
      ? await fetchFromMirrors("search/anime", context, { q: cleanQuery, page: safePage })
      : await fetchFromMirrors("anime", context, {
          sort: typeof filters?.sort === "string" ? filters.sort : "rating",
          page: safePage,
        });
    if (!fetched) return { items: [], hasNextPage: false };

    const items = parseGridItems(fetched.html, fetched.baseUrl);
    return {
      items,
      hasNextPage: items.length >= safeSize,
    };
  },

  async getDetails(mediaRef, context): Promise<CatalogMediaDetails> {
    const baseUrl = await getEffectiveBaseUrl(context);
    let pageUrl = mediaRef.id;
    if (!pageUrl || !pageUrl.startsWith("http")) {
      const searchRes = await this.getSearch!(mediaRef.title || "", 1, 1, context);
      pageUrl = searchRes.items[0]?.mediaRef?.id || "";
    }
    if (!pageUrl) {
      return { mediaRef, title: mediaRef.title || "" };
    }

    try {
      const html = await context.fetchText(pageUrl, { headers: htmlHeaders(baseUrl) });
      const $ = loadHtml(html);

      const title = $("h1").first().text().trim() || mediaRef.title || "";
      const originalTitle = $(".anime-title-orig, .text-gray-dark-6").first().text().trim() || undefined;
      const description = $(".description, [itemprop='description']").first().text().trim() || undefined;
      const img = $(".anime-poster img, .ani-grid__item-picture img, .ani-grid__item-image img, .image__img").first();
      const posterSrc = img.attr("data-original") || img.attr("src") || null;
      const posterUrl = resolveUrl(baseUrl, posterSrc);

      const year = parseYear($("a[href*='/year/'], .anime-year").first().text().trim());
      const genres = $("a[href*='/genre/'], a[href*='/genres/']")
        .map((_, el) => $(el).text().trim())
        .get()
        .filter(Boolean);
      const studios = $("a[href*='/studio/'], a[href*='/studios/']")
        .map((_, el) => $(el).text().trim())
        .get()
        .filter(Boolean);
      const score = parseFloatSafe($(".rating-badge, .rating-value").first().text().trim());

      return {
        mediaRef: { ...mediaRef, id: pageUrl, title },
        title,
        originalTitle,
        description,
        posterUrl,
        genres,
        studios,
        year,
        score,
      };
    } catch {
      return { mediaRef, title: mediaRef.title || "" };
    }
  },

  async getHomeSections(context): Promise<CatalogSection[]> {
    const fetchList = async (sort: string): Promise<CatalogMediaItem[]> => {
      const fetched = await fetchFromMirrors("anime", context, { sort, page: 1 });
      return fetched ? parseGridItems(fetched.html, fetched.baseUrl).slice(0, 10) : [];
    };
    const [popular, latest] = await Promise.all([
      fetchList("rating").catch(() => []),
      fetchList("updated").catch(() => []),
    ]);
    const sections: CatalogSection[] = [];
    if (popular.length > 0) sections.push({ title: "Популярные онгоинги", items: popular });
    if (latest.length > 0) sections.push({ title: "Последние обновления", items: latest });
    return sections;
  },

  async getPoster(mediaRef, context): Promise<string | null> {
    const rawTitle = mediaRef.title || "";
    if (!rawTitle.trim()) return null;
    const cleanTitle = cleanForSearch(rawTitle);

    const fetched = await fetchFromMirrors("search/anime", context, { q: cleanTitle || rawTitle });
    if (!fetched) return null;

    const $ = loadHtml(fetched.html);
    const posterEl = $(".ani-grid__item-picture img, .ani-grid__item-image img, .anime-grid-lazy img, [data-original]").first();
    const posterSrc = posterEl.attr("data-original") || posterEl.attr("src") || null;
    return resolveUrl(fetched.baseUrl, posterSrc);
  },
});
