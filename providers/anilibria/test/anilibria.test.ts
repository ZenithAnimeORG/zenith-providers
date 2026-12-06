import { describe, it, expect, vi, beforeEach } from "vitest";
import providerExport, {
  cleanForSearch,
  normalizeUrl,
  buildAniLibriaMagnet,
  parseReleasesPayload,
  mapEpisodesToVideoSource,
  mapTorrentsToSources,
  getBaseApiUrl,
  getBaseDomain,
} from "../src/index.js";
import { ProviderContext } from "@zenith/sdk";

const provider = providerExport.definition;

describe("AniLibria Provider (TypeScript)", () => {
  let mockFetch: any;
  let mockContext: ProviderContext;
  let settings: Record<string, string>;

  beforeEach(() => {
    settings = {
      base_url: "https://anilibria.top/api/v1/",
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
    it("cleans title for search", () => {
      expect(cleanForSearch("Одинокий рокер! [ТВ-1]")).toBe("Одинокий рокер ТВ 1");
    });

    it("normalizes relative, protocol-relative, and absolute URLs", () => {
      expect(normalizeUrl("/uploads/posters/1.jpg", "https://anilibria.top")).toBe(
        "https://anilibria.top/uploads/posters/1.jpg"
      );
      expect(normalizeUrl("//cache.libria.fun/video.m3u8", "https://anilibria.top")).toBe(
        "https://cache.libria.fun/video.m3u8"
      );
      expect(normalizeUrl("https://cache.libria.fun/video.m3u8", "https://anilibria.top")).toBe(
        "https://cache.libria.fun/video.m3u8"
      );
      expect(normalizeUrl(null, "https://anilibria.top")).toBeNull();
      expect(normalizeUrl("", "https://anilibria.top")).toBeNull();
    });

    it("constructs AniLibria magnet links", () => {
      const magnet = buildAniLibriaMagnet("aabbccddeeff00112233445566778899aabbccdd", "Bocchi the Rock");
      expect(magnet).toContain("magnet:?xt=urn:btih:aabbccddeeff00112233445566778899aabbccdd");
      expect(magnet).toContain("&dn=Bocchi%20the%20Rock");
      expect(magnet).toContain("anilibria.top%3A6969");
    });

    it("resolves base API URL and domain", async () => {
      expect(await getBaseApiUrl(mockContext)).toBe("https://anilibria.top/api/v1/");
      expect(getBaseDomain("https://anilibria.top/api/v1/")).toBe("https://anilibria.top");
      expect(getBaseDomain("https://api.anilibria.tv/v3/")).toBe("https://api.anilibria.tv");
    });

    it("parses diverse release payloads", () => {
      expect(parseReleasesPayload([{ id: 1 }])).toHaveLength(1);
      expect(parseReleasesPayload({ data: [{ id: 1 }] })).toHaveLength(1);
      expect(parseReleasesPayload({ list: [{ id: 1 }] })).toHaveLength(1);
      expect(parseReleasesPayload({ data: { id: 1 } })).toHaveLength(1);
      expect(parseReleasesPayload(null)).toEqual([]);
    });
  });

  describe("mapEpisodesToVideoSource", () => {
    it("maps v1 format episodes to ProviderVideoSource", () => {
      const release = {
        id: 101,
        name: { main: "Одинокий рокер!", english: "Bocchi the Rock!" },
        episodes: [
          {
            id: "ep2",
            ordinal: 2,
            hls_1080: "https://cache.libria.fun/2/1080.m3u8",
            hls_720: "https://cache.libria.fun/2/720.m3u8",
          },
          {
            id: "ep1",
            ordinal: 1,
            hls_1080: "https://cache.libria.fun/1/1080.m3u8",
            hls_480: "https://cache.libria.fun/1/480.m3u8",
          },
        ],
      };

      const source = mapEpisodesToVideoSource(release, "https://anilibria.top");
      expect(source).not.toBeNull();
      expect(source?.translationName).toBe("AniLibria");
      expect(source?.translationType).toBe("DUB");
      expect(source?.episodes).toHaveLength(2);
      expect(source?.episodes[0].number).toBe(1);
      expect(source?.episodes[0].url).toBe("https://cache.libria.fun/1/1080.m3u8");
      expect(source?.episodes[0].quality?.["1080p"]).toBe("https://cache.libria.fun/1/1080.m3u8");
      expect(source?.episodes[0].quality?.["480p"]).toBe("https://cache.libria.fun/1/480.m3u8");
      expect(source?.episodes[1].number).toBe(2);
    });

    it("maps v3 format player.list to ProviderVideoSource", () => {
      const release = {
        id: 102,
        player: {
          list: {
            "1": {
              episode: 1,
              hls: { fhd: "/v/1/1080.m3u8", hd: "/v/1/720.m3u8" },
            },
          },
        },
      };

      const source = mapEpisodesToVideoSource(release, "https://anilibria.top");
      expect(source).not.toBeNull();
      expect(source?.episodes).toHaveLength(1);
      expect(source?.episodes[0].number).toBe(1);
      expect(source?.episodes[0].url).toBe("https://anilibria.top/v/1/1080.m3u8");
    });

    it("faithfully preserves episode 0 across v1 and v3 release formats", () => {
      const v1Release = {
        id: 103,
        episodes: [
          {
            id: "ep0",
            ordinal: 0,
            hls_1080: "https://cache.libria.fun/0/1080.m3u8",
          },
        ],
      };
      const v1Source = mapEpisodesToVideoSource(v1Release, "https://anilibria.top");
      expect(v1Source?.episodes[0].number).toBe(0);

      const v3Release = {
        id: 104,
        player: {
          list: {
            "0": {
              episode: 0,
              hls: { fhd: "https://cache.libria.fun/0/1080.m3u8" },
            },
          },
        },
      };
      const v3Source = mapEpisodesToVideoSource(v3Release, "https://anilibria.top");
      expect(v3Source?.episodes[0].number).toBe(0);
    });
  });

  describe("mapTorrentsToSources", () => {
    it("maps release torrents to ProviderTorrentSource", () => {
      const release = {
        id: 101,
        name: { main: "Одинокий рокер!" },
        torrents: [
          {
            id: 55,
            hash: "4b98c36671c6bc1b8a5b28d7a31b4021be07ef02",
            series: { description: "1-12 серии" },
            quality: { description: "1080p BDRip" },
            size: 1500000000,
            seeders: 120,
            leechers: 8,
          },
        ],
      };

      const torrents = mapTorrentsToSources(release, "https://anilibria.top");
      expect(torrents).toHaveLength(1);
      expect(torrents[0].title).toBe("Одинокий рокер! [1-12 серии] (1080p BDRip)");
      expect(torrents[0].infoHash).toBe("4b98c36671c6bc1b8a5b28d7a31b4021be07ef02");
      expect(torrents[0].magnetUri).toContain("magnet:?xt=urn:btih:4b98c36671c6bc1b8a5b28d7a31b4021be07ef02");
      expect(torrents[0].seeders).toBe(120);
      expect(torrents[0].quality).toBe("1080p");
      expect(torrents[0].trackerName).toBe("AniLibria");
    });
  });

  describe("getSources and resolveEpisode", () => {
    it("fetches releases, resolves full release if episodes empty, and returns video source", async () => {
      // 1. Initial search response without episodes
      const searchResponse = {
        data: [
          {
            id: 999,
            name: { main: "Одинокий рокер!", english: "Bocchi the Rock!" },
            episodes: [],
          },
        ],
      };

      // 2. Full release response with episodes
      const fullResponse = {
        data: {
          id: 999,
          name: { main: "Одинокий рокер!", english: "Bocchi the Rock!" },
          episodes: [
            {
              id: "1",
              ordinal: 1,
              hls_1080: "https://cache.libria.fun/ep1.m3u8",
            },
          ],
        },
      };

      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("/app/search/releases")) {
          return {
            ok: true,
            status: 200,
            json: async () => searchResponse,
          };
        } else if (url.includes("/anime/releases/999")) {
          return {
            ok: true,
            status: 200,
            json: async () => fullResponse,
          };
        }
        throw new Error(`Unexpected URL: ${url}`);
      });

      const sources = await provider.getSources!(
        { id: "47917", title: "Bocchi the Rock!", alternateTitles: ["Одинокий рокер!"] },
        mockContext
      );

      expect(sources).toHaveLength(1);
      expect(sources[0].translationName).toBe("AniLibria");
      expect(sources[0].episodes).toHaveLength(1);
      expect(sources[0].episodes[0].number).toBe(1);
      expect(sources[0].episodes[0].url).toBe("https://cache.libria.fun/ep1.m3u8");
    });

    it("resolves episode stream with qualities and Referer headers", async () => {
      const episode = {
        number: 1,
        url: "https://cache.libria.fun/1080.m3u8",
        quality: {
          "1080p": "https://cache.libria.fun/1080.m3u8",
          "720p": "https://cache.libria.fun/720.m3u8",
        },
      };

      const streams = await provider.resolveEpisode!(episode, mockContext);
      expect(streams).toHaveLength(2);
      expect(streams[0].quality).toBe("1080p");
      expect(streams[0].url).toBe("https://cache.libria.fun/1080.m3u8");
      expect(streams[0].isHls).toBe(true);
      expect(streams[0].headers?.Referer).toBe("https://anilibria.top/");

      expect(streams[1].quality).toBe("720p");
    });
  });

  describe("searchTorrents", () => {
    it("searches and returns torrent sources from AniLibria releases", async () => {
      const releaseWithTorrents = {
        data: [
          {
            id: 888,
            name: { main: "Фрирен" },
            torrents: [
              {
                id: 1,
                hash: "11223344556677889900aabbccddeeff00112233",
                series: { description: "1-28 серии" },
                quality: { description: "1080p" },
                size: 2500000000,
                seeders: 50,
                leechers: 3,
              },
            ],
          },
        ],
      };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => releaseWithTorrents,
      });

      const torrents = await provider.searchTorrents!(
        { id: "52991", title: "Sousou no Frieren", alternateTitles: ["Фрирен"] },
        mockContext
      );

      expect(torrents).toHaveLength(1);
      expect(torrents[0].infoHash).toBe("11223344556677889900aabbccddeeff00112233");
      expect(torrents[0].seeders).toBe(50);
      expect(torrents[0].trackerName).toBe("AniLibria");
    });
  });

  describe("getPoster", () => {
    it("extracts and normalizes poster URL", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            {
              id: 1,
              poster: {
                optimized: {
                  preview: "https://cache.libria.fun/posters/bocchi.webp",
                },
              },
            },
          ],
        }),
      });

      const poster = await provider.getPoster!(
        { id: "1", title: "Bocchi the Rock!" },
        mockContext
      );

      expect(poster).toBe("https://cache.libria.fun/posters/bocchi.webp");
    });
  });

  describe("test and probeStatus", () => {
    it("reports test success when API responds with releases", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: [{ id: 1 }] }),
      });

      const res = await provider.test!(mockContext);
      expect(res.success).toBe(true);
      expect(res.message).toContain("AniLibria API активен");
    });

    it("reports test failure when HTTP error occurs", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 503,
      });

      const res = await provider.test!(mockContext);
      expect(res.success).toBe(false);
      expect((res as { error?: string }).error).toContain("503");
    });

    it("returns probe status with base URL", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: [] }),
      });
      const status = await provider.probeStatus!(mockContext);
      expect(status.status).toBe("OK");
      expect(status.isOperational).toBe(true);
      expect(status.details?.baseUrl).toBe("https://anilibria.top/api/v1/");
    });
  });

  describe("Catalog Operations", () => {
    it("searches catalog releases", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            {
              id: 9500,
              code: "bocchi-the-rock",
              name: { russian: "Одинокий рокер!", english: "Bocchi the Rock!" },
              season: { year: 2022 },
              episodes_total: 12,
              poster: { preview: "https://cache.libria.fun/posters/bocchi.webp" },
            },
          ],
        }),
      });

      const res = await provider.getSearch!("Bocchi", 1, 20, mockContext);
      expect(res.items).toHaveLength(1);
      expect(res.items[0].title).toBe("Одинокий рокер!");
      expect(res.items[0].originalTitle).toBe("Bocchi the Rock!");
      expect(res.items[0].year).toBe(2022);
      expect(res.items[0].totalEpisodes).toBe(12);
    });

    it("fetches release details", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          id: 9500,
          code: "bocchi-the-rock",
          name: { russian: "Одинокий рокер!", english: "Bocchi the Rock!" },
          description: "История о застенчивой гитаристке",
          genres: ["Комедия", "Музыка"],
          season: { year: 2022 },
          episodes_total: 12,
        }),
      });

      const details = await provider.getDetails!({ id: "9500", title: "Одинокий рокер!" }, mockContext);
      expect(details.title).toBe("Одинокий рокер!");
      expect(details.description).toBe("История о застенчивой гитаристке");
      expect(details.genres).toEqual(["Комедия", "Музыка"]);
      expect(details.studios).toEqual(["AniLibria"]);
    });

    it("supports scraping mode for search when providerMode is SCRAPING", async () => {
      settings["providerMode"] = "SCRAPING";
      const sampleHtml = `
        <div class="good-item">
          <a href="/release/bocchi-the-rock.html">
            <img src="/upload/bocchi.jpg" />
            <div class="good-title">Одинокий рокер! (Scraped)</div>
          </a>
        </div>
      `;
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => sampleHtml,
      });

      const res = await provider.getSearch!("Bocchi", 1, 20, mockContext);
      expect(res.items).toHaveLength(1);
      expect(res.items[0].title).toBe("Одинокий рокер! (Scraped)");
      expect(res.items[0].mediaRef.id).toBe("bocchi-the-rock");
      expect(res.items[0].posterUrl).toBe("https://anilibria.top/upload/bocchi.jpg");
    });
  });
});
