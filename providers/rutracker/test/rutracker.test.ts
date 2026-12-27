import { describe, it, expect } from "vitest";
import { createTestContext } from "@zenith-anime/sdk/testing";
import providerExport, {
  parseRuTrackerHtml,
  extractMagnetFromTopicHtml,
} from "../src/index.js";

const provider = providerExport.definition;

describe("RuTracker Torrent Provider", () => {
  describe("extractMagnetFromTopicHtml", () => {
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

    it("synthesizes magnet URI from #tor-hash when magnet anchor is missing", () => {
      const topicHtml = `<span id="tor-hash">4B98C36671C6BC1B8A5B28D7A31B4021BE07EF02</span>`;
      const res = extractMagnetFromTopicHtml(topicHtml);
      expect(res.infoHash).toBe("4b98c36671c6bc1b8a5b28d7a31b4021be07ef02");
      expect(res.magnetUri).toBe("magnet:?xt=urn:btih:4b98c36671c6bc1b8a5b28d7a31b4021be07ef02");
    });
  });

  describe("parseRuTrackerHtml", () => {
    it("parses search table rows into torrent release candidates with topicUrl", () => {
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
      expect(items[0]).toMatchObject({
        magnetUri: null,
        topicUrl: "https://rutracker.org/forum/viewtopic.php?t=6425123",
        size: Math.round(1.45 * 1024 * 1024 * 1024),
        seeders: 240,
        leechers: 15,
        quality: "1080p",
        trackerName: "RuTracker",
      });
      expect(items[0].title).toContain("Провожающая в последний путь Фрирен");
    });

    it("returns empty array for HTML without table", () => {
      expect(parseRuTrackerHtml("", "https://rutracker.org")).toEqual([]);
      expect(parseRuTrackerHtml("<html><body>No results</body></html>", "https://rutracker.org")).toEqual([]);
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

      const context = createTestContext({
        settings: {
          mirror: "https://rutracker.org",
          cookie: "bb_session=test_session_token_123",
        },
        onFetch: (url) => {
          if (url.includes("tracker.php")) return { status: 200, body: mockHtml };
          if (url.includes("viewtopic.php?t=1001")) return { status: 200, body: topicHtml };
          return { status: 404, body: "" };
        },
      });

      const results = await provider.searchTorrents!({ id: "1", title: "Frieren" }, context);

      expect(results).toHaveLength(1);
      expect(results[0].seeders).toBe(100);
      expect(results[0].infoHash).toBe("4b98c36671c6bc1b8a5b28d7a31b4021be07ef02");
      expect(results[0].magnetUri).toContain("magnet:?xt=urn:btih:4b98c36671c6bc1b8a5b28d7a31b4021be07ef02");
      expect(context.requests[0]?.url).toBe("https://rutracker.org/forum/tracker.php?nm=Frieren");
      expect(context.requests[0]?.headers.Cookie).toBe("bb_session=test_session_token_123");
    });

    it("omits items whose topic page fails instead of returning raw HTTP URLs as magnetUri", async () => {
      const mockHtml = `
        <table>
          <tr class="tCenter">
            <td>1</td><td>2</td><td>3</td>
            <td><a class="genmed" href="viewtopic.php?t=1002">Фрирен 720p</a></td>
            <td>5</td><td>800 MB ↓</td><td><b>50</b></td><td>2</td><td>9</td><td>10</td>
          </tr>
        </table>
      `;

      const context = createTestContext({
        settings: { mirror: "https://rutracker.org", cookie: "bb_session=test" },
        onFetch: (url) => {
          if (url.includes("tracker.php")) return { status: 200, body: mockHtml };
          return { status: 500, body: "Internal Error" };
        },
      });

      const results = await provider.searchTorrents!({ id: "1", title: "Frieren" }, context);
      expect(results).toEqual([]);
    });

    it("returns empty array immediately when cookie is not configured", async () => {
      const context = createTestContext({
        settings: { mirror: "https://rutracker.org" },
        onFetch: () => ({ status: 200, body: "should not be called" }),
      });

      const results = await provider.searchTorrents!({ id: "1", title: "Frieren" }, context);
      expect(results).toEqual([]);
      expect(context.requests).toHaveLength(0);
    });
  });

  describe("test and probeStatus", () => {
    it("reports test success when RuTracker responds 200", async () => {
      const context = createTestContext({
        settings: { mirror: "https://rutracker.net/" },
        routes: { "https://rutracker.net/forum/index.php": { status: 200, body: "OK" } },
      });

      const res = await provider.test!(context);
      expect(res.success).toBe(true);
      expect(res.message).toContain("https://rutracker.net");
    });

    it("reports test failure when HTTP error occurs", async () => {
      const context = createTestContext({
        onFetch: () => ({ status: 500, body: "Error" }),
      });

      const res = await provider.test!(context);
      expect(res.success).toBe(false);
      expect((res as { error?: string }).error).toContain("500");
    });

    it("returns OK probe status when cookie is configured and DEGRADED otherwise", async () => {
      const withCookie = createTestContext({
        settings: { mirror: "https://rutracker.org", cookie: "bb_session=abc" },
      });
      const okStatus = await provider.probeStatus!(withCookie);
      expect(okStatus.status).toBe("OK");
      expect(okStatus.isOperational).toBe(true);
      expect(okStatus.details?.mirror).toBe("https://rutracker.org");

      const withoutCookie = createTestContext();
      const degradedStatus = await provider.probeStatus!(withoutCookie);
      expect(degradedStatus.status).toBe("DEGRADED");
      expect(degradedStatus.isOperational).toBe(false);
    });
  });
});
