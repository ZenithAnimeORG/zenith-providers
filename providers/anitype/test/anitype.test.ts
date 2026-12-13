import { describe, it, expect, vi, beforeEach } from "vitest";
import providerExport, {
  classifyTranslationType,
  extractNumericId,
  parseOtherAnimeInfo,
  unescapeJsString,
} from "../src/index.js";
import { ProviderContext } from "@zenith-anime/sdk";

const provider = providerExport.definition;

describe("AniType Provider (TypeScript)", () => {
  let mockFetch: any;
  let mockContext: ProviderContext;
  let settings: Record<string, string>;

  beforeEach(() => {
    settings = {
      domain: "https://wwwanitype.fun/",
      access_token: "",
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
    it("classifies translation types correctly", () => {
      expect(classifyTranslationType("Русские Субтитры")).toBe("SUB");
      expect(classifyTranslationType("English Sub")).toBe("SUB");
      expect(classifyTranslationType("Дубляж")).toBe("DUB");
      expect(classifyTranslationType("AniLibria Dub")).toBe("DUB");
      expect(classifyTranslationType("AniDUB")).toBe("VO");
      expect(classifyTranslationType("Studio Band")).toBe("VO");
    });

    it("extracts numeric ID from mediaRef", () => {
      expect(
        extractNumericId({
          id: "shikimori:54856",
          externalIds: { shikimori: "54856" },
        })
      ).toBe(54856);

      expect(
        extractNumericId({
          id: "54856",
          externalIds: { mal: "54856" },
        })
      ).toBe(54856);

      expect(
        extractNumericId({
          id: "anitype:12345",
        })
      ).toBe(12345);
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
      const mockHtml = `<html><body><div>No scripts</div></body></html>`;
      expect(parseOtherAnimeInfo(mockHtml)).toEqual([]);
    });
  });

  describe("Provider lifecycle and actions", () => {
    it("handles test probe and returns success message", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => "[]",
      });

      const res = await provider.test!(mockContext);
      expect(res.success).toBe(true);
      expect(res.message).toContain("AniType API активен");
    });

    it("handles test failure gracefully", async () => {
      mockFetch.mockRejectedValueOnce(new Error("Connection timeout"));

      const res = await provider.test!(mockContext);
      expect(res.success).toBe(false);
      expect((res as { error?: string }).error).toContain("Connection timeout");
    });

    it("probes status and reports active mirror", async () => {
      mockFetch.mockResolvedValueOnce({ ok: true, status: 200 });
      const res = await provider.probeStatus!(mockContext);
      expect(res.status).toBe("OK");
      expect(res.isOperational).toBe(true);
      expect(res.details?.mirror).toBe("https://wwwanitype.fun/");
    });

    it("probes status and reports ERROR when upstream fails", async () => {
      mockFetch.mockResolvedValueOnce({ ok: false, status: 525 });
      const res = await provider.probeStatus!(mockContext);
      expect(res.status).toBe("ERROR");
      expect(res.isOperational).toBe(false);
    });

    it("executes ping action", async () => {
      const res = await provider.executeAction!("ping", mockContext);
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

      mockFetch.mockImplementationOnce(async (url: string) => {
        expect(url).toBe("https://wwwanitype.fun/play/54856");
        return {
          ok: true,
          status: 200,
          text: async () => mockHtml,
        };
      });

      const sources = await provider.getSources!(
        { id: "shikimori:54856", externalIds: { shikimori: "54856" } },
        mockContext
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

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => mockHtml,
      });

      const sources = await provider.getSources!(
        { id: "shikimori:54856" },
        mockContext
      );

      expect(sources).toHaveLength(1);
      expect(sources[0].episodes).toHaveLength(2);
      expect(sources[0].episodes[0].number).toBe(0);
      expect(sources[0].episodes[1].number).toBe(2);
    });

    it("returns empty sources when HTML fetching fails", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: "Not Found",
      });

      const sources = await provider.getSources!(
        { id: "shikimori:54856" },
        mockContext
      );
      expect(sources).toEqual([]);
    });

    it("resolves episode with kodik parameter", async () => {
      const episode = {
        number: 1,
        url: "https://wwwanitype.fun/play/54856/1?translation=AniLibria&kodik=https%3A%2F%2Fkodik.info%2Fseria%2F123",
      };

      const streams = await provider.resolveEpisode!(episode, mockContext);
      expect(streams).toHaveLength(1);
      expect(streams[0].url).toBe("https://kodik.info/seria/123");
      expect(streams[0].headers?.Referer).toBe("https://wwwanitype.fun/");
    });

    it("resolves HD streams when access token is provided", async () => {
      settings.access_token = "valid_vip_token";

      mockFetch.mockImplementationOnce(async (url: string, init: any) => {
        expect(url).toContain("kodik/additional/54856/1");
        expect(init.headers["Authorization"]).toBe("Bearer valid_vip_token");
        return {
          ok: true,
          status: 200,
          json: async () => [
            { quality: 1080, src: "https://stream.anitype.site/1080p.m3u8", only_sub: false },
            { quality: 720, src: "https://stream.anitype.site/720p.m3u8", only_sub: false },
          ],
        };
      });

      const episode = {
        number: 1,
        url: "https://wwwanitype.fun/play/54856/1?translation=AniLibria&kodik=https%3A%2F%2Fkodik.info%2Ffallback",
      };

      const streams = await provider.resolveEpisode!(episode, mockContext);
      expect(streams).toHaveLength(2);
      expect(streams[0].quality).toBe("1080p");
      expect(streams[0].url).toBe("https://stream.anitype.site/1080p.m3u8");
      expect(streams[0].isHls).toBe(true);
      expect(streams[1].quality).toBe("720p");
    });
  });

  describe("Skip Timings Operations", () => {
    it("fetches and parses skip timings", async () => {
      mockFetch.mockImplementationOnce(async (url: string) => {
        expect(url).toBe("https://wwwanitype.fun/skips/find/54856/1");
        return {
          ok: true,
          status: 200,
          json: async () => [
            { from: 85, to: 175, momentType: "опенинг", translation: "AniLibria" },
            { from: 1320, to: 1410, momentType: "эндинг", translation: "AniLibria" },
          ],
        };
      });

      const skips = await provider.getSkipTimes!(
        { id: "shikimori:54856", externalIds: { shikimori: "54856" } },
        1,
        null,
        null,
        mockContext
      );

      expect(skips).toHaveLength(2);
      expect(skips[0].startTime).toBe(85);
      expect(skips[0].endTime).toBe(175);
      expect(skips[0].skipType).toBe("op");
      expect(skips[1].startTime).toBe(1320);
      expect(skips[1].endTime).toBe(1410);
      expect(skips[1].skipType).toBe("ed");
    });

    it("filters skip timings by translation name", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [
          { from: 85, to: 175, momentType: "op", translation: "AniLibria" },
          { from: 90, to: 180, momentType: "op", translation: "Studio Band" },
        ],
      });

      const skips = await provider.getSkipTimes!(
        { id: "shikimori:54856" },
        1,
        null,
        "Studio Band",
        mockContext
      );

      expect(skips).toHaveLength(1);
      expect(skips[0].startTime).toBe(90);
    });

    it("delegates getSkipTimings to getSkipTimes", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [{ from: 60, to: 150, momentType: "opening" }],
      });

      const skips = await provider.getSkipTimings!(
        { id: "shikimori:54856" },
        1,
        mockContext
      );

      expect(skips).toHaveLength(1);
      expect(skips[0].startTime).toBe(60);
      expect(skips[0].skipType).toBe("op");
    });

    it("handles string and float timestamps in skip timings", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [
          { from: "85.5", to: "175.25", momentType: "опенинг" },
        ],
      });

      const skips = await provider.getSkipTimes!(
        { id: "shikimori:54856" },
        1,
        null,
        null,
        mockContext
      );

      expect(skips).toHaveLength(1);
      expect(skips[0].startTime).toBe(85.5);
      expect(skips[0].endTime).toBe(175.25);
      expect(skips[0].skipType).toBe("op");
    });
  });
});
