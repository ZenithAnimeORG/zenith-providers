import { defineProvider } from "@zenith-anime/sdk/provider";
import { loadHtml } from "@zenith-anime/sdk/dom";
import {
  buildMagnetUri,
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

const DEFAULT_MIRROR = "https://rutracker.org";
const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
};

export interface RuTrackerSearchItem extends ProviderTorrentSource {
  topicUrl: string | null;
}

export function parseRuTrackerHtml(html: string, baseUrl: string): RuTrackerSearchItem[] {
  if (!html || !html.includes("<table")) return [];
  const $ = loadHtml(html);
  const cleanBase = normalizeBaseUrl(baseUrl);
  const results: RuTrackerSearchItem[] = [];

  $("tr.tCenter").each((_, row) => {
    const td = $(row).find("td");
    if (td.length < 10) return;

    const titleEl = $(td[3]).find("a.genmed, a.tt-text").first();
    const title = titleEl.text().trim();
    if (!title) return;

    const href = titleEl.attr("href") || "";
    const topicId = href.includes("t=") ? href.substring(href.indexOf("t=") + 2).split("&")[0] : "";
    const topicUrl = topicId ? `${cleanBase}/forum/viewtopic.php?t=${topicId}` : null;

    const sizeStr = $(td[5]).text().split("↓")[0].trim();
    const size = parseByteSize(sizeStr);
    const seeders = parseIntSafe($(td[6]).find("b.seedmed, b").text()) ?? 0;
    const leechers = parseIntSafe($(td[7]).text()) ?? 0;
    const quality = detectQuality(title, "1080p") ?? "1080p";

    results.push({
      title,
      infoHash: null,
      magnetUri: null,
      topicUrl,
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

export function extractMagnetFromTopicHtml(topicHtml: string): { magnetUri: string | null; infoHash: string | null } {
  if (!topicHtml) return { magnetUri: null, infoHash: null };
  const $ = loadHtml(topicHtml);
  let magnetUri =
    $("a.magnet-link").first().attr("href")?.trim() ||
    $("a[href^='magnet:']").first().attr("href")?.trim() ||
    null;

  let infoHash = extractInfoHashFromMagnet(magnetUri);

  if (!infoHash) {
    const hashText = $("#tor-hash, .tor-hash").text().trim();
    if (/^[a-fA-F0-9]{40}$/.test(hashText)) {
      infoHash = hashText.toLowerCase();
      if (!magnetUri) {
        magnetUri = buildMagnetUri(infoHash);
      }
    }
  }

  return { magnetUri, infoHash };
}

async function resolveMirror(context: ProviderContext): Promise<string> {
  return normalizeBaseUrl(await context.getMirror(DEFAULT_MIRROR));
}

export default defineProvider({
  async test(context) {
    return runTest(async () => {
      const mirror = await resolveMirror(context);
      const res = await context.fetch(`${mirror}/forum/index.php`, { headers: BROWSER_HEADERS });
      if (res.status >= 200 && res.status < 400) {
        return { ok: true, message: `RuTracker доступен (${mirror})` };
      }
      return { ok: false, message: await formatHttpError(res, "RuTracker") };
    });
  },

  async probeStatus(context) {
    return runProbe(async () => {
      const mirror = await resolveMirror(context);
      const cookie = (await context.getSetting("cookie"))?.trim();
      if (!cookie) {
        return {
          ok: false,
          status: "DEGRADED",
          message: "Для поиска на RuTracker требуется cookie (bb_session) в настройках",
          details: { mirror },
        };
      }
      return { ok: true, status: "OK", details: { mirror } };
    });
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
    const cookie = (await context.getSetting("cookie"))?.trim();
    if (!cookie) {
      context.logger.warn("RuTracker search skipped: cookie (bb_session) is not configured");
      return [];
    }
    const headers: Record<string, string> = {
      ...BROWSER_HEADERS,
      Cookie: cookie.includes("=") ? cookie : `bb_session=${cookie}`,
    };

    const parsedItems: RuTrackerSearchItem[] = [];
    const seenTitles = new Set<string>();

    for (const query of queries) {
      try {
        const res = await context.fetch(`${mirror}/forum/tracker.php`, {
          params: { nm: query },
          headers,
          timeoutMillis: 8000,
        });
        if (!res.ok) continue;

        for (const item of parseRuTrackerHtml(await res.text(), mirror)) {
          if (!seenTitles.has(item.title)) {
            seenTitles.add(item.title);
            parsedItems.push(item);
          }
        }
        if (parsedItems.length > 0) break;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        context.logger.warn(`RuTracker search error for query '${query}': ${msg}`);
      }
    }

    if (parsedItems.length === 0) return [];

    // Resolve magnet links from topic pages; drop entries whose magnet could not be resolved
    const resolved = await Promise.all(
      parsedItems.slice(0, 10).map(async (item): Promise<ProviderTorrentSource | null> => {
        if (!item.topicUrl) return null;
        try {
          const topicRes = await context.fetch(item.topicUrl, { headers, timeoutMillis: 8000 });
          if (!topicRes.ok) return null;
          const { magnetUri, infoHash } = extractMagnetFromTopicHtml(await topicRes.text());
          if (!magnetUri) return null;
          const { topicUrl: _topicUrl, ...source } = item;
          return { ...source, magnetUri, infoHash };
        } catch {
          return null;
        }
      }),
    );

    return resolved.filter((item): item is ProviderTorrentSource => item !== null);
  },

  async getAccountProfile(context) {
    const cookie = (await context.getSetting("cookie"))?.trim();
    const username = (await context.getSetting("username"))?.trim();
    if (cookie) {
      return {
        isAuthenticated: true,
        username: username || "bb_session",
        displayName: username || "Аккаунт RuTracker",
        statusText: "Поиск активен (cookie)",
        method: "COOKIES",
      };
    }
    if (username && (await context.getSetting("password"))?.trim()) {
      return {
        isAuthenticated: true,
        username,
        displayName: username,
        statusText: "Сохранены данные входа (для поиска нужен bb_session)",
        method: "LOGIN_PASSWORD",
      };
    }
    return { isAuthenticated: false };
  },

  async authenticate(method, payload, context) {
    if (method === "COOKIES") {
      const cookies = (payload.cookies || "").trim();
      if (!cookies) throw new Error("Вставьте bb_session или строку Cookie RuTracker");
      await context.setSetting("cookie", cookies);
      const username = (await context.getSetting("username"))?.trim();
      return {
        isAuthenticated: true,
        username: username || "bb_session",
        displayName: username || "Аккаунт RuTracker",
        statusText: "Поиск активен (cookie)",
        method: "COOKIES",
      };
    }
    if (method === "LOGIN_PASSWORD") {
      const login = (payload.login || "").trim();
      const password = payload.password || "";
      if (!login || !password) throw new Error("Укажите логин и пароль RuTracker");
      await context.setSetting("username", login);
      await context.setSetting("password", password);
      return {
        isAuthenticated: true,
        username: login,
        displayName: login,
        statusText: "Сохранены данные входа (для поиска нужен bb_session)",
        method: "LOGIN_PASSWORD",
      };
    }
    throw new Error(`Метод ${method} не поддерживается RuTracker`);
  },

  async logout(context) {
    await context.setSetting("cookie", "");
    await context.setSetting("username", "");
    await context.setSetting("password", "");
  },
});
