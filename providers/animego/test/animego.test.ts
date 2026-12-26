import { describe, it, expect } from "vitest";
import { createTestContext } from "@zenith-anime/sdk/testing";
import providerExport, {
  cleanForSearch,
  normalizeMirrorUrl,
  parseSearchHtml,
  extractPlayerUrlFromPage,
  parsePlayerContent,
  extractAniBoomStreams,
  getEffectiveBaseUrl,
  parseGridItems,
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
