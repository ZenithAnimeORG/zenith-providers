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
  if (/\b(bdrip|bluray|remux)\b/i.test(title)) return "1080p";
  if (/\b(dvd|dvdrip)\b/i.test(title)) return "480p";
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

export function parseRuTrackerHtml(html: string, baseUrl: string): ProviderTorrentSource[] {
  if (!html || !html.includes("tr.tCenter") && !html.includes("<table")) return [];
  const $ = loadHtml(html);
  const results: ProviderTorrentSource[] = [];

  const rows = $("tr.tCenter");
  rows.each((_, row) => {
    const td = $(row).find("td");
    if (td.length < 10) return;

    const titleEl = $(td[3]).find("a.genmed, a.tt-text").first();
    const title = titleEl.text().trim();
    if (!title) return;

    const href = titleEl.attr("href") || "";
    const topicId = href.includes("t=") ? href.substring(href.indexOf("t=") + 2).split("&")[0] : "";

    const sizeStr = $(td[5]).text().split("↓")[0].trim();
    const size = parseByteSize(sizeStr);

    const seeders = parseInt($(td[6]).find("b.seedmed, b").text().trim(), 10) || 0;
    const leechers = parseInt($(td[7]).text().trim(), 10) || 0;
    const quality = parseQuality(title);

    const magnetUri = topicId ? `${baseUrl.replace(/\/+$/, "")}/forum/viewtopic.php?t=${topicId}` : null;

    results.push({
      title,
      infoHash: null,
      magnetUri,
      size,
      seeders,
      leechers,
      quality,
      trackerName: "RuTracker",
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
  return "https://rutracker.org";
}

export function extractMagnetFromTopicHtml(topicHtml: string): { magnetUri: string | null; infoHash: string | null } {
  if (!topicHtml) return { magnetUri: null, infoHash: null };
  const $ = loadHtml(topicHtml);
  let magnetUri = $("a.magnet-link").first().attr("href")?.trim() || null;
  if (!magnetUri) {
    magnetUri = $("a[href^='magnet:']").first().attr("href")?.trim() || null;
  }

  let infoHash: string | null = null;
  if (magnetUri) {
    const match = magnetUri.match(/urn:btih:([a-fA-F0-9]{40}|[a-zA-Z2-7]{32})/i);
    if (match) {
      infoHash = match[1].toLowerCase();
    }
  }

  if (!infoHash) {
    const hashText = $("#tor-hash, .tor-hash").text().trim();
    if (hashText && /^[a-fA-F0-9]{40}$/i.test(hashText)) {
      infoHash = hashText.toLowerCase();
      if (!magnetUri) {
        magnetUri = `magnet:?xt=urn:btih:${infoHash}`;
      }
    }
  }

  return { magnetUri, infoHash };
}

export default defineProvider({
  async test(context) {
    const start = Date.now();
    try {
      const mirror = await getEffectiveMirror(context);
      const res = await context.fetch(`${mirror}/forum/index.php`, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
      });
      const latencyMs = Date.now() - start;
      if (res.status >= 200 && res.status < 400) {
        return {
          success: true,
          message: `RuTracker доступен (${mirror})`,
          latencyMs,
        };
      }
      return {
        success: false,
        error: `RuTracker вернул статус HTTP ${res.status}`,
        latencyMs,
      };
    } catch (e: any) {
      return {
        success: false,
        error: `Ошибка подключения к RuTracker: ${e?.message || String(e)}`,
        latencyMs: Date.now() - start,
      };
    }
  },

  async probeStatus(context) {
    const start = Date.now();
    const mirror = await getEffectiveMirror(context);
    const cookie = (await context.getSetting("cookie"))?.trim();
    if (!cookie) {
      return {
        status: "DEGRADED",
        isOperational: false,
        message: "Для поиска на RuTracker требуется cookie (bb_session) в настройках",
        details: { mirror },
        latencyMs: Date.now() - start,
      };
    }
    return {
      status: "OK",
      isOperational: true,
      details: { mirror },
      latencyMs: Date.now() - start,
    };
  },

  async searchTorrents(mediaRef: MediaRef, context: ProviderContext): Promise<ProviderTorrentSource[]> {
    const queries: string[] = [];

    // Prioritize Russian titles for RuTracker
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
    const cookie = (await context.getSetting("cookie"))?.trim();
    const headers: Record<string, string> = {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    };
    if (cookie) {
      headers["Cookie"] = cookie.includes("=") ? cookie : `bb_session=${cookie}`;
    }

    const allResults: ProviderTorrentSource[] = [];
    const seenTitles = new Set<string>();

    for (const query of queries) {
      try {
        const url = `${mirror}/forum/tracker.php?nm=${encodeURIComponent(query)}`;
        const res = await context.fetch(url, { headers });
        if (!res.ok) continue;

        const html = await res.text();
        const items = parseRuTrackerHtml(html, mirror);
        for (const item of items) {
          if (!seenTitles.has(item.title)) {
            seenTitles.add(item.title);
            allResults.push(item);
          }
        }
        if (allResults.length > 0) {
          await Promise.all(
            allResults.slice(0, 10).map(async (item) => {
              if (item.magnetUri && item.magnetUri.includes("viewtopic.php?t=")) {
                try {
                  const topicRes = await context.fetch(item.magnetUri, { headers });
                  if (topicRes.ok) {
                    const topicHtml = await topicRes.text();
                    const { magnetUri, infoHash } = extractMagnetFromTopicHtml(topicHtml);
                    if (magnetUri) item.magnetUri = magnetUri;
                    if (infoHash) item.infoHash = infoHash;
                  }
                } catch {
                  // keep topic URL fallback
                }
              }
            })
          );
          break;
        }
      } catch (e: any) {
        context.logger.warn(`RuTracker search error for query '${query}': ${e?.message || e}`);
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
