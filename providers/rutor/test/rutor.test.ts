import { describe, it, expect } from "vitest";
import { createTestContext } from "@zenith-anime/sdk/testing";
import providerExport, { parseRutorHtml } from "../src/index.js";

const provider = providerExport.definition;

describe("RuTor Torrent Provider", () => {
  describe("parseRutorHtml", () => {
    it("parses HTML table rows into torrent source items", () => {
      const html = `
      <table id="index">
        <tr class="backgr"><th>Header</th></tr>
        <tr class="gai">
          <td>12 Окт 23</td>
          <td>
            <a class="downgf" href="magnet:?xt=urn:btih:aabbccddeeff00112233445566778899aabbccdd&dn=Frieren"><img src="/magnet.gif" /></a>
            <a href="/torrent/999001/frieren-2023-web-dl-1080p">Провожающая в последний путь Фрирен / Sousou no Frieren (2023) WEB-DL 1080p | AniLibria</a>
          </td>
          <td align="right">1.45 ГБ</td>
          <td align="center"><span class="green">&nbsp;120</span><span class="red">&nbsp;10</span></td>
        </tr>
        <tr class="tum">
          <td>11 Окт 23</td>
          <td>
            <a class="downgf" href="magnet:?xt=urn:btih:11223344556677889900aabbccddeeff00112233&dn=Frieren720"><img src="/magnet.gif" /></a>
            <a href="/torrent/999002/frieren-2023-hdtv-720p">Провожающая в последний путь Фрирен (2023) 720p</a>
          </td>
          <td align="right">750 МБ</td>
          <td align="center"><span class="green">45</span><span class="red">2</span></td>
        </tr>
      </table>
      `;

      const results = parseRutorHtml(html);
      expect(results).toHaveLength(2);

      expect(results[0]).toMatchObject({
        infoHash: "aabbccddeeff00112233445566778899aabbccdd",
        size: Math.round(1.45 * 1024 * 1024 * 1024),
        seeders: 120,
        leechers: 10,
        quality: "1080p",
        trackerName: "RuTor",
        translationType: "VO",
      });
      expect(results[0].title).toContain("Провожающая в последний путь Фрирен");
      expect(results[0].magnetUri).toContain("magnet:?xt=urn:btih:aabbccddeeff00112233445566778899aabbccdd");

      expect(results[1]).toMatchObject({
        seeders: 45,
        leechers: 2,
        quality: "720p",
        size: 750 * 1024 * 1024,
      });
    });

    it("returns empty array for HTML without table rows", () => {
      expect(parseRutorHtml("")).toEqual([]);
      expect(parseRutorHtml("<html><body>No results</body></html>")).toEqual([]);
    });
  });

  describe("searchTorrents", () => {
    it("searches RuTor using Russian and alternate titles", async () => {
      const mockHtml = `
      <table id="index">
        <tr class="gai">
          <td>12 Окт</td>
          <td>
            <a href="magnet:?xt=urn:btih:9999888877776666555544443333222211110000"></a>
            <a href="/torrent/123">Фрирен 1080p</a>
          </td>
          <td>1.2 GB</td>
          <td><span class="green">50</span><span class="red">1</span></td>
        </tr>
      </table>
      `;

      const context = createTestContext({
        settings: { mirror: "https://rutor.info" },
        onFetch: () => ({ status: 200, body: mockHtml }),
      });

      const results = await provider.searchTorrents!(
        {
          id: "52991",
          title: "Sousou no Frieren",
          alternateTitles: ["Провожающая в последний путь Фрирен"],
        },
        context,
      );

      expect(results).toHaveLength(1);
      expect(results[0].title).toBe("Фрирен 1080p");
      expect(results[0].seeders).toBe(50);
      expect(context.requests[0]?.url).toContain("/search/0/0/0/0/");
    });

    it("fails fast instead of retrying all query variants when mirror returns 5xx", async () => {
      const context = createTestContext({
        settings: { mirror: "https://rutor.info" },
        onFetch: () => ({ status: 500, body: "Server Error" }),
      });

      const results = await provider.searchTorrents!(
        {
          id: "52991",
          title: "Sousou no Frieren",
          alternateTitles: ["Провожающая в последний путь Фрирен", "Frieren: Beyond Journey's End"],
        },
        context,
      );

      expect(results).toEqual([]);
      expect(context.requests).toHaveLength(1);
    });
  });

  describe("test and probeStatus", () => {
    it("reports test success when RuTor responds 200", async () => {
      const context = createTestContext({
        settings: { mirror: "https://rutor.is/" },
        routes: { "https://rutor.is/index.php": { status: 200, body: "OK" } },
      });

      const res = await provider.test!(context);
      expect(res.success).toBe(true);
      expect(res.message).toContain("https://rutor.is");
    });

    it("reports test failure when HTTP error occurs", async () => {
      const context = createTestContext({
        onFetch: () => ({ status: 502, body: "Bad Gateway" }),
      });

      const res = await provider.test!(context);
      expect(res.success).toBe(false);
      expect((res as { error?: string }).error).toContain("502");
    });

    it("returns probe status with default or configured mirror URL", async () => {
      const defaultCtx = createTestContext();
      const status = await provider.probeStatus!(defaultCtx);
      expect(status.status).toBe("OK");
      expect(status.isOperational).toBe(true);
      expect(status.details?.mirror).toBe("https://rutor.info");
    });
  });
});
