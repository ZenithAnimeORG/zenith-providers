import { describe, it, expect, vi, beforeEach } from "vitest";
import providerExport, {
  parseByteSize,
  parseQuality,
  cleanForSearch,
  extractInfoHashFromMagnet,
  parseRutorHtml,
  getEffectiveMirror,
} from "../src/index.js";
import { ProviderContext } from "@zenith-anime/sdk";

const provider = providerExport.definition;

describe("RuTor Torrent Provider (TypeScript)", () => {
  let mockFetch: any;
  let mockContext: ProviderContext;
  let settings: Record<string, string>;

  beforeEach(() => {
    settings = {
      mirror: "https://rutor.info",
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
    it("parses both Russian and Latin byte size units", () => {
      expect(parseByteSize("1.45 ГБ")).toBe(Math.round(1.45 * 1024 * 1024 * 1024));
      expect(parseByteSize("1.45 GB")).toBe(Math.round(1.45 * 1024 * 1024 * 1024));
      expect(parseByteSize("750.5 МБ")).toBe(Math.round(750.5 * 1024 * 1024));
      expect(parseByteSize("750 MB")).toBe(750 * 1024 * 1024);
      expect(parseByteSize("500 КБ")).toBe(500 * 1024);
      expect(parseByteSize("500 KB")).toBe(500 * 1024);
      expect(parseByteSize("")).toBe(0);
    });

    it("parses quality correctly from title", () => {
      expect(parseQuality("Клинок рассекающий демонов [01-26] (2019) BDRip 1080p | AniLibria")).toBe("1080p");
      expect(parseQuality("Клинок рассекающий демонов [01-26] (2019) HDTV 720p")).toBe("720p");
      expect(parseQuality("Клинок рассекающий демонов (2020) WEB-DL 2160p HDR")).toBe("2160p");
      expect(parseQuality("Клинок рассекающий демонов (2020) 4K")).toBe("2160p");
      expect(parseQuality("Клинок рассекающий демонов DVDRip")).toBe("480p");
    });

    it("cleans title for search queries", () => {
      expect(cleanForSearch("Клинок, рассекающий демонов: Поезд «Бесконечный»")).toBe(
        "Клинок рассекающий демонов Поезд Бесконечный"
      );
      expect(cleanForSearch("Horimiya: Piece (2023) [TV]")).toBe("Horimiya Piece 2023 TV");
    });

    it("extracts SHA-1 infoHash from magnet URIs", () => {
      const magnet = "magnet:?xt=urn:btih:3fa85f645f096f021e170c0c6fe3e7b1a457494a&dn=Anime";
      expect(extractInfoHashFromMagnet(magnet)).toBe("3fa85f645f096f021e170c0c6fe3e7b1a457494a");
      expect(extractInfoHashFromMagnet("magnet:?invalid")).toBeNull();
    });

    it("resolves effective mirror", async () => {
      settings.mirror = "https://rutor.is/";
      expect(await getEffectiveMirror(mockContext)).toBe("https://rutor.is");

      settings = {};
      expect(await getEffectiveMirror(mockContext)).toBe("https://rutor.info");
    });
  });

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

      const item1 = results[0];
      expect(item1.title).toContain("Провожающая в последний путь Фрирен");
      expect(item1.infoHash).toBe("aabbccddeeff00112233445566778899aabbccdd");
      expect(item1.magnetUri).toContain("magnet:?xt=urn:btih:aabbccddeeff00112233445566778899aabbccdd");
      expect(item1.size).toBe(Math.round(1.45 * 1024 * 1024 * 1024));
      expect(item1.seeders).toBe(120);
      expect(item1.leechers).toBe(10);
      expect(item1.quality).toBe("1080p");
      expect(item1.trackerName).toBe("RuTor");
      expect(item1.translationType).toBe("VO");

      const item2 = results[1];
      expect(item2.seeders).toBe(45);
      expect(item2.leechers).toBe(2);
      expect(item2.quality).toBe("720p");
      expect(item2.size).toBe(750 * 1024 * 1024);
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

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => mockHtml,
      });

      const results = await provider.searchTorrents!(
        {
          id: "52991",
          title: "Sousou no Frieren",
          alternateTitles: ["Провожающая в последний путь Фрирен"],
        },
        mockContext
      );

      expect(results).toHaveLength(1);
      expect(results[0].title).toBe("Фрирен 1080p");
      expect(results[0].seeders).toBe(50);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("/search/0/0/0/0/"),
        expect.anything()
      );
    });

    it("fails fast instead of retrying all query variants when mirror returns 5xx", async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 500 });

      const results = await provider.searchTorrents!(
        {
          id: "52991",
          title: "Sousou no Frieren",
          alternateTitles: ["Провожающая в последний путь Фрирен", "Frieren: Beyond Journey's End"],
        },
        mockContext
      );

      expect(results).toEqual([]);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });

  describe("test and probeStatus", () => {
    it("reports test success when RuTor responds 200", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
      });

      const res = await provider.test!(mockContext);
      expect(res.success).toBe(true);
      expect(res.message).toContain("RuTor доступен");
    });

    it("reports test failure when HTTP error occurs", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 502,
      });

      const res = await provider.test!(mockContext);
      expect(res.success).toBe(false);
      expect((res as { error?: string }).error).toContain("502");
    });

    it("returns probe status with mirror URL", async () => {
      const status = await provider.probeStatus!(mockContext);
      expect(status.status).toBe("OK");
      expect(status.isOperational).toBe(true);
      expect(status.details?.mirror).toBe("https://rutor.info");
    });
  });
});
