import { describe, it, expect } from "vitest";
import { createTestContext } from "@zenith-anime/sdk/testing";
import providerExport, {
  cleanForSearch,
  normalizeMirrorUrl,
  parseSearchHtml,
  extractPlayerUrlFromPage,
  parsePlayerContent,
  extractAniBoomStreams,
  buildCvhEpisodeUrl,
  buildCvhVideoProof,
  extractCvhPlayerConfig,
  getEffectiveBaseUrl,
  parseGridItems,
  DEFAULT_USER_AGENT,
} from "../src/index.js";

const provider = providerExport.definition;

const DEFAULT_SETTINGS = {
  base_url: "https://animego.me/",
};

describe("AnimeGO Provider (TypeScript)", () => {
  describe("Utility functions", () => {
    it("cleans title for AnimeGO search queries", () => {
      expect(cleanForSearch("Хоримия: Кусочек (2023) [TV]")).toBe("Хоримия Кусочек 2023");
      expect(cleanForSearch("Sousou no Frieren Season 1")).toBe("Sousou no Frieren");
    });

    it("normalizes mirror URLs with protocol and trailing slash", () => {
      expect(normalizeMirrorUrl("animego.me")).toBe("https://animego.me/");
      expect(normalizeMirrorUrl("http://animego.org/")).toBe("http://animego.org/");
    });

    it("resolves effective base URL", async () => {
      const customCtx = createTestContext({ settings: { base_url: "https://animego.org" } });
      expect(await getEffectiveBaseUrl(customCtx)).toBe("https://animego.org/");

      const defaultCtx = createTestContext();
      expect(await getEffectiveBaseUrl(defaultCtx)).toBe("https://animego.me/");
    });
  });

  describe("HTML & Player Parsing", () => {
    it("parses search HTML and selects matching anime page URL", () => {
      const searchHtml = `
        <div class="ani-grid">
          <div class="ani-grid__item">
            <span class="ani-grid__item-title">
              <a href="/anime/horimiya-piece-2321">Хоримия: Кусочек / Horimiya: Piece</a>
            </span>
          </div>
          <div class="ani-grid__item">
            <span class="ani-grid__item-title">
              <a href="/anime/horimiya-1234">Хоримия</a>
            </span>
          </div>
        </div>
      `;

      const candidate = parseSearchHtml(
        searchHtml,
        "https://animego.me/",
        "Horimiya: Piece",
        "Хоримия: Кусочек",
      );
      expect(candidate).toBe("https://animego.me/anime/horimiya-piece-2321");
    });

    it("extracts player loader URL or animeId from anime page HTML", () => {
      const pageWithLoader = `
        <div class="anime-player" data-anime-player-loader-url-value="/player/loader/2321"></div>
      `;
      expect(extractPlayerUrlFromPage(pageWithLoader, "https://animego.me/")).toBe(
        "https://animego.me/player/loader/2321",
      );

      const pageWithAnimeId = `
        <div class="anime-player" data-anime-player-anime-id-value="2321"></div>
      `;
      expect(extractPlayerUrlFromPage(pageWithAnimeId, "https://animego.me/")).toBe(
        "https://animego.me/player/2321",
      );

      expect(extractPlayerUrlFromPage("<div></div>", "https://animego.me/")).toBeNull();
    });

    it("parses player content HTML into video sources with AniBoom episode parameters", () => {
      const playerHtml = `
        <div class="player-content">
          <div class="episodes">
            <span data-episode-number="1">1 серия</span>
            <span data-episode-number="2">2 серия</span>
          </div>
          <div class="providers">
            <button
              data-anime-player-target="provider"
              data-provider-title="AniBoom"
              data-translation-title="AniLibria (Дубляж)"
              data-translation-id="101"
              data-player="//aniboom.one/embed/6eQG2xL9ZkM?episode=1&translation=101"
            >AniLibria</button>
            <button
              data-anime-player-target="provider"
              data-provider-title="Kodik"
              data-translation-title="Субтитры"
              data-translation-id="102"
              data-player="https://kodikplayer.com/seria/777"
            >Субтитры</button>
          </div>
        </div>
      `;

      const sources = parsePlayerContent(playerHtml);
      expect(sources).toHaveLength(2);

      const dubSource = sources[0];
      expect(dubSource.name).toBe("AnimeGO: AniLibria (Дубляж) (AniBoom)");
      expect(dubSource.translationType).toBe("DUB");
      expect(dubSource.episodes).toHaveLength(2);
      expect(dubSource.episodes[0].number).toBe(1);
      expect(dubSource.episodes[0].url).toBe("https://aniboom.one/embed/6eQG2xL9ZkM?episode=1&translation=101");
      expect(dubSource.episodes[1].number).toBe(2);
      expect(dubSource.episodes[1].url).toBe("https://aniboom.one/embed/6eQG2xL9ZkM?episode=2&translation=101");

      const subSource = sources[1];
      expect(subSource.translationType).toBe("SUB");
      expect(subSource.episodes).toHaveLength(2);
      expect(subSource.episodes[0].url).toBe("https://kodikplayer.com/seria/777");
    });

    it("extracts AniBoom HLS stream parameters from iframe HTML", () => {
      const aniboomHtml = `
        <!DOCTYPE html>
        <html>
        <body>
          <video id="video" data-parameters='{"hls":{"src":"https://cache.aniboom.one/manifest.m3u8"},"dash":{"src":"https://cache.aniboom.one/manifest.mpd"}}'></video>
        </body>
        </html>
      `;

      const streams = extractAniBoomStreams(aniboomHtml);
      expect(streams).toHaveLength(1);
      expect(streams[0].url).toBe("https://cache.aniboom.one/manifest.m3u8");
      expect(streams[0].quality).toBe("1080p");
      expect(streams[0].isHls).toBe(true);
      expect(streams[0].headers?.Referer).toBe("https://aniboom.one/");
      expect(streams[0].headers?.Origin).toBe("https://aniboom.one");
    });

    it("normalizes protocol-relative // stream URLs to https://", () => {
      const aniboomHtml = `
        <video data-parameters='{"hls":{"src":"//cache.aniboom.one/manifest.m3u8"}}'></video>
      `;

      const streams = extractAniBoomStreams(aniboomHtml);
      expect(streams).toHaveLength(1);
      expect(streams[0].url).toBe("https://cache.aniboom.one/manifest.m3u8");
      expect(streams[0].isHls).toBe(true);
    });

    it("builds episode-specific encoded cdn-iframe URLs", () => {
      expect(buildCvhEpisodeUrl("https://animego.me/cdn-iframe/52991/Dream Cast/1/1", 5)).toBe(
        "https://animego.me/cdn-iframe/52991/Dream%20Cast/1/5",
      );
      expect(buildCvhEpisodeUrl("https://animego.me/cdn-iframe/52991/Студийная%20Банда/1/1", 12)).toBe(
        "https://animego.me/cdn-iframe/52991/%D0%A1%D1%82%D1%83%D0%B4%D0%B8%D0%B9%D0%BD%D0%B0%D1%8F%20%D0%91%D0%B0%D0%BD%D0%B4%D0%B0/1/12",
      );
    });

    it("parses cdn-iframe provider buttons with per-episode URLs", () => {
      const playerHtml = `
        <div data-episode-number="1"></div>
        <div data-episode-number="2"></div>
        <button
          data-anime-player-target="provider"
          data-provider-title="CVH"
          data-translation-title="Dream Cast"
          data-translation-id="81"
          data-player="//animego.me/cdn-iframe/52991/Dream Cast/1/1"
        >Dream Cast</button>
      `;

      const sources = parsePlayerContent(playerHtml);
      expect(sources).toHaveLength(1);
      expect(sources[0].name).toBe("AnimeGO: Dream Cast (CVH)");
      expect(sources[0].episodes.map((e) => e.url)).toEqual([
        "https://animego.me/cdn-iframe/52991/Dream%20Cast/1/1",
        "https://animego.me/cdn-iframe/52991/Dream%20Cast/1/2",
      ]);
    });

    it("extracts CVH video-player config and computes vp proof", () => {
      const iframeHtml = `
        <video-player
          id="pcvh"
          data-title-id="52991"
          data-publisher-id="747"
          data-aggregator="mali"
          episode="2"
          priority-voice="Dream Cast"
        ></video-player>
      `;
      expect(extractCvhPlayerConfig(iframeHtml)).toEqual({
        titleId: "52991",
        publisherId: "747",
        aggregator: "mali",
        episode: 2,
        season: undefined,
        priorityVoice: "Dream Cast",
      });
      expect(buildCvhVideoProof("tqpcc7.62uDlyfUMjJDxnYQCYRRtg", "7584549132906")).toBe("1.203307382b275501");
    });
  });

  describe("getSources and resolveEpisode", () => {
    it("searches, fetches anime page, loads player JSON and returns video sources", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "/search/anime": `
            <div class="ani-grid">
              <span class="ani-grid__item-title">
                <a href="/anime/horimiya-piece-2321">Horimiya: Piece</a>
              </span>
            </div>
          `,
          "/anime/horimiya-piece-2321": `
            <div data-anime-player-loader-url-value="/player/loader/2321"></div>
          `,
          "/player/loader/2321": {
            body: {
              data: {
                content: `
                  <div data-episode-number="1"></div>
                  <button
                    data-anime-player-target="provider"
                    data-provider-title="AniBoom"
                    data-translation-title="AniLibria"
                    data-translation-id="10"
                    data-player="//aniboom.one/embed/abc"
                  ></button>
                `,
              },
            },
          },
        },
      });

      const sources = await provider.getSources!({ id: "54856", title: "Horimiya: Piece" }, ctx);
      expect(sources).toHaveLength(1);
      expect(sources[0].translationName).toBe("AniLibria");
      expect(sources[0].episodes).toHaveLength(1);
      expect(sources[0].episodes[0].number).toBe(1);
    });

    it("resolves AniBoom episode stream by fetching iframe and extracting parameters", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "aniboom.one/embed/abc": `<video data-parameters='{"hls":{"src":"https://cache.aniboom.one/ep1/master.m3u8"}}'></video>`,
        },
      });

      const streams = await provider.resolveEpisode!(
        { number: 1, url: "https://aniboom.one/embed/abc?episode=1&translation=10" },
        ctx,
      );

      expect(streams).toHaveLength(1);
      expect(streams[0].url).toBe("https://cache.aniboom.one/ep1/master.m3u8");
      expect(streams[0].quality).toBe("1080p");
      expect(streams[0].isHls).toBe(true);
    });

    it("resolves CVH cdn-iframe episode to direct HLS and MP4 streams", async () => {
      let requestedVp = "";
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        onFetch: (url) => {
          if (url.includes("/cdn-iframe/52991/")) {
            return {
              status: 200,
              body: `<video-player data-title-id="52991" data-publisher-id="747" data-aggregator="mali" episode="1" priority-voice="Dream Cast"></video-player>`,
            };
          }
          if (url.includes("plapi.cdnvideohub.com/api/v1/player/sv/playlist")) {
            return {
              status: 200,
              body: JSON.stringify({
                vt: "tqpcc7.62uDlyfUMjJDxnYQCYRRtg",
                items: [
                  { vkId: "111", voiceStudio: "Other", season: 1, episode: 1 },
                  { vkId: "7584549132906", voiceStudio: "Dream Cast", season: 1, episode: 1 },
                ],
              }),
            };
          }
          if (url.includes("plapi.cdnvideohub.com/api/v1/player/sv/video/7584549132906")) {
            requestedVp = new URL(url).searchParams.get("vp") || "";
            return {
              status: 200,
              body: JSON.stringify({
                sources: {
                  hlsUrl: "https://vd488.okcdn.ru/video.m3u8?sig=abc",
                  mpegFullHdUrl: "https://vd488.okcdn.ru/?type=5&sig=def",
                },
              }),
            };
          }
          return { status: 404, body: "" };
        },
      });

      const streams = await provider.resolveEpisode!(
        { number: 1, url: "https://animego.me/cdn-iframe/52991/Dream%20Cast/1/1" },
        ctx,
      );

      expect(requestedVp).toBe("1.203307382b275501");
      expect(streams).toHaveLength(2);
      expect(streams[0].url).toBe("https://vd488.okcdn.ru/video.m3u8?sig=abc");
      expect(streams[0].isHls).toBe(true);
      expect(streams[0].headers?.["User-Agent"]).toBe(DEFAULT_USER_AGENT);
      expect(streams[1].url).toBe("https://vd488.okcdn.ru/?type=5&sig=def");
      expect(streams[1].quality).toBe("1080p");
      expect(streams[1].isHls).toBe(false);
    });

    it("resolves non-AniBoom episode as direct stream", async () => {
      const ctx = createTestContext({ settings: DEFAULT_SETTINGS });
      const streams = await provider.resolveEpisode!(
        { number: 1, url: "https://stream.example.com/direct.mp4" },
        ctx,
      );

      expect(streams).toHaveLength(1);
      expect(streams[0].url).toBe("https://stream.example.com/direct.mp4");
      expect(streams[0].isHls).toBe(false);
    });
  });

  describe("test and probeStatus", () => {
    it("reports test success when search responds 200", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: { "/search/anime": "<html></html>" },
      });

      const res = await provider.test!(ctx);
      expect(res.success).toBe(true);
      expect(res.message).toContain("AnimeGO доступен");
    });

    it("falls back to secondary mirror in test when primary throws", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        onFetch: (url) => {
          if (url.startsWith("https://animego.me/")) {
            throw new Error("Connection reset");
          }
          return { status: 200, body: "<html></html>" };
        },
      });

      const res = await provider.test!(ctx);
      expect(res.success).toBe(true);
      expect(res.message).toContain("https://animego.org/");
    });

    it("reports test failure when HTTP error occurs", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        onFetch: () => ({ status: 502, body: "" }),
      });

      const res = await provider.test!(ctx);
      expect(res.success).toBe(false);
      if (!res.success) expect(res.error).toContain("502");
    });

    it("returns probe status with base URL", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: { "https://animego.me/": "<html></html>" },
      });

      const status = await provider.probeStatus!(ctx);
      expect(status.status).toBe("OK");
      expect(status.isOperational).toBe(true);
      expect(status.details?.baseUrl).toBe("https://animego.me/");
    });
  });

  describe("getPoster", () => {
    it("extracts poster URL from search page", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "/search/anime": `
            <div class="ani-grid">
              <div class="ani-grid__item-image">
                <img data-original="https://animego.me/upload/anime/images/54856.jpg" />
              </div>
            </div>
          `,
        },
      });

      const poster = await provider.getPoster!({ id: "54856", title: "Хоримия" }, ctx);
      expect(poster).toBe("https://animego.me/upload/anime/images/54856.jpg");
    });
  });

  describe("Catalog Operations", () => {
    const sampleGridHtml = `
      <div class="ani-grid">
        <div class="ani-grid__item">
          <div class="ani-grid__item-image">
            <img src="/upload/anime/images/1.jpg" />
          </div>
          <div class="ani-grid__item-title">
            <a href="/anime/horimiya-1">Horimiya</a>
          </div>
          <div class="ani-grid__item-info">
            <a href="/anime/year/2021">2021</a>
          </div>
          <div class="ani-grid__item-rating">8.5</div>
        </div>
      </div>
    `;

    it("parses grid items from HTML", () => {
      const items = parseGridItems(sampleGridHtml, "https://animego.me");
      expect(items).toHaveLength(1);
      expect(items[0].title).toBe("Horimiya");
      expect(items[0].mediaRef.id).toBe("https://animego.me/anime/horimiya-1");
      expect(items[0].posterUrl).toBe("https://animego.me/upload/anime/images/1.jpg");
      expect(items[0].year).toBe(2021);
      expect(items[0].score).toBe(8.5);
    });

    it("searches catalog items via getSearch", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: { "/search/anime": sampleGridHtml },
      });

      const res = await provider.getSearch!("Horimiya", 1, 20, ctx);
      expect(res.items).toHaveLength(1);
      expect(res.items[0].title).toBe("Horimiya");
      expect(res.hasNextPage).toBe(false);
    });

    it("gets anime details via getDetails", async () => {
      const detailsHtml = `
        <h1>Horimiya</h1>
        <div class="anime-title-orig">Хоримия</div>
        <div class="description">Romantic comedy about two students.</div>
        <div class="anime-poster"><img src="/upload/cover.jpg" /></div>
        <div class="anime-info">
          <a href="/anime/year/2021">2021</a>
          <a href="/anime/genres/romance">Романтика</a>
          <a href="/anime/studios/cloverworks">CloverWorks</a>
        </div>
        <div class="rating-value">8.4</div>
      `;

      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: { "/anime/horimiya-1": detailsHtml },
      });

      const details = await provider.getDetails!(
        { id: "https://animego.me/anime/horimiya-1", title: "Horimiya" },
        ctx,
      );

      expect(details.title).toBe("Horimiya");
      expect(details.originalTitle).toBe("Хоримия");
      expect(details.description).toContain("Romantic comedy");
      expect(details.posterUrl).toBe("https://animego.me/upload/cover.jpg");
      expect(details.year).toBe(2021);
      expect(details.score).toBe(8.4);
      expect(details.genres).toContain("Романтика");
      expect(details.studios).toContain("CloverWorks");
    });

    it("fetches home sections via getHomeSections", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: { "/anime": sampleGridHtml },
      });

      const sections = await provider.getHomeSections!(ctx);
      expect(sections).toHaveLength(2);
      expect(sections[0].title).toBe("Популярные онгоинги");
      expect(sections[1].title).toBe("Последние обновления");
    });
  });
});
