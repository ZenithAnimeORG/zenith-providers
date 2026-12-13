import { defineProvider } from "@zenith-anime/sdk/provider";
import type { MediaRef, ProviderContext, ProviderTorrentSource } from "@zenith-anime/sdk";
import { loadHtml } from "@zenith-anime/sdk/dom";
import "@zenith-anime/sdk/dispatcher";

export function parseByteSize(str: string): number {
  if (!str) return 0;
  const cleaned = str
    .replace(/[↓↑→←]/g, "")
    .replace(/,/g, ".")
    .replace(/\u00A0/g, " ")
    .trim();
  const match = cleaned.match(/^([\d.]+)\s*([a-zA-Zа-яА-Я]+)?/);
  if (!match) {
    const n = parseFloat(cleaned);
    return isNaN(n) ? 0 : Math.round(n);
  }
  const val = parseFloat(match[1]);
  if (isNaN(val)) return 0;
  const unit = (match[2] || "").toUpperCase();
  if (unit.startsWith("T") || unit.startsWith("Т")) return Math.round(val * 1024 * 1024 * 1024 * 1024);
  if (unit.startsWith("G") || unit.startsWith("Г")) return Math.round(val * 1024 * 1024 * 1024);
  if (unit.startsWith("M") || unit.startsWith("М")) return Math.round(val * 1024 * 1024);
  if (unit.startsWith("K") || unit.startsWith("К")) return Math.round(val * 1024);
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
  if (/\b(web-dl|webrip)\b/i.test(title)) return "1080p";
  return "1080p";
}

export function cleanForSearch(raw: string): string {
  return raw
    .replace(/[«»""''`]/g, "")
    .replace(/[:!?.,;()\[\]{}&/\\#*~]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractInfoHashFromMagnet(magnetUri: string): string | null {
  const match = magnetUri.match(/urn:btih:([a-fA-F0-9]{40}|[a-zA-Z2-7]{32})/i);
  return match ? match[1].toLowerCase() : null;
}

export function parseRutorHtml(html: string): ProviderTorrentSource[] {
  if (!html || !html.includes("<table")) return [];
  const $ = loadHtml(html);
  const results: ProviderTorrentSource[] = [];

  const rows = $("tr.gai, tr.tum, tr.g, tr.o, #index tr:not(.backgr)");
  rows.each((_, row) => {
    const td = $(row).find("td");
    if (td.length < 4) return;

    const magnetEl = $(td[1]).find("a[href^='magnet:']");
    const magnetUri = magnetEl.attr("href")?.trim() || null;
    if (!magnetUri) return;

    const titleEl = $(td[1])
      .find("a")
      .filter((_, a) => !$(a).attr("href")?.startsWith("magnet:"));
    const title = titleEl.last().text().trim();
    if (!title) return;

    const sizeStr = $(td[2]).text().trim();
    const size = parseByteSize(sizeStr);

    const seedersText = $(td[3]).find("span.green").text().replace(/\u00A0/g, "").trim();
    const seeders = parseInt(seedersText, 10) || 0;

    const leechersText = $(td[3]).find("span.red").text().replace(/\u00A0/g, "").trim();
    const leechers = parseInt(leechersText, 10) || 0;

    const quality = parseQuality(title);
    const infoHash = extractInfoHashFromMagnet(magnetUri);

    results.push({
      title,
      infoHash,
      magnetUri,
      size,
      seeders,
      leechers,
      quality,
      trackerName: "RuTor",
      translationName: "Multi",
      translationType: "VO",
    });
  });

  return results;
}

export async function getEffectiveMirror(context: ProviderContext): Promise<string> {
  const configured = (await context.getSetting("mirror"))?.trim();
  if (configured && configured.startsWith("http")) {
    return configured.endsWith("/") ? configured.slice(0, -1) : configured;
  }
  return "https://rutor.info";
}

export default defineProvider({
  async test(context) {
    const start = Date.now();
    try {
      const mirror = await getEffectiveMirror(context);
      const res = await context.fetch(`${mirror}/index.php`, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
      });
      const latencyMs = Date.now() - start;
      if (res.status >= 200 && res.status < 400) {
        return {
          success: true,
          message: `RuTor доступен (${mirror})`,
          latencyMs,
        };
      }
      return {
        success: false,
        error: `RuTor вернул статус HTTP ${res.status}`,
        latencyMs,
      };
    } catch (e: any) {
      return {
        success: false,
        error: `Ошибка подключения к RuTor: ${e?.message || String(e)}`,
        latencyMs: Date.now() - start,
      };
    }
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

    // Prioritize Russian titles on RuTor
    if (Array.isArray(mediaRef.alternateTitles)) {
      for (const alt of mediaRef.alternateTitles) {
        const clean = cleanForSearch(alt || "");
        if (clean && !queries.includes(clean)) queries.push(clean);
        const base = alt.split(/[:\-]/)[0].trim();
        const cleanBase = cleanForSearch(base);
        if (cleanBase && cleanBase.length >= 3 && !queries.includes(cleanBase)) {
          queries.push(cleanBase);
        }
      }
    }

    if (mediaRef.title?.trim()) {
      const clean = cleanForSearch(mediaRef.title);
      if (clean && !queries.includes(clean)) queries.push(clean);
      const base = mediaRef.title.split(/[:\-]/)[0].trim();
      const cleanBase = cleanForSearch(base);
      if (cleanBase && cleanBase.length >= 3 && !queries.includes(cleanBase)) {
        queries.push(cleanBase);
      }
    }

    if (queries.length === 0 && mediaRef.id) {
      queries.push(mediaRef.id);
    }

    const mirror = await getEffectiveMirror(context);
    const allResults: ProviderTorrentSource[] = [];
    const seenHashes = new Set<string>();

    for (const query of queries) {
      try {
        const url = `${mirror}/search/0/0/0/0/${encodeURIComponent(query).replace(/%20/g, "+")}`;
        const res = await context.fetch(url, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          },
        });
        if (!res || !res.ok) {
          if (!res || res.status === 403 || res.status >= 500) break;
          continue;
        }

        const html = await res.text();
        const items = parseRutorHtml(html);
        for (const item of items) {
          const key = item.infoHash || item.magnetUri || item.title;
          if (!seenHashes.has(key)) {
            seenHashes.add(key);
            allResults.push(item);
          }
        }
        if (allResults.length > 0) break;
      } catch (e: any) {
        context.logger.warn(`RuTor search error for query '${query}': ${e?.message || e}`);
        break;
      }
    }

    return allResults;
  },

  async getTorrentSources(
    mediaRef: MediaRef,
    episodeNumber: number,
    context: ProviderContext
  ): Promise<ProviderTorrentSource[]> {
    return this.searchTorrents!(mediaRef, context);
  },
});
