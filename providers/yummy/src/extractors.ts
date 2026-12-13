import type { ProviderContext, ProviderMediaStream } from "@zenith-anime/sdk";

function parseIntSafe(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string") {
    const n = Number.parseInt(value.trim(), 10);
    return Number.isNaN(n) ? null : n;
  }
  return null;
}

export async function extractCvhStreams(
  fullUrl: string,
  fallbackEpisodeNum: number,
  userAgent: string,
  context: ProviderContext,
): Promise<ProviderMediaStream[]> {
  try {
    const parsed = new URL(fullUrl);
    const animeId = parsed.searchParams.get("anime_id");
    if (!animeId) return [];

    const episodeNum = parseIntSafe(parsed.searchParams.get("episode")) ?? fallbackEpisodeNum ?? 1;
    const dubbingCode = (parsed.searchParams.get("dubbing_code") || "").toLowerCase();
    const dubbingLabel = (parsed.searchParams.get("dubbing") || "").toLowerCase();

    const playlistUrl = `https://plapi.cdnvideohub.com/api/v1/player/sv/playlist?pub=745&id=${encodeURIComponent(animeId)}&aggr=mali`;
    const plRes = await context.fetch(playlistUrl, {
      headers: {
        "User-Agent": userAgent,
        Referer: "https://ru.yummyani.me/",
        Origin: "https://ru.yummyani.me",
        Accept: "application/json",
      },
    });
    if (!plRes.ok) return [];

    const plJson = await plRes.json();
    const items: any[] = Array.isArray(plJson?.items) ? plJson.items : [];
    const isSerial = plJson?.isSerial !== false;
    const epCandidates = isSerial
      ? items.filter((it) => parseIntSafe(it?.episode) === episodeNum)
      : items;
    const pool = epCandidates.length > 0 ? epCandidates : items;

    const norm = (s: string) => s.toLowerCase().replace(/[^a-zа-я0-9]/gi, "");
    const targetNorm = norm(dubbingCode || dubbingLabel);
    const matched =
      (targetNorm
        ? pool.find((it) => {
            const studio = norm(String(it?.voiceStudio || ""));
            return studio && (studio.includes(targetNorm) || targetNorm.includes(studio));
          })
        : null) || pool[0];

    const vkId = matched?.vkId ? String(matched.vkId).trim() : "";
    if (!vkId) return [];

    const vidRes = await context.fetch(
      `https://plapi.cdnvideohub.com/api/v1/player/sv/video/${encodeURIComponent(vkId)}`,
      {
        headers: {
          "User-Agent": userAgent,
          Referer: "https://ru.yummyani.me/",
          Origin: "https://ru.yummyani.me",
          Accept: "application/json",
        },
      },
    );
    if (!vidRes.ok) return [];

    const vidJson = await vidRes.json();
    const sources = vidJson?.sources || {};
    const qualityPairs: Array<[string, unknown]> = [
      ["2160p", sources.mpeg4kUrl],
      ["1440p", sources.mpegQhdUrl || sources.mpeg2kUrl],
      ["1080p", sources.mpegFullHdUrl],
      ["720p", sources.mpegHighUrl],
      ["480p", sources.mpegMediumUrl],
      ["360p", sources.mpegLowUrl],
      ["240p", sources.mpegLowestUrl],
    ];

    const streams: ProviderMediaStream[] = [];
    for (const [label, qUrl] of qualityPairs) {
      if (typeof qUrl === "string" && qUrl.trim().startsWith("http")) {
        streams.push({
          url: qUrl.trim(),
          quality: label,
          isHls: false,
          format: "mp4",
          headers: { "User-Agent": userAgent },
        });
      }
    }
    if (streams.length === 0 && typeof sources.hlsUrl === "string" && sources.hlsUrl.trim().startsWith("http")) {
      streams.push({
        url: sources.hlsUrl.trim(),
        quality: "Auto",
        isHls: true,
        format: "hls",
        headers: { "User-Agent": userAgent },
      });
    }
    return streams;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    context.logger?.warn?.(`YummyAnime CVH extraction failed: ${msg}`);
    return [];
  }
}

