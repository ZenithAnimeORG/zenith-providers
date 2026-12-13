import { describe, it, expect, vi, beforeEach } from "vitest";
import providerExport, {
  DEFAULT_PUBLIC_TOKEN,
  DEFAULT_PRIVATE_TOKEN,
  cleanForSearch,
  cleanTranslationName,
  classifyTranslationType,
  parseSearchResults,
  parseVideosPayload,
  extractShikimoriId,
} from "../src/index.js";
import { ProviderContext } from "@zenith-anime/sdk";

const provider = providerExport.definition;

describe("YummyAnime Provider (TypeScript)", () => {
  let mockFetch: any;
  let mockContext: ProviderContext;
  let settings: Record<string, string>;

  beforeEach(() => {
    settings = {
      domain: "https://api.yani.tv/",
      public_token: "",
      private_token: "",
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

  describe("Utility & Parser Functions", () => {
    it("cleans title for search", () => {
      expect(cleanForSearch('Хоримия: Кусочек (2023) [TV] - "Special"')).toBe(
        "Хоримия Кусочек 2023 TV Special"
      );
    });

    it("cleans player prefix and translation names", () => {
      expect(cleanTranslationName("Плеер Kodik (AniLibria Озвучка)")).toBe("AniLibria");
      expect(cleanTranslationName("Sibnet (Дубляж)")).toBe("Оригинал");
      expect(cleanTranslationName("Alloha (Studio Band)")).toBe("Studio Band");
    });

    it("classifies translation types", () => {
      expect(classifyTranslationType("Kodik (Субтитры)")).toBe("SUB");
      expect(classifyTranslationType("Sibnet (Дубляж)")).toBe("DUB");
      expect(classifyTranslationType("Kodik (AniLibria)")).toBe("VO");
    });

    it("parses diverse search results shapes", () => {
      expect(parseSearchResults([{ anime_id: 1 }])).toHaveLength(1);
      expect(parseSearchResults({ response: [{ anime_id: 2 }] })).toHaveLength(1);
      expect(parseSearchResults({ results: [{ anime_id: 3 }] })).toHaveLength(1);
      expect(parseSearchResults({ data: [{ anime_id: 4 }] })).toHaveLength(1);
      expect(parseSearchResults(null)).toEqual([]);
    });

    it("parses diverse video payload shapes", () => {
      expect(parseVideosPayload([{ url: "https://video.com" }])).toHaveLength(1);
      expect(parseVideosPayload({ response: [{ url: "https://video.com" }] })).toHaveLength(1);
      expect(parseVideosPayload(null)).toEqual([]);
    });

    it("extracts Shikimori ID safely and rejects foreign catalog IDs", () => {
      expect(
        extractShikimoriId({
          id: "shikimori:54856",
        })
      ).toBe(54856);

      expect(
        extractShikimoriId({
          id: "anything",
          externalIds: { shikimori: "54856" },
        })
      ).toBe(54856);

      expect(
        extractShikimoriId({
          id: "anilist:16498",
          externalIds: { anilist: "16498" },
        })
      ).toBeNull();

      expect(
        extractShikimoriId({
          id: "nyaa:9999",
        })
      ).toBeNull();
    });
  });

  describe("Provider lifecycle and actions", () => {
    it("handles test probe with default tokens and returns success", async () => {
      mockFetch.mockImplementationOnce(async (url: string, init: any) => {
        expect(url).toBe("https://api.yani.tv/search?q=Horimiya");
        if (DEFAULT_PUBLIC_TOKEN) {
          expect(init.headers["X-Application-Token"]).toBe(DEFAULT_PUBLIC_TOKEN);
        }
        if (DEFAULT_PRIVATE_TOKEN) {
          expect(init.headers["Authorization"]).toBe(`Bearer ${DEFAULT_PRIVATE_TOKEN}`);
        }

        return {
          ok: true,
          status: 200,
          json: async () => ({ response: [{ anime_id: 101, title: "Horimiya" }] }),
        };
      });

      const res = await provider.test!(mockContext);
      expect(res.success).toBe(true);
      expect(res.message).toContain("YummyAnime API активен");
      expect(res.message).toContain("1");
    });

    it("uses custom tokens from settings when configured", async () => {
      settings.public_token = "custom_pub_token";
      settings.private_token = "custom_priv_token";

      mockFetch.mockImplementationOnce(async (url: string, init: any) => {
        expect(init.headers["X-Application-Token"]).toBe("custom_pub_token");
        expect(init.headers["Authorization"]).toBe("Bearer custom_priv_token");

        return {
          ok: true,
          status: 200,
          json: async () => ({ response: [] }),
        };
      });

      await provider.test!(mockContext);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("handles test failure gracefully", async () => {
      mockFetch.mockRejectedValueOnce(new Error("YummyAnime host unreachable"));

      const res = await provider.test!(mockContext);
      expect(res.success).toBe(false);
      expect((res as { error?: string }).error).toContain("YummyAnime host unreachable");
    });

    it("probes status and reports active domain", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ response: [] }),
      });
      const res = await provider.probeStatus!(mockContext);
      expect(res.status).toBe("OK");
      expect(res.isOperational).toBe(true);
      expect(res.details?.domain).toBe("https://api.yani.tv/");
    });

    it("executes ping action", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ response: [] }),
      });
      const res = await provider.executeAction!("ping", mockContext);
      expect(res).toContain("YummyAnime domain reachable: https://api.yani.tv/");
    });
  });

  describe("Media Source Operations", () => {
    it("gets video sources and groups episodes by player and translation", async () => {
      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("/search")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              response: [
                {
                  anime_id: 2321,
                  title: "Хоримия",
                  remote_ids: { shikimori_id: 54856 },
                },
              ],
            }),
          };
        }
        if (url.includes("/anime/2321/videos")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              response: [
                {
                  number: 1,
                  player: "Kodik",
                  author: "AniLibria",
                  iframe_url: "//kodik.info/seria/1/ep1",
                },
                {
                  number: 2,
                  player: "Kodik",
                  author: "AniLibria",
                  iframe_url: "//kodik.info/seria/1/ep2",
                },
                {
                  number: 1,
                  player: "Sibnet",
                  author: "Дубляж",
                  url: "https://video.sibnet.ru/shell.php?videoid=999",
                },
              ],
            }),
          };
        }
        return { ok: false, status: 404 };
      });

      const sources = await provider.getSources!(
        { id: "shikimori:54856", title: "Хоримия", externalIds: { shikimori: "54856" } },
        mockContext
      );

      expect(sources).toHaveLength(2);

      const kodik = sources.find((s) => s.name === "Kodik (Yummy)");
      expect(kodik).toBeDefined();
      expect(kodik?.translationName).toBe("AniLibria");
      expect(kodik?.translationType).toBe("VO");
      expect(kodik?.episodes).toHaveLength(2);
      expect(kodik?.episodes[0].url).toBe("https://kodik.info/seria/1/ep1");

      const sibnet = sources.find((s) => s.name === "Sibnet");
      expect(sibnet).toBeDefined();
      expect(sibnet?.translationType).toBe("DUB");
      expect(sibnet?.episodes).toHaveLength(1);
      expect(sibnet?.episodes[0].url).toBe("https://video.sibnet.ru/shell.php?videoid=999");
    });

    it("strips Russian 'Плеер ' prefix and names CVH, Aksor, Alloha, and Kodik distinctly", async () => {
      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("/search")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              response: [{ anime_id: 10661, title: "Фрирен", remote_ids: { shikimori_id: 52991 } }],
            }),
          };
        }
        if (url.includes("/anime/10661/videos")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              response: [
                {
                  number: 1,
                  data: { player: "Плеер CVH", dubbing: "AniLibria" },
                  iframe_url: "//ru.yummyani.me/iframeCVH.html?anime_id=52991&episode=1",
                },
                {
                  number: 1,
                  data: { player: "Плеер Aksor", dubbing: "AniLibria" },
                  iframe_url: "https://player.aksor.tv/video/abc123",
                },
                {
                  number: 1,
                  data: { player: "Плеер Alloha", dubbing: "2x2" },
                  iframe_url: "//alloha.yani.tv/?token_movie=xyz&episode=1",
                },
                {
                  number: 1,
                  data: { player: "Плеер Kodik", dubbing: "2x2" },
                  iframe_url: "//kodikplayer.com/season/1/abc/720p",
                },
              ],
            }),
          };
        }
        return { ok: false, status: 404 };
      });

      const sources = await provider.getSources!(
        { id: "52991", title: "Sousou no Frieren" },
        mockContext
      );

      expect(sources.map((s) => s.name)).toEqual([
        "CVH (Yummy)",
        "Aksor (Yummy)",
        "Kodik (Yummy)",
      ]);
      expect(sources.some((s) => s.name === "Плеер" || s.name.includes("Alloha"))).toBe(false);
    });

    it("resolves Sibnet direct stream URL from player HTML", async () => {
      const sibnetPlayerHtml = `
        <html>
        <script>
          var player = new Playerjs({
            src: "/v/999.mp4"
          });
        </script>
        </html>
      `;

      mockFetch.mockImplementationOnce(async (url: string, init: any) => {
        expect(url).toBe("https://video.sibnet.ru/shell.php?videoid=999");
        expect(init.headers["Referer"]).toBe("https://video.sibnet.ru/");
        return {
          ok: true,
          status: 200,
          text: async () => sibnetPlayerHtml,
        };
      });

      const episode = {
        number: 1,
        url: "https://video.sibnet.ru/shell.php?videoid=999",
      };

      const streams = await provider.resolveEpisode!(episode, mockContext);
      expect(streams).toHaveLength(1);
      expect(streams[0].url).toBe("https://video.sibnet.ru/v/999.mp4");
      expect(streams[0].headers?.Referer).toBe("https://video.sibnet.ru/");
      expect(streams[0].isHls).toBe(false);
    });

    it("resolves Sibnet direct stream with single quotes and absolute URL", async () => {
      const sibnetPlayerHtml = `
        <script>
          var player = new Playerjs({
            src: 'https://video.sibnet.ru/v/abc12345.mp4'
          });
        </script>
      `;

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => sibnetPlayerHtml,
      });

      const episode = {
        number: 1,
        url: "https://video.sibnet.ru/shell.php?videoid=123",
      };

      const streams = await provider.resolveEpisode!(episode, mockContext);
      expect(streams).toHaveLength(1);
      expect(streams[0].url).toBe("https://video.sibnet.ru/v/abc12345.mp4");
    });

    it("preserves episode 0 in getSources", async () => {
      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("/search")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              response: [{ anime_id: 100, remote_ids: { shikimori_id: 10 } }],
            }),
          };
        }
        if (url.includes("/anime/100/videos")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              response: [
                {
                  number: 0,
                  player: "Kodik",
                  author: "AniLibria",
                  iframe_url: "//kodik.info/seria/1/ep0",
                },
              ],
            }),
          };
        }
        return { ok: false, status: 404 };
      });

      const sources = await provider.getSources!(
        { id: "shikimori:10", title: "Test Anime", externalIds: { shikimori: "10" } },
        mockContext
      );

      expect(sources).toHaveLength(1);
      expect(sources[0].episodes).toHaveLength(1);
      expect(sources[0].episodes[0].number).toBe(0);
    });

    it("resolves generic stream URL directly", async () => {
      const episode = {
        number: 1,
        url: "https://stream.alloha.tv/hls/master.m3u8",
      };

      const streams = await provider.resolveEpisode!(episode, mockContext);
      expect(streams).toHaveLength(1);
      expect(streams[0].url).toBe("https://stream.alloha.tv/hls/master.m3u8");
      expect(streams[0].isHls).toBe(true);
    });

    it("uses video.data.dubbing even when video.author is an avatar-only object and matches raw numeric Shikimori ID", async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            response: [
              { anime_id: 11312, title: "Фрирен: Магия", remote_ids: { shikimori_id: 56885 } },
              { anime_id: 10661, title: "Провожающая в последний путь Фрирен", remote_ids: { shikimori_id: 52991 } },
            ],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            response: [
              {
                number: "1",
                iframe_url: "//ru.yummyani.me/iframeCVH.html?dubbing_code=AniLibria&anime_id=52991&episode=1",
                data: { player: "Плеер CVH", dubbing: "Озвучка AniLibria" },
                author: { avatars: { small: "//static.yani.tv/img/no-photo.jpg" }, roles: [] },
              },
            ],
          }),
        });

      const sources = await provider.getSources!(
        { id: "52991", title: "Sousou no Frieren" },
        mockContext
      );

      expect(mockFetch.mock.calls[1][0]).toContain("anime/10661/videos");
      expect(sources).toHaveLength(1);
      expect(sources[0].translationName).toBe("AniLibria");
    });

    it("normalizes kodikplayer.com embeds for sequential host StreamExtractor delegation", async () => {
      const streams = await provider.resolveEpisode!(
        { number: 1, url: "//kodikplayer.com/season/94795/abc/720p?episode=1" },
        mockContext
      );

      expect(streams).toHaveLength(1);
      expect(streams[0].url).toBe("https://kodikplayer.com/season/94795/abc/720p?episode=1");
      expect(streams[0].isHls).toBe(false);
      expect(streams[0].headers?.Referer).toBe("https://yani.tv/");
    });

    it("extracts direct MP4 qualities from CdnVideoHub (CVH) iframe URL", async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            isSerial: true,
            items: [
              { vkId: "11684544666326", voiceStudio: "AniLibria", episode: 1 },
              { vkId: "9999999999", voiceStudio: "Other", episode: 2 },
            ],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            sources: {
              mpegFullHdUrl: "https://vd.okcdn.ru/video1080.mp4",
              mpegHighUrl: "https://vd.okcdn.ru/video720.mp4",
            },
          }),
        });

      const streams = await provider.resolveEpisode!(
        { number: 1, url: "//ru.yummyani.me/iframeCVH.html?dubbing_code=AniLibria&anime_id=52991&episode=1" },
        mockContext
      );

      expect(streams).toHaveLength(2);
      expect(streams[0].quality).toBe("1080p");
      expect(streams[0].url).toBe("https://vd.okcdn.ru/video1080.mp4");
      expect(streams[1].quality).toBe("720p");
    });

    it("extracts qualities from Aksor API and encodes literal spaces in stream URLs", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          qualities: {
            q1080: "https://old.tut-video.net/static13/video/a10661/JAM CLUB/01/1080.mpd",
            q720: null,
          },
        }),
      });

      const streams = await provider.resolveEpisode!(
        { number: 1, url: "https://player.aksor.tv/video/36c45284528fe5b4f30a39d9f008d1b8" },
        mockContext
      );

      expect(streams).toHaveLength(1);
      expect(streams[0].quality).toBe("1080p");
      expect(streams[0].url).toBe("https://old.tut-video.net/static13/video/a10661/JAM%20CLUB/01/1080.mpd");
      expect(streams[0].headers?.Origin).toBe("https://player.aksor.tv");
    });

    it("uses valid YummyAnime sort=top for getPopular and feed for getLatest", async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ response: [{ anime_id: 1, title: "Popular One" }] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ response: { new: [{ anime_id: 2, title: "Latest One" }] } }),
        });

      const popular = await provider.getPopular!(1, 10, mockContext);
      const latest = await provider.getLatest!(1, 10, mockContext);

      expect(mockFetch.mock.calls[0][0]).toContain("anime?sort=top&page=1&limit=10");
      expect(mockFetch.mock.calls[1][0]).toContain("feed");
      expect(popular[0].title).toBe("Popular One");
      expect(latest[0].title).toBe("Latest One");
    });
  });

  describe("Poster Source Operations", () => {
    it("extracts big poster matching Shikimori ID", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          response: [
            {
              anime_id: 2321,
              title: "Хоримия",
              remote_ids: { shikimori_id: 54856 },
              poster: {
                big: "https://static.yani.tv/posters/2321_big.jpg",
                medium: "https://static.yani.tv/posters/2321_med.jpg",
              },
            },
          ],
        }),
      });

      const poster = await provider.getPoster!(
        { id: "shikimori:54856", title: "Хоримия", externalIds: { shikimori: "54856" } },
        mockContext
      );

      expect(poster).toBe("https://static.yani.tv/posters/2321_big.jpg");
    });
  });

  describe("Catalog Capability Operations", () => {
    it("performs search and maps media items properly", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          response: [
            {
              anime_id: 2321,
              title: "Хоримия: Кусочек",
              title_orig: "Horimiya: Piece",
              year: 2023,
              rating: 8.5,
              episodes_count: 13,
              poster: {
                big: "https://static.yani.tv/posters/2321_big.jpg",
              },
              remote_ids: { shikimori_id: 54856 },
            },
          ],
        }),
      });

      const result = await provider.getSearch!("Horimiya", 1, 20, mockContext);
      expect(result.items).toHaveLength(1);
      const item = result.items[0];
      expect(item.title).toBe("Хоримия: Кусочек");
      expect(item.originalTitle).toBe("Horimiya: Piece");
      expect(item.year).toBe(2023);
      expect(item.score).toBe(8.5);
      expect(item.totalEpisodes).toBe(13);
      expect(item.posterUrl).toBe("https://static.yani.tv/posters/2321_big.jpg");
      expect(item.mediaRef.id).toBe("2321");
      expect(item.mediaRef.externalIds?.shikimori).toBe("54856");
    });

    it("fetches full catalog details by id", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          anime_id: 2321,
          title: "Хоримия: Кусочек",
          title_orig: "Horimiya: Piece",
          description: "История о школьной любви",
          year: 2023,
          rating: 8.5,
          episodes_count: 13,
          genres: ["Романтика", "Комедия"],
          studios: ["CloverWorks"],
          status: "FINISHED",
          poster: { big: "https://static.yani.tv/posters/2321_big.jpg" },
        }),
      });

      const details = await provider.getDetails!({ id: "2321", title: "Хоримия" }, mockContext);
      expect(details.title).toBe("Хоримия: Кусочек");
      expect(details.description).toBe("История о школьной любви");
      expect(details.genres).toEqual(["Романтика", "Комедия"]);
      expect(details.studios).toEqual(["CloverWorks"]);
      expect(details.status).toBe("FINISHED");
    });

    it("fetches popular and home sections", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          response: [
            { anime_id: 1, title: "Наруто", poster: { big: "https://static.yani.tv/1.jpg" } },
          ],
        }),
      });

      const sections = await provider.getHomeSections!(mockContext);
      expect(sections.length).toBeGreaterThan(0);
      expect(sections[0].items[0].title).toBe("Наруто");
    });

    it("supports scraping mode for search when providerMode is SCRAPING", async () => {
      settings["providerMode"] = "SCRAPING";
      const sampleHtml = `
        <div class="anime-column">
          <a href="/catalog/item/horimiya-piece" title="Хоримия: Кусочек (Scraped)">
            <img src="/posters/piece.jpg" />
            <div class="anime-title">Хоримия: Кусочек (Scraped)</div>
          </a>
        </div>
      `;
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => sampleHtml,
      });

      const res = await provider.getSearch!("Horimiya", 1, 20, mockContext);
      expect(res.items).toHaveLength(1);
      expect(res.items[0].title).toBe("Хоримия: Кусочек (Scraped)");
      expect(res.items[0].mediaRef.id).toBe("horimiya-piece");
      expect(res.items[0].posterUrl).toBe("https://yummyanime.tv/posters/piece.jpg");
    });
  });
});
