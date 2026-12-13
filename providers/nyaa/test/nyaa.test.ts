import { describe, it, expect, vi, beforeEach } from "vitest";
import providerExport, {
  parseByteSize,
  parseQuality,
  buildMagnetUri,
  parseNyaaRss,
  getEffectiveMirror,
} from "../src/index.js";
import { ProviderContext } from "@zenith-anime/sdk";

const provider = providerExport.definition;

describe("Nyaa Torrent Provider (TypeScript)", () => {
  let mockFetch: any;
  let mockContext: ProviderContext;
  let settings: Record<string, string>;

  beforeEach(() => {
    settings = {
      mirror: "https://nyaa.si",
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
    it("parses various byte size units", () => {
      expect(parseByteSize("1.4 GiB")).toBe(Math.round(1.4 * 1024 * 1024 * 1024));
      expect(parseByteSize("850.5 MiB")).toBe(Math.round(850.5 * 1024 * 1024));
      expect(parseByteSize("512 KiB")).toBe(512 * 1024);
      expect(parseByteSize("1024 B")).toBe(1024);
      expect(parseByteSize("2.5 GB")).toBe(Math.round(2.5 * 1024 * 1024 * 1024));
      expect(parseByteSize("")).toBe(0);
      expect(parseByteSize("invalid")).toBe(0);
    });

    it("parses video quality from torrent titles", () => {
      expect(parseQuality("[Erai-raws] Frieren - 01 [1080p][HEVC].mkv")).toBe("1080p");
      expect(parseQuality("[SubsPlease] Frieren - 01 (720p) [ABCD].mkv")).toBe("720p");
      expect(parseQuality("[Judas] Frieren - 01 [4k][HDR].mkv")).toBe("2160p");
      expect(parseQuality("[Anime Time] Frieren - 01 [2160p].mkv")).toBe("2160p");
      expect(parseQuality("Frieren - 01 [480p].mp4")).toBe("480p");
      expect(parseQuality("Frieren BDRip Remux")).toBe("1080p");
      expect(parseQuality("Unknown release")).toBe("1080p");
    });

    it("constructs valid magnet URIs with infoHash and trackers", () => {
      const magnet = buildMagnetUri("4B98C36671C6BC1B8A5B28D7A31B4021BE07EF02", "Frieren 01");
      expect(magnet).toContain("magnet:?xt=urn:btih:4b98c36671c6bc1b8a5b28d7a31b4021be07ef02");
      expect(magnet).toContain("&dn=Frieren%2001");
      expect(magnet).toContain("&tr=");
    });

    it("resolves effective mirror URL", async () => {
      settings.mirror = "https://nyaa.land/";
      expect(await getEffectiveMirror(mockContext)).toBe("https://nyaa.land");

      settings = {};
      expect(await getEffectiveMirror(mockContext)).toBe("https://nyaa.si");
    });
  });

  describe("parseNyaaRss", () => {
    it("parses namespaced Nyaa RSS XML feed into torrent sources", () => {
      const xml = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:nyaa="https://nyaa.si/xmlns/nyaa">
  <channel>
    <title>Nyaa - Anime - English-translated</title>
    <item>
      <title>[SubsPlease] Sousou no Frieren - 01 (1080p) [98D8D5D5].mkv</title>
      <link>https://nyaa.si/download/1720000.torrent</link>
      <guid isPermaLink="true">https://nyaa.si/view/1720000</guid>
      <nyaa:infoHash>4b98c36671c6bc1b8a5b28d7a31b4021be07ef02</nyaa:infoHash>
      <nyaa:categoryId>1_2</nyaa:categoryId>
      <nyaa:category>Anime - English-translated</nyaa:category>
      <nyaa:size>1.4 GiB</nyaa:size>
      <nyaa:seeders>150</nyaa:seeders>
      <nyaa:leechers>12</nyaa:leechers>
    </item>
    <item>
      <title>[Erai-raws] Sousou no Frieren - 01 [720p].mkv</title>
      <link>magnet:?xt=urn:btih:aabbccddeeff00112233445566778899aabbccdd</link>
      <nyaa:infoHash>aabbccddeeff00112233445566778899aabbccdd</nyaa:infoHash>
      <nyaa:size>750 MiB</nyaa:size>
      <nyaa:seeders>80</nyaa:seeders>
      <nyaa:leechers>5</nyaa:leechers>
    </item>
  </channel>
</rss>`;

      const results = parseNyaaRss(xml);
      expect(results).toHaveLength(2);

      const item1 = results[0];
      expect(item1.title).toBe("[SubsPlease] Sousou no Frieren - 01 (1080p) [98D8D5D5].mkv");
      expect(item1.infoHash).toBe("4b98c36671c6bc1b8a5b28d7a31b4021be07ef02");
      expect(item1.magnetUri).toContain("magnet:?xt=urn:btih:4b98c36671c6bc1b8a5b28d7a31b4021be07ef02");
      expect(item1.size).toBe(Math.round(1.4 * 1024 * 1024 * 1024));
      expect(item1.seeders).toBe(150);
      expect(item1.leechers).toBe(12);
      expect(item1.quality).toBe("1080p");
      expect(item1.trackerName).toBe("Nyaa");
      expect(item1.translationType).toBe("SUB");

      const item2 = results[1];
      expect(item2.title).toBe("[Erai-raws] Sousou no Frieren - 01 [720p].mkv");
      expect(item2.quality).toBe("720p");
      expect(item2.seeders).toBe(80);
      expect(item2.size).toBe(Math.round(750 * 1024 * 1024));
    });

    it("returns empty array for invalid or empty XML", () => {
      expect(parseNyaaRss("")).toEqual([]);
      expect(parseNyaaRss("<channel></channel>")).toEqual([]);
    });
  });

  describe("searchTorrents", () => {
    it("searches RSS feed by media title and returns parsed torrent releases", async () => {
      const mockXml = `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0">
  <channel>
    <item>
      <title>[SubsPlease] Frieren - 01 (1080p)</title>
      <link>magnet:?xt=urn:btih:1111222233334444555566667777888899990000</link>
      <size>1.2 GiB</size>
      <seeders>45</seeders>
      <leechers>2</leechers>
    </item>
  </channel>
</rss>`;

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => mockXml,
      });

      const results = await provider.searchTorrents!(
        { id: "52991", title: "Sousou no Frieren" },
        mockContext
      );

      expect(results).toHaveLength(1);
      expect(results[0].title).toBe("[SubsPlease] Frieren - 01 (1080p)");
      expect(results[0].seeders).toBe(45);
      expect(mockFetch).toHaveBeenCalledWith(
        "https://nyaa.si/?page=rss&q=Sousou%20no%20Frieren&c=1_2&f=0",
        expect.anything()
      );
    });

    it("tries alternate titles when first query returns no results", async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          text: async () => "<rss><channel></channel></rss>",
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          text: async () => `
            <rss><channel>
              <item>
                <title>[Erai-raws] Frieren 01 (1080p)</title>
                <link>magnet:?xt=urn:btih:2222</link>
                <size>800 MiB</size>
                <seeders>20</seeders>
              </item>
            </channel></rss>
          `,
        });

      const results = await provider.searchTorrents!(
        { id: "1", title: "Frieren", alternateTitles: ["Sousou no Frieren"] },
        mockContext
      );

      expect(results).toHaveLength(1);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it("stops retrying mirrors that return 403/5xx across multiple query variants", async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 403 });

      const results = await provider.searchTorrents!(
        { id: "1", title: "Frieren", alternateTitles: ["Sousou no Frieren", "Фрирен"] },
        mockContext
      );

      expect(results).toEqual([]);
      // Only 2 mirrors probed once each, not 3 queries * 2 mirrors = 6
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  describe("getTorrentSources", () => {
    it("searches with padded episode number first", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => `
          <rss><channel>
            <item>
              <title>[SubsPlease] Frieren - 05 (1080p)</title>
              <link>magnet:?xt=urn:btih:5555</link>
              <size>1.3 GiB</size>
              <seeders>60</seeders>
            </item>
          </channel></rss>
        `,
      });

      const results = await provider.getTorrentSources!(
        { id: "1", title: "Frieren" },
        5,
        mockContext
      );

      expect(results).toHaveLength(1);
      expect(mockFetch).toHaveBeenCalledWith(
        "https://nyaa.si/?page=rss&q=Frieren%2005&c=1_2&f=0",
        expect.anything()
      );
    });
  });

  describe("test and probeStatus", () => {
    it("reports test success when Nyaa RSS feed responds 200", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
      });

      const res = await provider.test!(mockContext);
      expect(res.success).toBe(true);
      expect(res.message).toContain("Nyaa доступен");
    });

    it("reports test failure on HTTP error", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 503,
      });

      const res = await provider.test!(mockContext);
      expect(res.success).toBe(false);
      expect((res as { error?: string }).error).toContain("503");
    });

    it("returns probe status with mirror URL", async () => {
      const status = await provider.probeStatus!(mockContext);
      expect(status.status).toBe("OK");
      expect(status.isOperational).toBe(true);
      expect(status.details?.mirror).toBe("https://nyaa.si");
    });
  });
});
