import { defineProvider } from "@zenith-anime/sdk/provider";
import { loadHtml } from "@zenith-anime/sdk/dom";
import {
  cleanForSearch,
  detectQuality,
  extractInfoHashFromMagnet,
  extractQueryCandidates,
  formatHttpError,
  normalizeBaseUrl,
  parseByteSize,
  parseIntSafe,
  runProbe,
  runTest,
  type MediaRef,
  type ProviderContext,
  type ProviderTorrentSource,
} from "@zenith-anime/sdk";

const DEFAULT_MIRROR = "https://rutor.info";
const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
};

export function parseRutorHtml(html: string): ProviderTorrentSource[] {
  if (!html || !html.includes("<table")) return [];
  const $ = loadHtml(html);
  const results: ProviderTorrentSource[] = [];

  $("tr.gai, tr.tum, tr.g, tr.o, #index tr:not(.backgr)").each((_, row) => {
    const td = $(row).find("td");
    if (td.length < 4) return;

    const magnetUri = $(td[1]).find("a[href^='magnet:']").attr("href")?.trim() || null;
    if (!magnetUri) return;

    const title = $(td[1])
      .find("a")
      .filter((_, a) => !$(a).attr("href")?.startsWith("magnet:"))
      .last()
      .text()
      .trim();
    if (!title) return;

    const size = parseByteSize($(td[2]).text().trim());
    const seeders = parseIntSafe($(td[3]).find("span.green").text().replace(/\u00A0/g, "")) ?? 0;
    const leechers = parseIntSafe($(td[3]).find("span.red").text().replace(/\u00A0/g, "")) ?? 0;
    const quality = detectQuality(title, "1080p") ?? "1080p";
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

async function resolveMirror(context: ProviderContext): Promise<string> {
  return normalizeBaseUrl(await context.getMirror(DEFAULT_MIRROR));
}

export default defineProvider({
  async test(context) {
    return runTest(async () => {
      const mirror = await resolveMirror(context);
      const res = await context.fetch(`${mirror}/index.php`, { headers: BROWSER_HEADERS });
      if (res.status >= 200 && res.status < 400) {
        return { ok: true, message: `RuTor доступен (${mirror})` };
      }
      return { ok: false, message: await formatHttpError(res, "RuTor") };
    });
  },

  async probeStatus(context) {
    return runProbe(async () => ({
      ok: true,
      status: "OK",
      details: { mirror: await resolveMirror(context) },
    }));
  },

  async searchTorrents(mediaRef: MediaRef, context: ProviderContext): Promise<ProviderTorrentSource[]> {
    const candidates = extractQueryCandidates(mediaRef, {
      preferRussian: true,
      includeCleaned: true,
    });
    const queries = Array.from(
      new Set(
        candidates
          .map((q) => cleanForSearch(q))
          .filter(Boolean),
      ),
    );
    if (queries.length === 0 && mediaRef.id) {
      queries.push(mediaRef.id);
    }

    const mirror = await resolveMirror(context);
    const allResults: ProviderTorrentSource[] = [];
    const seenHashes = new Set<string>();

    for (const query of queries) {
      try {
        const url = `${mirror}/search/0/0/0/0/${encodeURIComponent(query).replace(/%20/g, "+")}`;
        const res = await context.fetch(url, { headers: BROWSER_HEADERS });
        if (!res.ok) {
          if (res.status === 403 || res.status >= 500) break;
          continue;
        }

        const items = parseRutorHtml(await res.text());
        for (const item of items) {
          const key = item.infoHash || item.magnetUri || item.title;
          if (!seenHashes.has(key)) {
            seenHashes.add(key);
            allResults.push(item);
          }
        }
        if (allResults.length > 0) break;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        context.logger.warn(`RuTor search error for query '${query}': ${msg}`);
        break;
      }
    }

    return allResults;
  },
});
