import { defineProvider } from "@zenith-anime/sdk/provider";
import type { MediaRef, ProviderContext, ProviderTorrentSource } from "@zenith-anime/sdk";
import { loadHtml } from "@zenith-anime/sdk/dom";
import "@zenith-anime/sdk/dispatcher";
import { buildMirrorList } from "../../../shared/http.js";

const DEFAULT_NYAA_MIRRORS = ["https://nyaa.si", "https://nyaa.land"] as const;
const NYAA_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  Accept: "application/rss+xml, application/xml, text/xml",
};

export const DEFAULT_NYAA_TRACKERS = [
  "http://nyaa.tracker.wf:7777/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://exodus.desync.com:6969/announce",
  "udp://tracker.torrent.eu.org:451/announce",
];

export function parseByteSize(str: string): number {
  if (!str) return 0;
  const cleaned = str
    .replace(/[↓↑→←]/g, "")
    .replace(/,/g, ".")
    .replace(/\u00A0/g, " ")
    .trim();
  const match = cleaned.match(/^([\d.]+)\s*([a-zA-Z]+)?/);
  if (!match) {
    const n = parseFloat(cleaned);
    return isNaN(n) ? 0 : Math.round(n);
  }
  const val = parseFloat(match[1]);
  if (isNaN(val)) return 0;
  const unit = (match[2] || "").toUpperCase();
  if (unit.startsWith("T")) return Math.round(val * 1024 * 1024 * 1024 * 1024);
  if (unit.startsWith("G")) return Math.round(val * 1024 * 1024 * 1024);
  if (unit.startsWith("M")) return Math.round(val * 1024 * 1024);
  if (unit.startsWith("K")) return Math.round(val * 1024);
  return Math.round(val);
}

export function parseQuality(title: string): string {
  if (!title) return "1080p";
  const m = title.match(/\b(2160p|4k|1080p|1080i|720p|480p|360p)\b/i);
  if (m) {
    const q = m[1].toLowerCase();
    return q === "4k" ? "2160p" : q;
  }
  if (/(?:1920x1080|1080\b)/i.test(title)) return "1080p";
  if (/(?:1280x720|720\b)/i.test(title)) return "720p";
  if (/(?:3840x2160|2160\b)/i.test(title)) return "2160p";
  if (/\b(bdrip|bluray|remux)\b/i.test(title)) return "1080p";
  if (/\b(dvd|dvdrip|480\b)/i.test(title)) return "480p";
  return "1080p";
}

export function buildMagnetUri(
  infoHash: string,
  displayName?: string,
  trackers: string[] = DEFAULT_NYAA_TRACKERS
): string {
  let uri = `magnet:?xt=urn:btih:${infoHash.toLowerCase()}`;
  if (displayName) {
    uri += `&dn=${encodeURIComponent(displayName)}`;
  }
  for (const tr of trackers) {
    uri += `&tr=${encodeURIComponent(tr)}`;
  }
  return uri;
}

export function parseNyaaRss(xml: string): ProviderTorrentSource[] {
  if (!xml || !xml.includes("<item")) return [];
  const $ = loadHtml(xml, { xmlMode: true });
  const results: ProviderTorrentSource[] = [];

  $("item").each((_, el) => {
    const title = $(el).find("title").text().trim();
    const link = $(el).find("link").text().trim();
    if (!title) return;

    let infoHash = "";
    let seeders = 0;
    let leechers = 0;
    let sizeStr = "";

    $(el)
      .children()
      .each((_, child) => {
        const tagName = ((child as any).name || (child as any).tagName || "").toLowerCase();
        const text = $(child).text().trim();
        if (tagName === "nyaa:infohash" || tagName === "infohash") infoHash = text;
        if (tagName === "nyaa:seeders" || tagName === "seeders") seeders = parseInt(text, 10) || 0;
        if (tagName === "nyaa:leechers" || tagName === "leechers") leechers = parseInt(text, 10) || 0;
        if (tagName === "nyaa:size" || tagName === "size") sizeStr = text;
      });

    if (!infoHash && link.startsWith("magnet:")) {
      const match = link.match(/btih:([a-fA-F0-9]{40})/i);
      if (match && match[1]) {
        infoHash = match[1].toLowerCase();
      }
    }

    let magnetUri: string | null = null;
    if (link.startsWith("magnet:")) {
      magnetUri = link;
    } else if (infoHash) {
      magnetUri = buildMagnetUri(infoHash, title);
    } else if (link) {
      magnetUri = link;
    }

    const size = parseByteSize(sizeStr);
    const quality = parseQuality(title);

    results.push({
      title,
      infoHash: infoHash || null,
      magnetUri,
      size,
      seeders,
      leechers,
      quality,
      trackerName: "Nyaa",
      translationName: "Subs/Original",
      translationType: "SUB",
    });
  });

  return results;
}

