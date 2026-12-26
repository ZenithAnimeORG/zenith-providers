import { describe, it, expect } from "vitest";
import providerExport, { getEffectiveMirror, parseNyaaRss } from "../src/index.js";
import { createTestContext } from "@zenith-anime/sdk/testing";

const provider = providerExport.definition;

describe("Nyaa Torrent Provider", () => {
  describe("getEffectiveMirror", () => {
    it("resolves effective mirror URL with fallback", async () => {
      const custom = createTestContext({ settings: { mirror: "https://nyaa.land/" } });
      expect(await getEffectiveMirror(custom)).toBe("https://nyaa.land");

      const fallback = createTestContext();
      expect(await getEffectiveMirror(fallback)).toBe("https://nyaa.si");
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
      expect(item1.magnetUri).toContain(
        "magnet:?xt=urn:btih:4b98c36671c6bc1b8a5b28d7a31b4021be07ef02"
      );
      expect(item1.size).toBe(Math.round(1.4 * 1024 * 1024 * 1024));
      expect(item1.seeders).toBe(150);
      expect(item1.leechers).toBe(12);
      expect(item1.quality).toBe("1080p");
      expect(item1.trackerName).toBe("Nyaa");
      expect(item1.translationType).toBe("SUB");

      const item2 = results[1];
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

      const ctx = createTestContext({
        settings: { mirror: "https://nyaa.si" },
        onFetch: () => mockXml,
      });

      const results = await provider.searchTorrents!(
        { id: "52991", title: "Sousou no Frieren" },
        ctx
      );

      expect(results).toHaveLength(1);
      expect(results[0].title).toBe("[SubsPlease] Frieren - 01 (1080p)");
      expect(results[0].seeders).toBe(45);
      expect(results[0].infoHash).toBe("1111222233334444555566667777888899990000");
      expect(ctx.requests[0].url).toContain("https://nyaa.si/?");
      expect(ctx.requests[0].url).toContain("page=rss");
      expect(ctx.requests[0].url).toContain("c=1_2");
      expect(ctx.requests[0].url).toContain("f=0");
    });

    it("tries alternate titles when first query returns no results", async () => {
      let call = 0;
      const ctx = createTestContext({
        settings: { mirror: "https://nyaa.si" },
        onFetch: () => {
          call++;
          if (call === 1) return "<rss><channel></channel></rss>";
          return `
            <rss><channel>
              <item>
                <title>[Erai-raws] Frieren 01 (1080p)</title>
                <link>magnet:?xt=urn:btih:2222</link>
                <size>800 MiB</size>
                <seeders>20</seeders>
              </item>
            </channel></rss>
          `;
        },
      });

      const results = await provider.searchTorrents!(
        { id: "1", title: "Frieren", alternateTitles: ["Sousou no Frieren"] },
        ctx
      );

      expect(results).toHaveLength(1);
      expect(ctx.requests).toHaveLength(2);
    });

    it("stops retrying mirrors that return 403/5xx across multiple query variants", async () => {
      const ctx = createTestContext({
        settings: { mirror: "https://nyaa.si" },
        onFetch: () => ({ status: 403 }),
      });

      const results = await provider.searchTorrents!(
        { id: "1", title: "Frieren", alternateTitles: ["Sousou no Frieren", "Фрирен"] },
        ctx
      );

      expect(results).toEqual([]);
      expect(ctx.requests).toHaveLength(2);
    });
  });

  describe("test and probeStatus", () => {
    it("reports test success when Nyaa RSS feed responds 200", async () => {
      const ctx = createTestContext({
        settings: { mirror: "https://nyaa.si" },
        onFetch: () => ({ status: 200, body: "<rss/>" }),
      });

      const res = await provider.test!(ctx);
      expect(res.success).toBe(true);
      expect(res.message).toContain("Nyaa доступен");
    });

    it("reports test failure on HTTP error", async () => {
      const ctx = createTestContext({
        settings: { mirror: "https://nyaa.si" },
        onFetch: () => ({ status: 503 }),
      });

      const res = await provider.test!(ctx);
      expect(res.success).toBe(false);
      expect((res as { error?: string }).error).toContain("503");
    });

    it("returns probe status with mirror URL", async () => {
      const ctx = createTestContext({ settings: { mirror: "https://nyaa.si" } });
      const status = await provider.probeStatus!(ctx);
      expect(status.status).toBe("OK");
      expect(status.isOperational).toBe(true);
      expect(status.details?.mirror).toBe("https://nyaa.si");
    });
  });
});
