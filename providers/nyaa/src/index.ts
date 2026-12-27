import { defineProvider } from "@zenith-anime/sdk/provider";
import { loadHtml } from "@zenith-anime/sdk/dom";
import {
  buildMagnetUri,
  buildMirrorList,
  detectQuality,
  extractInfoHashFromMagnet,
  extractQueryCandidates,
  fetchWithMirrors,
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

const DEFAULT_NYAA_MIRRORS = ["https://nyaa.si", "https://nyaa.land"] as const;
const NYAA_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  Accept: "application/rss+xml, application/xml, text/xml",
};

export const DEFAULT_NYAA_TRACKERS = [
  "http://nyaa.tracker.wf:7777/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://exodus.desync.com:6969/announce",
  "udp://tracker.torrent.eu.org:451/announce",
];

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
        if (tagName === "nyaa:seeders" || tagName === "seeders") seeders = parseIntSafe(text) ?? 0;
        if (tagName === "nyaa:leechers" || tagName === "leechers") {
          leechers = parseIntSafe(text) ?? 0;
        }
        if (tagName === "nyaa:size" || tagName === "size") sizeStr = text;
      });

    if (!infoHash && link.startsWith("magnet:")) {
      infoHash = extractInfoHashFromMagnet(link) ?? "";
    }

    let magnetUri: string | null = null;
    if (link.startsWith("magnet:")) {
      magnetUri = link;
    } else if (infoHash) {
      magnetUri = buildMagnetUri(infoHash, title, DEFAULT_NYAA_TRACKERS);
    } else if (link) {
      magnetUri = link;
    }

    results.push({
      title,
      infoHash: infoHash || null,
      magnetUri,
      size: parseByteSize(sizeStr),
      seeders,
      leechers,
      quality: detectQuality(title, "1080p") ?? "1080p",
      trackerName: "Nyaa",
      translationName: "Subs/Original",
      translationType: "SUB",
    });
  });

  return results;
}

export async function getEffectiveMirror(context: ProviderContext): Promise<string> {
  const configured = (await context.getMirror(DEFAULT_NYAA_MIRRORS[0])).trim();
  return normalizeBaseUrl(configured.startsWith("http") ? configured : DEFAULT_NYAA_MIRRORS[0]);
}

async function getNyaaMirrors(context: ProviderContext): Promise<string[]> {
  const configured = (await context.getSetting("mirror"))?.trim();
  return buildMirrorList(
    configured && configured.startsWith("http") ? configured : null,
    DEFAULT_NYAA_MIRRORS
  );
}

export default defineProvider({
  async test(context) {
    return runTest(async () => {
      const mirrors = await getNyaaMirrors(context);
      const { mirror } = await fetchWithMirrors(
        mirrors,
        async (candidate) => {
          const res = await context.fetch(`${candidate}/`, {
            params: { page: "rss" },
            headers: NYAA_HEADERS,
          });
          if (res.status >= 200 && res.status < 400) return res;
          throw new Error(await formatHttpError(res, "Nyaa"));
        },
        context.logger
      );
      return `Nyaa доступен (${mirror})`;
    });
  },

  async probeStatus(context) {
    return runProbe(async () => ({
      ok: true,
      details: { mirror: await getEffectiveMirror(context) },
    }));
  },

  async searchTorrents(mediaRef: MediaRef, context: ProviderContext): Promise<ProviderTorrentSource[]> {
    const queries = extractQueryCandidates(mediaRef);
    if (queries.length === 0 && mediaRef.id) {
      queries.push(mediaRef.id);
    }

    const mirrors = await getNyaaMirrors(context);
    const deadMirrors = new Set<string>();
    const allResults: ProviderTorrentSource[] = [];
    const seenKeys = new Set<string>();

    for (const query of queries) {
      const liveMirrors = mirrors.filter((m) => !deadMirrors.has(m));
      if (liveMirrors.length === 0) break;

      try {
        const { result: items } = await fetchWithMirrors(
          liveMirrors,
          async (mirror) => {
            try {
              const res = await context.fetch(`${mirror}/`, {
                params: { page: "rss", q: query, c: "1_2", f: 0 },
                headers: NYAA_HEADERS,
              });
              if (!res.ok) {
                if (res.status === 403 || res.status >= 500) {
                  deadMirrors.add(mirror);
                }
                throw new Error(`HTTP ${res.status}`);
              }
              return parseNyaaRss(await res.text());
            } catch (err) {
              deadMirrors.add(mirror);
              throw err;
            }
          },
          context.logger
        );

        if (items.length > 0) {
          for (const item of items) {
            const key = item.infoHash || item.magnetUri || item.title;
            if (!seenKeys.has(key)) {
              seenKeys.add(key);
              allResults.push(item);
            }
          }
          break;
        }
      } catch {
        continue;
      }
    }

    return allResults;
  },
});