export async function getEffectiveMirror(context: ProviderContext): Promise<string> {
  const configured = (await context.getSetting("mirror"))?.trim();
  if (configured && configured.startsWith("http")) {
    return configured.endsWith("/") ? configured.slice(0, -1) : configured;
  }
  return "https://nyaa.si";
}

async function getNyaaMirrors(context: ProviderContext): Promise<string[]> {
  const configured = (await context.getSetting("mirror"))?.trim();
  return buildMirrorList(configured && configured.startsWith("http") ? configured : null, DEFAULT_NYAA_MIRRORS);
}

export default defineProvider({
  async test(context) {
    const start = Date.now();
    const mirrors = await getNyaaMirrors(context);
    let lastError = "";
    for (const mirror of mirrors) {
      try {
        const res = await context.fetch(`${mirror}/?page=rss`, { headers: NYAA_HEADERS });
        if (!res) continue;
        const latencyMs = Date.now() - start;
        if (res.status >= 200 && res.status < 400) {
          return {
            success: true,
            message: `Nyaa доступен (${mirror})`,
            latencyMs,
          };
        }
        lastError = `Nyaa вернул статус HTTP ${res.status}`;
      } catch (e: any) {
        if (!lastError) {
          lastError = `Ошибка подключения к Nyaa: ${e?.message || String(e)}`;
        }
      }
    }
    return {
      success: false,
      error: lastError || "Nyaa недоступен",
      latencyMs: Date.now() - start,
    };
  },

  async probeStatus(context) {
    const start = Date.now();
    const mirror = await getEffectiveMirror(context);
    return {
      status: "OK",
      isOperational: true,
      details: { mirror },
      latencyMs: Date.now() - start,
    };
  },

  async searchTorrents(mediaRef: MediaRef, context: ProviderContext): Promise<ProviderTorrentSource[]> {
    const queries: string[] = [];
    if (mediaRef.title?.trim()) {
      queries.push(mediaRef.title.trim());
    }
    if (Array.isArray(mediaRef.alternateTitles)) {
      for (const alt of mediaRef.alternateTitles) {
        if (alt?.trim() && !queries.includes(alt.trim())) {
          queries.push(alt.trim());
        }
      }
    }
    if (queries.length === 0 && mediaRef.id) {
      queries.push(mediaRef.id);
    }

    const mirrors = await getNyaaMirrors(context);
    const deadMirrors = new Set<string>();
    const allResults: ProviderTorrentSource[] = [];
    const seenHashes = new Set<string>();

    for (const query of queries) {
      if (deadMirrors.size >= mirrors.length) break;
      for (const mirror of mirrors) {
        if (deadMirrors.has(mirror)) continue;
        try {
          const url = `${mirror}/?page=rss&q=${encodeURIComponent(query)}&c=1_2&f=0`;
          const res = await context.fetch(url, { headers: NYAA_HEADERS });
          if (!res || !res.ok) {
            if (!res || res.status === 403 || res.status >= 500) {
              deadMirrors.add(mirror);
            }
            continue;
          }

          const xml = await res.text();
          const items = parseNyaaRss(xml);
          if (items.length > 0) {
            for (const item of items) {
              const key = item.infoHash || item.magnetUri || item.title;
              if (!seenHashes.has(key)) {
                seenHashes.add(key);
                allResults.push(item);
              }
            }
            break;
          }
        } catch (e: any) {
          deadMirrors.add(mirror);
          context.logger.warn(`Nyaa search error on ${mirror} for query '${query}': ${e?.message || e}`);
        }
      }
      if (allResults.length > 0) break;
    }

    return allResults;
  },

  async getTorrentSources(
    mediaRef: MediaRef,
    episodeNumber: number,
    context: ProviderContext
  ): Promise<ProviderTorrentSource[]> {
    const epStr = String(episodeNumber).padStart(2, "0");
    const queries: string[] = [];
    if (mediaRef.title?.trim()) {
      queries.push(`${mediaRef.title.trim()} ${epStr}`);
    }
    if (Array.isArray(mediaRef.alternateTitles)) {
      for (const alt of mediaRef.alternateTitles) {
        if (alt?.trim() && !queries.includes(`${alt.trim()} ${epStr}`)) {
          queries.push(`${alt.trim()} ${epStr}`);
        }
      }
    }
    if (queries.length === 0 && mediaRef.id) {
      queries.push(`${mediaRef.id} ${epStr}`);
    }

    const mirror = await getEffectiveMirror(context);
    for (const epQuery of queries) {
      try {
        const url = `${mirror}/?page=rss&q=${encodeURIComponent(epQuery)}&c=1_2&f=0`;
        const res = await context.fetch(url, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
            Accept: "application/rss+xml, application/xml, text/xml",
          },
        });

        if (res.ok) {
          const xml = await res.text();
          const items = parseNyaaRss(xml);
          if (items.length > 0) return items;
        }
      } catch (e: any) {
        context.logger.warn(`Nyaa getTorrentSources error for episode '${epQuery}': ${e?.message || e}`);
      }
    }

    // Fallback to general search
    return this.searchTorrents!(mediaRef, context);
  },
});
