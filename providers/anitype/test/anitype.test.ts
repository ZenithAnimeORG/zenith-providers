import { describe, it, expect } from "vitest";
import { createTestContext } from "@zenith-anime/sdk/testing";
import providerExport, {
  classifyTranslationType,
  extractNumericId,
  parseOtherAnimeInfo,
  unescapeJsString,
} from "../src/index.js";

const provider = providerExport.definition;

const DEFAULT_SETTINGS = {
  domain: "https://wwwanitype.fun/",
  access_token: "",
};

describe("AniType Provider (TypeScript)", () => {
  describe("Utility & Parser Functions", () => {
    it("classifies translation types correctly", () => {
      expect(classifyTranslationType("Русские Субтитры")).toBe("SUB");
      expect(classifyTranslationType("English Sub")).toBe("SUB");
      expect(classifyTranslationType("Дубляж")).toBe("DUB");
      expect(classifyTranslationType("AniLibria Dub")).toBe("DUB");
      expect(classifyTranslationType("AniDUB")).toBe("VO");
      expect(classifyTranslationType("Studio Band")).toBe("VO");
    });

    it("extracts numeric ID from mediaRef", () => {
      expect(extractNumericId({ id: "shikimori:54856", externalIds: { shikimori: "54856" } })).toBe(54856);
      expect(extractNumericId({ id: "54856", externalIds: { mal: "54856" } })).toBe(54856);
      expect(extractNumericId({ id: "anitype:12345" })).toBe(12345);
    });

    it("unescapes JS string sequences", () => {
      expect(unescapeJsString('\\"Hello\\/World\\"\\n\\t')).toBe('"Hello/World"\n\t');
    });

    it("parses otherAnimeInfo from Next.js RSC payload", () => {
      const mockHtml = `
        <html>
        <head>
          <script>
            self.__next_f.push([1,"7:[\"$\",\"$L8\",null,{\"otherAnimeInfo\":[{\"episode\":1,\"translation\":{\"id\":10,\"title\":\"AniLibria\"},\"links\":{\"kodik\":\"//kodik.info/seria/123/ep1\"}},{\"episode\":2,\"translation\":{\"id\":10,\"title\":\"AniLibria\"},\"links\":{\"kodik\":\"//kodik.info/seria/123/ep2\"}}]}]\n"])
          </script>
        </head>
        </html>
      `;

      const items = parseOtherAnimeInfo(mockHtml);
      expect(items).toHaveLength(2);
      expect(items[0].episode).toBe(1);
      expect(items[0].translation.title).toBe("AniLibria");
      expect(items[0].links.kodik).toBe("//kodik.info/seria/123/ep1");
    });

    it("handles bracketed titles like [ТВ-1] inside JSON strings", () => {
      const mockHtml = `
        <script>
          self.__next_f.push([1,"5:{\"otherAnimeInfo\":[{\"episode\":1,\"title\":\"Одинокий рокер [ТВ-1]\",\"translation\":{\"title\":\"AniLibria [ТВ-1]\"},\"links\":{\"kodik\":\"//kodik.info/ep1\"}}]}\n"])
        </script>
      `;

      const items = parseOtherAnimeInfo(mockHtml);
      expect(items).toHaveLength(1);
      expect(items[0].translation.title).toBe("AniLibria [ТВ-1]");
    });

    it("handles trailing commas in otherAnimeInfo JSON", () => {
      const mockHtml = `
        <script>
          self.__next_f.push([1,"1:{\"otherAnimeInfo\":[{\"episode\":0,\"translation\":{\"title\":\"Raw\"},\"links\":{\"kodik\":\"//kodik.info/ep0\"},},],}\n"])
        </script>
      `;
      const items = parseOtherAnimeInfo(mockHtml);
      expect(items).toHaveLength(1);
      expect(items[0].episode).toBe(0);
      expect(items[0].translation.title).toBe("Raw");
    });

    it("returns empty array when otherAnimeInfo is absent", () => {
      expect(parseOtherAnimeInfo("<html><body><div>No scripts</div></body></html>")).toEqual([]);
    });
  });

  describe("Provider lifecycle and actions", () => {
    it("handles test probe and returns success message", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: { "/skips/find/54856/1": "[]" },
      });

      const res = await provider.test!(ctx);
      expect(res.success).toBe(true);
      expect(res.message).toContain("AniType API активен");
    });

    it("handles test failure gracefully", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        onFetch: () => {
          throw new Error("Connection timeout");
        },
      });

      const res = await provider.test!(ctx);
      expect(res.success).toBe(false);
      if (!res.success) expect(res.error).toContain("Connection timeout");
    });

    it("probes status and reports active mirror", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: { "/skips/find/54856/1": "[]" },
      });

      const res = await provider.probeStatus!(ctx);
      expect(res.status).toBe("OK");
      expect(res.isOperational).toBe(true);
      expect(res.details?.mirror).toBe("https://wwwanitype.fun/");
    });

    it("probes status and reports ERROR when upstream fails", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: { "/skips/find/54856/1": { status: 525, body: "" } },
      });

      const res = await provider.probeStatus!(ctx);
      expect(res.status).toBe("ERROR");
      expect(res.isOperational).toBe(false);
    });

    it("executes ping action", async () => {
      const ctx = createTestContext({ settings: DEFAULT_SETTINGS });
      const res = await provider.executeAction!("ping", ctx);
      expect(res).toContain("AniType endpoint: https://wwwanitype.fun/");
    });
  });

  describe("Media Source Operations", () => {
    it("gets video sources and groups episodes by translation", async () => {
      const mockHtml = `
        <script>
          self.__next_f.push([1,"5:{\"otherAnimeInfo\":[{\"episode\":1,\"translation\":{\"title\":\"AniLibria\"},\"links\":{\"kodik\":\"//kodik.info/ep1\"}},{\"episode\":2,\"translation\":{\"title\":\"AniLibria\"},\"links\":{\"kodik\":\"//kodik.info/ep2\"}},{\"episode\":1,\"translation\":{\"title\":\"Субтитры\"},\"links\":{\"kodik\":\"//kodik.info/sub/ep1\"}}]}\n"])
        </script>
      `;

      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: { "https://wwwanitype.fun/play/54856": mockHtml },
      });

      const sources = await provider.getSources!(
        { id: "shikimori:54856", externalIds: { shikimori: "54856" } },
        ctx,
      );

      expect(sources).toHaveLength(2);

      const anilibria = sources.find((s) => s.translationName === "AniLibria");
      expect(anilibria).toBeDefined();
      expect(anilibria?.translationType).toBe("VO");
      expect(anilibria?.episodes).toHaveLength(2);
      expect(anilibria?.episodes[0].number).toBe(1);
      expect(anilibria?.episodes[0].url).toContain("kodik=https%3A%2F%2Fkodik.info%2Fep1");

      const subs = sources.find((s) => s.translationName === "Субтитры");
      expect(subs).toBeDefined();
      expect(subs?.translationType).toBe("SUB");
      expect(subs?.episodes).toHaveLength(1);
    });

    it("preserves episode 0 and parses string episode numbers", async () => {
      const mockHtml = `
        <script>
          self.__next_f.push([1,"5:{\"otherAnimeInfo\":[{\"episode\":0,\"translation\":{\"title\":\"AniLibria\"},\"links\":{\"kodik\":\"//kodik.info/ep0\"}},{\"episode\":\"2\",\"translation\":{\"title\":\"AniLibria\"},\"links\":{\"kodik\":\"//kodik.info/ep2\"}}]}\n"])
        </script>
      `;

      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: { "/play/54856": mockHtml },
      });

      const sources = await provider.getSources!({ id: "shikimori:54856" }, ctx);
      expect(sources).toHaveLength(1);
      expect(sources[0].episodes).toHaveLength(2);
      expect(sources[0].episodes[0].number).toBe(0);
      expect(sources[0].episodes[1].number).toBe(2);
    });

    it("returns empty sources when HTML fetching fails", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: { "/play/54856": { status: 404, statusText: "Not Found", body: "" } },
      });

      const sources = await provider.getSources!({ id: "shikimori:54856" }, ctx);
      expect(sources).toEqual([]);
    });

    it("resolves episode with kodik parameter using configured domain as Referer", async () => {
      const ctx = createTestContext({
        settings: { domain: "https://mirror.anitype.example/", access_token: "" },
      });
      const episode = {
        number: 1,
        url: "https://mirror.anitype.example/play/54856/1?translation=AniLibria&kodik=https%3A%2F%2Fkodik.info%2Fseria%2F123",
      };

      const streams = await provider.resolveEpisode!(episode, ctx);
      expect(streams).toHaveLength(1);
      expect(streams[0].url).toBe("https://kodik.info/seria/123");
      expect(streams[0].headers?.Referer).toBe("https://mirror.anitype.example/");
    });

    it("resolves HD streams when access token is provided", async () => {
      const ctx = createTestContext({
        settings: { domain: "https://custom.anitype.example/", access_token: "valid_vip_token" },
        routes: {
          "kodik/additional/54856/1": {
            body: [
              { quality: 1080, src: "https://stream.anitype.site/1080p.m3u8", only_sub: false },
              { quality: 720, src: "https://stream.anitype.site/720p.m3u8", only_sub: false },
            ],
          },
        },
      });

      const episode = {
        number: 1,
        url: "https://custom.anitype.example/play/54856/1?translation=AniLibria&kodik=https%3A%2F%2Fkodik.info%2Ffallback",
      };

      const streams = await provider.resolveEpisode!(episode, ctx);
      expect(streams).toHaveLength(2);
      expect(streams[0].quality).toBe("1080p");
      expect(streams[0].url).toBe("https://stream.anitype.site/1080p.m3u8");
      expect(streams[0].isHls).toBe(true);
      expect(streams[1].quality).toBe("720p");

      expect(ctx.requests[0].headers.Authorization).toBe("Bearer valid_vip_token");
      expect(ctx.requests[0].headers.Origin).toBe("https://player.custom.anitype.example");
      expect(ctx.requests[0].headers.Referer).toBe("https://player.custom.anitype.example/");
    });
  });

  describe("Skip Timings Operations", () => {
    it("fetches and parses skip timings", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "https://wwwanitype.fun/skips/find/54856/1": {
            body: [
              { from: 85, to: 175, momentType: "опенинг", translation: "AniLibria" },
              { from: 1320, to: 1410, momentType: "эндинг", translation: "AniLibria" },
            ],
          },
        },
      });

      const skips = await provider.getSkipTimes!(
        { id: "shikimori:54856", externalIds: { shikimori: "54856" } },
        1,
        null,
        null,
        ctx,
      );

      expect(skips).toHaveLength(2);
      expect(skips[0]).toEqual({ startTime: 85, endTime: 175, skipType: "op" });
      expect(skips[1]).toEqual({ startTime: 1320, endTime: 1410, skipType: "ed" });
    });

    it("filters skip timings by translation name", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "/skips/find/54856/1": {
            body: [
              { from: 85, to: 175, momentType: "op", translation: "AniLibria" },
              { from: 90, to: 180, momentType: "op", translation: "Studio Band" },
            ],
          },
        },
      });

      const skips = await provider.getSkipTimes!({ id: "shikimori:54856" }, 1, null, "Studio Band", ctx);
      expect(skips).toHaveLength(1);
      expect(skips[0].startTime).toBe(90);
    });

    it("ignores invalid intervals where to <= from", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "/skips/find/54856/1": {
            body: [
              { from: 100, to: 100, momentType: "op" },
              { from: 150, to: 90, momentType: "op" },
              { from: 60, to: 150, momentType: "opening" },
            ],
          },
        },
      });

      const skips = await provider.getSkipTimes!({ id: "shikimori:54856" }, 1, null, null, ctx);
      expect(skips).toHaveLength(1);
      expect(skips[0]).toEqual({ startTime: 60, endTime: 150, skipType: "op" });
    });

    it("handles string and float timestamps in skip timings", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "/skips/find/54856/1": {
            body: [{ from: "85.5", to: "175.25", momentType: "опенинг" }],
          },
        },
      });

      const skips = await provider.getSkipTimes!({ id: "shikimori:54856" }, 1, null, null, ctx);
      expect(skips).toHaveLength(1);
      expect(skips[0]).toEqual({ startTime: 85.5, endTime: 175.25, skipType: "op" });
    });
  });
});