export async function extractAksorStreams(
  fullUrl: string,
  userAgent: string,
  context: ProviderContext,
): Promise<ProviderMediaStream[]> {
  try {
    const parsed = new URL(fullUrl);
    const segments = parsed.pathname.split("/").filter(Boolean);
    const vidIdx = segments.indexOf("video");
    const hash = vidIdx >= 0 ? segments[vidIdx + 1] : segments[segments.length - 1];
    if (!hash) return [];

    const origin = `${parsed.protocol}//${parsed.host}`;
    const apiRes = await context.fetch(`${origin}/api/video/${encodeURIComponent(hash)}`, {
      headers: {
        "User-Agent": userAgent,
        Referer: fullUrl,
        Accept: "application/json",
      },
    });
    if (!apiRes.ok) return [];

    const apiJson = await apiRes.json();
    const qObj = apiJson?.qualities || {};
    const aksorOrder: Array<[string, string]> = [
      ["q4k", "2160p"],
      ["q2k", "1440p"],
      ["q1080", "1080p"],
      ["q720", "720p"],
      ["q480", "480p"],
      ["q360", "360p"],
    ];

    const streams: ProviderMediaStream[] = [];
    for (const [key, label] of aksorOrder) {
      const rawStream = typeof qObj[key] === "string" ? qObj[key].trim() : "";
      if (rawStream && rawStream.toLowerCase() !== "null") {
        const sanitized = rawStream.replace(/ /g, "%20");
        streams.push({
          url: sanitized,
          quality: label,
          isHls: sanitized.includes(".m3u8"),
          headers: {
            Origin: origin,
            Referer: `${origin}/`,
            "User-Agent": userAgent,
          },
        });
      }
    }
    return streams;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    context.logger?.warn?.(`YummyAnime Aksor extraction failed: ${msg}`);
    return [];
  }
}

