import { describe, it, expect, vi, beforeEach } from "vitest";
import providerExport, {
  parseByteSize,
  parseQuality,
  cleanForSearch,
  parseRuTrackerHtml,
  extractMagnetFromTopicHtml,
  getEffectiveMirror,
} from "../src/index.js";
import { ProviderContext } from "@zenith-anime/sdk";

const provider = providerExport.definition;

describe("RuTracker Torrent Provider (TypeScript)", () => {
  let mockFetch: any;
  let mockContext: ProviderContext;
  let settings: Record<string, string>;

  beforeEach(() => {
    settings = {
      mirror: "https://rutracker.org",
      cookie: "bb_session=test_session_token_123",
    };

    mockFetch = vi.fn();
    mockContext = {
      async fetch(url: string, init?: any) {
        return mockFetch(url, init);
      },
      async getSetting(key: string) {
        return settings[key] ?? null;
      },
      async setSetting(key: string, value: string) {
        settings[key] = value;
      },
      logger: {
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
      },
    } as unknown as ProviderContext;
  });

  describe("Utility functions", () => {
    it("parses size with RuTracker arrow symbol and units", () => {
      expect(parseByteSize("1.42 GB ↓")).toBe(Math.round(1.42 * 1024 * 1024 * 1024));
      expect(parseByteSize("850 MB")).toBe(850 * 1024 * 1024);
      expect(parseByteSize("2.5 ГБ ↓")).toBe(Math.round(2.5 * 1024 * 1024 * 1024));
      expect(parseByteSize("")).toBe(0);
    });

    it("parses video quality from title", () => {
      expect(parseQuality("Клинок, рассекающий демонов [26 из 26] (2019) BDRip 1080p")).toBe("1080p");
      expect(parseQuality("Клинок, рассекающий демонов (2019) HDTV 720p")).toBe("720p");
      expect(parseQuality("Клинок, рассекающий демонов (2020) WEB-DL 2160p")).toBe("2160p");
    });

    it("cleans title for search", () => {
      expect(cleanForSearch("Врата Штейна: Дежавю (2013)")).toBe("Врата Штейна Дежавю 2013");
    });

    it("extracts magnet and infoHash from topic page HTML", () => {
      const topicHtml = `
        <html><body>
          <div class="attach_link">
            <a class="magnet-link" href="magnet:?xt=urn:btih:4b98c36671c6bc1b8a5b28d7a31b4021be07ef02&dn=Anime">Скачать по magnet</a>
          </div>
        </body></html>
      `;
      const res = extractMagnetFromTopicHtml(topicHtml);
      expect(res.magnetUri).toContain("magnet:?xt=urn:btih:4b98c36671c6bc1b8a5b28d7a31b4021be07ef02");
      expect(res.infoHash).toBe("4b98c36671c6bc1b8a5b28d7a31b4021be07ef02");
    });

    it("resolves effective mirror", async () => {
      settings.mirror = "https://rutracker.net/";
      expect(await getEffectiveMirror(mockContext)).toBe("https://rutracker.net");

      settings = {};
      expect(await getEffectiveMirror(mockContext)).toBe("https://rutracker.org");
    });
  });

  describe("parseRuTrackerHtml", () => {
    it("parses search table rows into torrent releases", () => {
      const html = `
        <table id="tor-tbl">
          <tr class="tCenter">
            <td>1</td>
            <td>2</td>
            <td>3</td>
            <td class="t-title-col">
              <a class="genmed" href="viewtopic.php?t=6425123">Провожающая в последний путь Фрирен / Sousou no Frieren [01-28] (2023) BDRip 1080p</a>
            </td>
            <td>5</td>
            <td class="tor-size">1.45 GB ↓</td>
            <td class="seedmed"><b class="seedmed">240</b></td>
            <td class="leechmed">15</td>
            <td>9</td>
            <td>10</td>
          </tr>
        </table>
      `;

      const items = parseRuTrackerHtml(html, "https://rutracker.org");
      expect(items).toHaveLength(1);
      expect(items[0].title).toContain("Провожающая в последний путь Фрирен");
      expect(items[0].magnetUri).toBe("https://rutracker.org/forum/viewtopic.php?t=6425123");
      expect(items[0].size).toBe(Math.round(1.45 * 1024 * 1024 * 1024));
      expect(items[0].seeders).toBe(240);
      expect(items[0].leechers).toBe(15);
      expect(items[0].quality).toBe("1080p");
      expect(items[0].trackerName).toBe("RuTracker");
    });

    it("returns empty array for HTML without tCenter rows", () => {
      expect(parseRuTrackerHtml("", "https://rutracker.org")).toEqual([]);
    });
  });

  describe("searchTorrents", () => {
    it("searches with query and resolves topic magnet URI", async () => {
      const mockHtml = `
        <table>
          <tr class="tCenter">
            <td>1</td><td>2</td><td>3</td>
            <td><a class="genmed" href="viewtopic.php?t=1001">Фрирен 1080p</a></td>
            <td>5</td><td>1.2 GB ↓</td><td><b>100</b></td><td>5</td><td>9</td><td>10</td>
          </tr>
        </table>
      `;

      const topicHtml = `
        <div class="attach_link">
          <a class="magnet-link" href="magnet:?xt=urn:btih:4b98c36671c6bc1b8a5b28d7a31b4021be07ef02&dn=Frieren">Скачать</a>
        </div>
      `;

      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("tracker.php")) {
          return { ok: true, status: 200, text: async () => mockHtml };
        } else if (url.includes("viewtopic.php?t=1001")) {
          return { ok: true, status: 200, text: async () => topicHtml };
        }
        return { ok: false, status: 404, text: async () => "" };
      });

      const results = await provider.searchTorrents!(
        { id: "1", title: "Frieren" },
        mockContext
      );

      expect(results).toHaveLength(1);
      expect(results[0].seeders).toBe(100);
      expect(results[0].infoHash).toBe("4b98c36671c6bc1b8a5b28d7a31b4021be07ef02");
      expect(results[0].magnetUri).toContain("magnet:?xt=urn:btih:4b98c36671c6bc1b8a5b28d7a31b4021be07ef02");
      expect(mockFetch).toHaveBeenCalledWith(
        "https://rutracker.org/forum/tracker.php?nm=Frieren",
        expect.objectContaining({
          headers: expect.objectContaining({
            Cookie: "bb_session=test_session_token_123",
          }),
        })
      );
    });

    it("falls back to topic URL if topic page fetch fails", async () => {
      const mockHtml = `
        <table>
          <tr class="tCenter">
            <td>1</td><td>2</td><td>3</td>
            <td><a class="genmed" href="viewtopic.php?t=1002">Фрирен 720p</a></td>
            <td>5</td><td>800 MB ↓</td><td><b>50</b></td><td>2</td><td>9</td><td>10</td>
          </tr>
        </table>
      `;

      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("tracker.php")) {
          return { ok: true, status: 200, text: async () => mockHtml };
        }
        return { ok: false, status: 500, text: async () => "Internal Error" };
      });

      const results = await provider.searchTorrents!(
        { id: "1", title: "Frieren" },
        mockContext
      );

      expect(results).toHaveLength(1);
      expect(results[0].magnetUri).toBe("https://rutracker.org/forum/viewtopic.php?t=1002");
    });
  });

  describe("test and probeStatus", () => {
    it("reports test success when RuTracker responds 200", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
      });

      const res = await provider.test!(mockContext);
      expect(res.success).toBe(true);
      expect(res.message).toContain("RuTracker доступен");
    });

    it("reports test failure when HTTP error occurs", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
      });

      const res = await provider.test!(mockContext);
      expect(res.success).toBe(false);
      expect((res as { error?: string }).error).toContain("500");
    });

    it("returns probe status with mirror URL", async () => {
      const status = await provider.probeStatus!(mockContext);
      expect(status.status).toBe("OK");
      expect(status.isOperational).toBe(true);
      expect(status.details?.mirror).toBe("https://rutracker.org");
    });
  });
});
