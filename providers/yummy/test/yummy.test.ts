import { describe, it, expect } from "vitest";
import { createTestContext } from "@zenith-anime/sdk/testing";
import providerExport, {
  DEFAULT_PUBLIC_TOKEN,
  DEFAULT_PRIVATE_TOKEN,
  cleanTranslationName,
  parseSearchResults,
  parseVideosPayload,
} from "../src/index.js";

const provider = providerExport.definition;

const BASE_SETTINGS = {
  domain: "https://api.yani.tv/",
  public_token: "",
  private_token: "",
};

describe("YummyAnime Provider", () => {
  describe("Utility & Parser Functions", () => {
    it("cleans player prefix and translation names", () => {
      expect(cleanTranslationName("Плеер Kodik (AniLibria Озвучка)")).toBe("AniLibria");
      expect(cleanTranslationName("Sibnet (Дубляж)")).toBe("Оригинал");
      expect(cleanTranslationName("Alloha (Studio Band)")).toBe("Studio Band");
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
  });

  describe("Provider lifecycle and actions", () => {
    it("handles test probe with default tokens and returns success", async () => {
      const context = createTestContext({
        settings: BASE_SETTINGS,
        routes: {
          "https://api.yani.tv/search?q=Horimiya": {
            body: { response: [{ anime_id: 101, title: "Horimiya" }] },
          },
        },
      });

      const res = await provider.test!(context);
      expect(res.success).toBe(true);
      expect(res.message).toContain("YummyAnime API активен");
      expect(res.message).toContain("1");

      if (DEFAULT_PUBLIC_TOKEN) {
        expect(context.requests[0]?.headers["X-Application-Token"]).toBe(DEFAULT_PUBLIC_TOKEN);
      }
      if (DEFAULT_PRIVATE_TOKEN) {
        expect(context.requests[0]?.headers.Authorization).toBe(`Bearer ${DEFAULT_PRIVATE_TOKEN}`);
      }
    });

    it("uses custom tokens from settings when configured", async () => {
      const context = createTestContext({
        settings: {
          ...BASE_SETTINGS,
          public_token: "custom_pub_token",
          private_token: "custom_priv_token",
        },
        routes: {
          "https://api.yani.tv/search?q=Horimiya": { body: { response: [] } },
        },
      });

      await provider.test!(context);
      expect(context.requests).toHaveLength(1);
      expect(context.requests[0]?.headers["X-Application-Token"]).toBe("custom_pub_token");
      expect(context.requests[0]?.headers.Authorization).toBe("Bearer custom_priv_token");
    });

    it("handles test failure gracefully", async () => {
      const context = createTestContext({
        settings: BASE_SETTINGS,
        onFetch: () => {
          throw new Error("YummyAnime host unreachable");
        },
      });

      const res = await provider.test!(context);
      expect(res.success).toBe(false);
      expect((res as { error?: string }).error).toContain("YummyAnime host unreachable");
    });

    it("probes status and reports active domain", async () => {
      const context = createTestContext({
        settings: BASE_SETTINGS,
        routes: {
          "https://api.yani.tv/search?q=Horimiya&limit=1": { body: { response: [] } },
        },
      });

      const res = await provider.probeStatus!(context);
      expect(res.status).toBe("OK");
      expect(res.isOperational).toBe(true);
      expect(res.details?.domain).toBe("https://api.yani.tv/");
    });

    it("executes ping action", async () => {
      const context = createTestContext({
        settings: BASE_SETTINGS,
        routes: {
          "https://api.yani.tv/search?q=Horimiya&limit=1": { body: { response: [] } },
        },
      });

      const res = await provider.executeAction!("ping", context);
      expect(res).toContain("YummyAnime domain reachable: https://api.yani.tv/");
    });
  });

  describe("Media Source Operations", () => {
    it("gets video sources and groups episodes by player and translation", async () => {
      const context = createTestContext({
        settings: BASE_SETTINGS,
        onFetch: (url) => {
          if (url.includes("/search")) {
            return {
              body: {
                response: [
                  { anime_id: 2321, title: "Хоримия", remote_ids: { shikimori_id: 54856 } },
                ],
              },
            };
          }
          if (url.includes("/anime/2321/videos")) {
            return {
              body: {
                response: [
                  { number: 1, player: "Kodik", author: "AniLibria", iframe_url: "//kodik.info/seria/1/ep1" },
                  { number: 2, player: "Kodik", author: "AniLibria", iframe_url: "//kodik.info/seria/1/ep2" },
                  { number: 1, player: "Sibnet", author: "Дубляж", url: "https://video.sibnet.ru/shell.php?videoid=999" },
                ],
              },
            };
          }
          return { status: 404, body: "" };
        },
      });

      const sources = await provider.getSources!(
        { id: "shikimori:54856", title: "Хоримия", externalIds: { shikimori: "54856" } },
        context,
      );

      expect(sources).toHaveLength(2);

      const kodik = sources.find((s) => s.name === "Kodik (Yummy)");
      expect(kodik).toMatchObject({ translationName: "AniLibria", translationType: "VO" });
      expect(kodik?.episodes).toHaveLength(2);
      expect(kodik?.episodes[0].url).toBe("https://kodik.info/seria/1/ep1");

      const sibnet = sources.find((s) => s.name === "Sibnet");
      expect(sibnet?.translationType).toBe("DUB");
      expect(sibnet?.episodes).toHaveLength(1);
      expect(sibnet?.episodes[0].url).toBe("https://video.sibnet.ru/shell.php?videoid=999");
    });

    it("strips Russian 'Плеер ' prefix and names CVH, Aksor, and Kodik distinctly while skipping Alloha", async () => {
      const context = createTestContext({
        settings: BASE_SETTINGS,
        onFetch: (url) => {
          if (url.includes("/search")) {
            return {
              body: {
                response: [{ anime_id: 10661, title: "Фрирен", remote_ids: { shikimori_id: 52991 } }],
              },
            };
          }
          if (url.includes("/anime/10661/videos")) {
            return {
              body: {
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
              },
            };
          }
          return { status: 404, body: "" };
        },
      });

      const sources = await provider.getSources!({ id: "52991", title: "Sousou no Frieren" }, context);
      expect(sources.map((s) => s.name)).toEqual(["CVH (Yummy)", "Aksor (Yummy)", "Kodik (Yummy)"]);
      expect(sources.some((s) => s.name === "Плеер" || s.name.includes("Alloha"))).toBe(false);
    });

    it("resolves Sibnet direct stream URL from player HTML", async () => {
      const sibnetPlayerHtml = `
        <html><script>var player = new Playerjs({ src: "/v/999.mp4" });</script></html>
      `;

      const context = createTestContext({
        settings: BASE_SETTINGS,
        routes: {
          "https://video.sibnet.ru/shell.php?videoid=999": { body: sibnetPlayerHtml },
        },
      });

      const streams = await provider.resolveEpisode!(
        { number: 1, url: "https://video.sibnet.ru/shell.php?videoid=999" },
        context,
      );
      expect(streams).toHaveLength(1);
      expect(streams[0].url).toBe("https://video.sibnet.ru/v/999.mp4");
      expect(streams[0].headers?.Referer).toBe("https://video.sibnet.ru/");
      expect(streams[0].isHls).toBe(false);
      expect(context.requests[0]?.headers.Referer).toBe("https://video.sibnet.ru/");
    });

    it("resolves Sibnet direct stream with single quotes and absolute URL", async () => {
      const context = createTestContext({
        settings: BASE_SETTINGS,
        routes: {
          "https://video.sibnet.ru/shell.php?videoid=123": {
            body: `<script>var player = new Playerjs({ src: 'https://video.sibnet.ru/v/abc12345.mp4' });</script>`,
          },
        },
      });

      const streams = await provider.resolveEpisode!(
        { number: 1, url: "https://video.sibnet.ru/shell.php?videoid=123" },
        context,
      );
      expect(streams).toHaveLength(1);
      expect(streams[0].url).toBe("https://video.sibnet.ru/v/abc12345.mp4");
    });

    it("preserves episode 0 in getSources", async () => {
      const context = createTestContext({
        settings: BASE_SETTINGS,
        onFetch: (url) => {
          if (url.includes("/search")) {
            return { body: { response: [{ anime_id: 100, remote_ids: { shikimori_id: 10 } }] } };
          }
          if (url.includes("/anime/100/videos")) {
            return {
              body: {
                response: [
                  { number: 0, player: "Kodik", author: "AniLibria", iframe_url: "//kodik.info/seria/1/ep0" },
                ],
              },
            };
          }
          return { status: 404, body: "" };
        },
      });

      const sources = await provider.getSources!(
        { id: "shikimori:10", title: "Test Anime", externalIds: { shikimori: "10" } },
        context,
      );

      expect(sources).toHaveLength(1);
      expect(sources[0].episodes[0].number).toBe(0);
    });

    it("resolves generic stream URL directly", async () => {
      const context = createTestContext({ settings: BASE_SETTINGS });
      const streams = await provider.resolveEpisode!(
        { number: 1, url: "https://stream.alloha.tv/hls/master.m3u8" },
        context,
      );
      expect(streams).toHaveLength(1);
      expect(streams[0].url).toBe("https://stream.alloha.tv/hls/master.m3u8");
      expect(streams[0].isHls).toBe(true);
    });

    it("uses video.data.dubbing even when video.author is an avatar-only object and matches raw numeric Shikimori ID", async () => {
      const context = createTestContext({
        settings: BASE_SETTINGS,
        onFetch: (url) => {
          if (url.includes("/search")) {
            return {
              body: {
                response: [
                  { anime_id: 11312, title: "Фрирен: Магия", remote_ids: { shikimori_id: 56885 } },
                  { anime_id: 10661, title: "Провожающая в последний путь Фрирен", remote_ids: { shikimori_id: 52991 } },
                ],
              },
            };
          }
          return {
            body: {
              response: [
                {
                  number: "1",
                  iframe_url: "//ru.yummyani.me/iframeCVH.html?dubbing_code=AniLibria&anime_id=52991&episode=1",
                  data: { player: "Плеер CVH", dubbing: "Озвучка AniLibria" },
                  author: { avatars: { small: "//static.yani.tv/img/no-photo.jpg" }, roles: [] },
                },
              ],
            },
          };
        },
      });

      const sources = await provider.getSources!({ id: "52991", title: "Sousou no Frieren" }, context);
      expect(context.requests[1]?.url).toContain("anime/10661/videos");
      expect(sources).toHaveLength(1);
      expect(sources[0].translationName).toBe("AniLibria");
    });

    it("extracts Kodik streams while preserving multiple Set-Cookie headers", async () => {
      const kodikHtml = `
        <script>
          vInfo.id = "12345";
          vInfo.hash = "deadbeef";
          vInfo.type = "seria";
          var urlParams = '{"d":"yani.tv","d_sign":"sig","pd":"kodikplayer.com","pd_sign":"psig","ref":"https%3A%2F%2Fyani.tv%2F"}';
        </script>
      `;

      const context = createTestContext({
        settings: BASE_SETTINGS,
        routes: {
          "https://kodikplayer.com/season/94795/abc/720p?episode=1": {
            body: kodikHtml,
            setCookies: ["sid=alpha; Path=/; HttpOnly", "cf_clearance=beta; Path=/"],
          },
          "https://kodikplayer.com/ftor": {
            body: {
              links: {
                "720": [{ src: "//cloud.kodik-storage.com/useruploads/720.m3u8" }],
                "480": [{ src: "//cloud.kodik-storage.com/useruploads/480.m3u8" }],
              },
            },
          },
        },
      });

      const streams = await provider.resolveEpisode!(
        { number: 1, url: "//kodikplayer.com/season/94795/abc/720p?episode=1" },
        context,
      );

      expect(streams).toHaveLength(2);
      expect(streams[0]).toMatchObject({
        quality: "720p",
        url: "https://cloud.kodik-storage.com/useruploads/720.m3u8",
        isHls: true,
      });
      const postReq = context.requests[1];
      expect(postReq?.headers.Cookie).toBe("sid=alpha; cf_clearance=beta");
      expect(postReq?.body).toContain("id=12345");
      expect(postReq?.body).toContain("bad_user=false");
    });

    it("falls back to normalized kodikplayer.com embed when extraction yields no streams", async () => {
      const context = createTestContext({
        settings: BASE_SETTINGS,
        onFetch: () => ({ status: 404, body: "" }),
      });

      const streams = await provider.resolveEpisode!(
        { number: 1, url: "//kodikplayer.com/season/94795/abc/720p?episode=1" },
        context,
      );

      expect(streams).toHaveLength(1);
      expect(streams[0].url).toBe("https://kodikplayer.com/season/94795/abc/720p?episode=1");
      expect(streams[0].isHls).toBe(false);
      expect(streams[0].headers?.Referer).toBe("https://yani.tv/");
    });

    it("extracts direct MP4 qualities from CdnVideoHub (CVH) iframe URL", async () => {
      const context = createTestContext({
        settings: BASE_SETTINGS,
        routes: {
          "https://plapi.cdnvideohub.com/api/v1/player/sv/playlist?pub=745&id=52991&aggr=mali": {
            body: {
              isSerial: true,
              items: [
                { vkId: "11684544666326", voiceStudio: "AniLibria", episode: 1 },
                { vkId: "9999999999", voiceStudio: "Other", episode: 2 },
              ],
            },
          },
          "https://plapi.cdnvideohub.com/api/v1/player/sv/video/11684544666326": {
            body: {
              sources: {
                mpegFullHdUrl: "https://vd.okcdn.ru/video1080.mp4",
                mpegHighUrl: "https://vd.okcdn.ru/video720.mp4",
              },
            },
          },
        },
      });

      const streams = await provider.resolveEpisode!(
        { number: 1, url: "//ru.yummyani.me/iframeCVH.html?dubbing_code=AniLibria&anime_id=52991&episode=1" },
        context,
      );

      expect(streams).toHaveLength(2);
      expect(streams[0]).toMatchObject({ quality: "1080p", url: "https://vd.okcdn.ru/video1080.mp4" });
      expect(streams[1].quality).toBe("720p");
    });

    it("extracts qualities from Aksor API and encodes literal spaces in stream URLs", async () => {
      const context = createTestContext({
        settings: BASE_SETTINGS,
        routes: {
          "https://player.aksor.tv/api/video/36c45284528fe5b4f30a39d9f008d1b8": {
            body: {
              qualities: {
                q1080: "https://old.tut-video.net/static13/video/a10661/JAM CLUB/01/1080.mpd",
                q720: null,
              },
            },
          },
        },
      });

      const streams = await provider.resolveEpisode!(
        { number: 1, url: "https://player.aksor.tv/video/36c45284528fe5b4f30a39d9f008d1b8" },
        context,
      );

      expect(streams).toHaveLength(1);
      expect(streams[0].quality).toBe("1080p");
      expect(streams[0].url).toBe("https://old.tut-video.net/static13/video/a10661/JAM%20CLUB/01/1080.mpd");
      expect(streams[0].headers?.Origin).toBe("https://player.aksor.tv");
    });

    it("uses valid YummyAnime sort=top for getPopular and feed for getLatest", async () => {
      const context = createTestContext({
        settings: BASE_SETTINGS,
        routes: {
          "https://api.yani.tv/anime?sort=top&page=1&limit=10": {
            body: { response: [{ anime_id: 1, title: "Popular One" }] },
          },
          "https://api.yani.tv/feed": {
            body: { response: { new: [{ anime_id: 2, title: "Latest One" }] } },
          },
        },
      });

      const sections = await provider.getHomeSections!(context);
      expect(sections[0].items[0].title).toBe("Popular One");
      expect(sections[1].items[0].title).toBe("Latest One");
    });
  });

  describe("Poster Source Operations", () => {
    it("extracts big poster matching Shikimori ID", async () => {
      const context = createTestContext({
        settings: BASE_SETTINGS,
        onFetch: () => ({
          body: {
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
          },
        }),
      });

      const poster = await provider.getPoster!(
        { id: "shikimori:54856", title: "Хоримия", externalIds: { shikimori: "54856" } },
        context,
      );

      expect(poster).toBe("https://static.yani.tv/posters/2321_big.jpg");
    });
  });

  describe("Catalog Capability Operations", () => {
    it("performs search and maps media items properly", async () => {
      const context = createTestContext({
        settings: BASE_SETTINGS,
        routes: {
          "https://api.yani.tv/search?q=Horimiya": {
            body: {
              response: [
                {
                  anime_id: 2321,
                  title: "Хоримия: Кусочек",
                  title_orig: "Horimiya: Piece",
                  year: 2023,
                  rating: 8.5,
                  episodes_count: 13,
                  poster: { big: "https://static.yani.tv/posters/2321_big.jpg" },
                  remote_ids: { shikimori_id: 54856 },
                },
              ],
            },
          },
        },
      });

      const result = await provider.getSearch!("Horimiya", 1, 20, context);
      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({
        title: "Хоримия: Кусочек",
        originalTitle: "Horimiya: Piece",
        year: 2023,
        score: 8.5,
        totalEpisodes: 13,
        posterUrl: "https://static.yani.tv/posters/2321_big.jpg",
        mediaRef: { id: "2321", externalIds: { shikimori: "54856" } },
      });
    });

    it("fetches full catalog details by id", async () => {
      const context = createTestContext({
        settings: BASE_SETTINGS,
        routes: {
          "https://api.yani.tv/anime/2321": {
            body: {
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
            },
          },
        },
      });

      const details = await provider.getDetails!({ id: "2321", title: "Хоримия" }, context);
      expect(details).toMatchObject({
        title: "Хоримия: Кусочек",
        description: "История о школьной любви",
        genres: ["Романтика", "Комедия"],
        studios: ["CloverWorks"],
        status: "FINISHED",
      });
    });

    it("fetches popular and home sections", async () => {
      const context = createTestContext({
        settings: BASE_SETTINGS,
        onFetch: () => ({
          body: {
            response: [{ anime_id: 1, title: "Наруто", poster: { big: "https://static.yani.tv/1.jpg" } }],
          },
        }),
      });

      const sections = await provider.getHomeSections!(context);
      expect(sections.length).toBeGreaterThan(0);
      expect(sections[0].items[0].title).toBe("Наруто");
    });

    it("normalizes unsupported sort filters like 'popularity' to valid api.yani.tv enum values", async () => {
      const context = createTestContext({
        settings: BASE_SETTINGS,
        routes: {
          "https://api.yani.tv/anime?sort=top&page=1&limit=50": {
            body: {
              response: [{ anime_id: 1, title: "Наруто", poster: { big: "https://static.yani.tv/1.jpg" } }],
            },
          },
        },
      });

      const res = await provider.getSearch!("", 1, 50, context, { sort: "popularity" });
      expect(res.items).toHaveLength(1);
      expect(context.requests[0]?.url).toBe("https://api.yani.tv/anime?sort=top&page=1&limit=50");
    });

    it("supports scraping mode for search when providerMode is SCRAPING", async () => {
      const sampleHtml = `
        <div class="anime-column">
          <a href="/catalog/item/horimiya-piece" title="Хоримия: Кусочек (Scraped)">
            <img src="/posters/piece.jpg" />
            <div class="anime-title">Хоримия: Кусочек (Scraped)</div>
          </a>
        </div>
      `;
      const context = createTestContext({
        settings: { ...BASE_SETTINGS, providerMode: "SCRAPING" },
        routes: {
          "https://yummyanime.tv/search?word=Horimiya": { body: sampleHtml },
        },
      });

      const res = await provider.getSearch!("Horimiya", 1, 20, context);
      expect(res.items).toHaveLength(1);
      expect(res.items[0].title).toBe("Хоримия: Кусочек (Scraped)");
      expect(res.items[0].mediaRef.id).toBe("horimiya-piece");
      expect(res.items[0].posterUrl).toBe("https://yummyanime.tv/posters/piece.jpg");
    });
  });
});