export async function extractSibnetStreams(
  fullUrl: string,
  userAgent: string,
  context: ProviderContext,
): Promise<ProviderMediaStream[]> {
  try {
    const res = await context.fetch(fullUrl, {
      headers: {
        "User-Agent": userAgent,
        Referer: "https://video.sibnet.ru/",
      },
    });
    if (!res.ok) return [];

    const html = await res.text();
    const match =
      /player\.src\(\s*\[\s*\{\s*src\s*:\s*['"]([^'"]+)['"]/.exec(html) ||
      /src:\s*['"]((?:https?:\/\/[^'"]+)?\/v\/[^'"]+)['"]/.exec(html) ||
      /<source[^>]+src=['"]([^'"]+)['"]/i.exec(html) ||
      /['"](\/v\/[^'"]+\.mp4)['"]/.exec(html);
    if (!match?.[1]) return [];

    const directPath = match[1].replace(/\\\//g, "/");
    const directUrl = directPath.startsWith("http")
      ? directPath
      : directPath.startsWith("//")
        ? `https:${directPath}`
        : `https://video.sibnet.ru${directPath.startsWith("/") ? "" : "/"}${directPath}`;
    return [
      {
        url: directUrl,
        quality: "Auto",
        isHls: directUrl.includes(".m3u8"),
        headers: {
          Referer: "https://video.sibnet.ru/",
          Origin: "https://video.sibnet.ru",
          "User-Agent": userAgent,
        },
      },
    ];
  } catch {
    return [];
  }
}

function decodeKodikSrc(input: string): string {
  try {
    let str = input.trim();
    const pad = (4 - (str.length % 4)) % 4;
    if (pad > 0) str += "=".repeat(pad);
    let shifted = "";
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (code >= 97 && code <= 122) {
        const n = code + 18;
        shifted += String.fromCharCode(n <= 122 ? n : n - 26);
      } else if (code >= 65 && code <= 90) {
        const n = code + 18;
        shifted += String.fromCharCode(n <= 90 ? n : n - 26);
      } else {
        shifted += str.charAt(i);
      }
    }
    const decoded = globalThis.atob(shifted).replace(/\0+$/g, "").trim();
    return decoded.startsWith("//") ? `https:${decoded}` : decoded;
  } catch {
    return "";
  }
}

export async function extractKodikStreams(
  fullUrl: string,
  userAgent: string,
  context: ProviderContext,
): Promise<ProviderMediaStream[]> {
  try {
    const parsed = new URL(fullUrl);
    const domain = parsed.hostname;
    const getRes = await context.fetch(fullUrl, {
      headers: {
        "User-Agent": userAgent,
        Referer: "https://yani.tv/",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });
    if (!getRes.ok) return [];

    const html = await getRes.text();
    const id = html.match(/vInfo\.id\s*=\s*['"]([^'"]+)['"]|vInfo\.id\s*=\s*(\d+)/)?.[1]
      || html.match(/vInfo\.id\s*=\s*(\d+)/)?.[1];
    const hash = html.match(/vInfo\.hash\s*=\s*['"]([^'"]+)['"]/)?.[1];
    const type = html.match(/vInfo\.type\s*=\s*['"]([^'"]+)['"]/)?.[1];
    const urlParamsRaw = html.match(/\burlParams\s*=\s*['"](\{.*?\})['"]/s)?.[1];
    if (!id || !hash || !type || !urlParamsRaw) return [];

    const paramsMap = JSON.parse(urlParamsRaw) as Record<string, string>;
    const formParts = [
      `id=${encodeURIComponent(id)}`,
      `type=${encodeURIComponent(type)}`,
      `hash=${encodeURIComponent(hash)}`,
    ];
    for (const [k, v] of Object.entries(paramsMap)) {
      if (k === "id" || k === "type" || k === "hash") continue;
      let val = String(v);
      if (k === "ref" && val.includes("%")) {
        try {
          val = decodeURIComponent(val);
        } catch {
          // keep original
        }
      }
      formParts.push(`${encodeURIComponent(k)}=${encodeURIComponent(val)}`);
    }
    formParts.push("bad_user=false", "cdn_is_working=true", "info=%7B%7D");

    const cookieHeader = getRes.headers?.get?.("set-cookie") || "";
    const postHeaders: Record<string, string> = {
      "User-Agent": userAgent,
      Referer: fullUrl,
      Origin: `https://${domain}`,
      Accept: "application/json, text/javascript, */*; q=0.01",
      "X-Requested-With": "XMLHttpRequest",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
    };
    if (cookieHeader) {
      postHeaders.Cookie = cookieHeader.split(";")[0];
    }

    const postRes = await context.fetch(`https://${domain}/ftor`, {
      method: "POST",
      headers: postHeaders,
      body: formParts.join("&"),
    });
    if (!postRes.ok) return [];

    const data = await postRes.json();
    const links = data?.links;
    if (!links || typeof links !== "object") return [];

    const streams: ProviderMediaStream[] = [];
    const qualities = Object.keys(links).sort((a, b) => (Number(b) || 0) - (Number(a) || 0));
    for (const q of qualities) {
      const variants = links[q];
      const rawSrc = Array.isArray(variants) ? variants[0]?.src : variants?.src;
      if (typeof rawSrc === "string" && rawSrc.trim()) {
        const decoded = rawSrc.includes("//") ? (rawSrc.startsWith("//") ? `https:${rawSrc}` : rawSrc) : decodeKodikSrc(rawSrc);
        if (decoded) {
          streams.push({
            url: decoded,
            quality: `${q}p`,
            isHls: decoded.includes(".m3u8"),
            headers: {
              "User-Agent": userAgent,
            },
          });
        }
      }
    }
    return streams;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    context.logger?.warn?.(`YummyAnime Kodik extraction failed: ${msg}`);
    return [];
  }
}
