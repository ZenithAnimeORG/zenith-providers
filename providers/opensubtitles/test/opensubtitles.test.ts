import { describe, it, expect } from "vitest";
import providerExport, { getApiKey, OPEN_SUBTITLES_BASE_URL } from "../src/index.js";
import { createTestContext } from "@zenith-anime/sdk/testing";

const provider = providerExport.definition;

describe("OpenSubtitles Provider", () => {
  describe("getApiKey", () => {
    it("returns null when unset", async () => {
      const ctx = createTestContext();
      expect(await getApiKey(ctx)).toBeNull();
    });

    it("returns custom key when configured", async () => {
      const ctx = createTestContext({ settings: { api_key: "user_custom_opensubs_key" } });
      expect(await getApiKey(ctx)).toBe("user_custom_opensubs_key");
    });
  });

  describe("searchSubtitles", () => {
    it("searches subtitles and parses results into ProviderSubtitle models", async () => {
      const ctx = createTestContext({
        settings: { api_key: "test_open_subtitles_key" },
        onFetch: () => ({
          body: {
            total_pages: 1,
            total_count: 2,
            data: [
              {
                id: "sub_1",
                attributes: {
                  subtitle_id: "101",
                  language: "ru",
                  release: "Frieren.S01E01.1080p.CR.WEB-DL",
                  hearing_impaired: false,
                  ai_translated: false,
                  download_count: 420,
                  files: [{ file_id: 991122, file_name: "frieren_01_ru.ass" }],
                },
              },
              {
                id: "sub_2",
                attributes: {
                  subtitle_id: "102",
                  language: "en",
                  release: "Frieren.S01E01.English.SDH",
                  hearing_impaired: true,
                  machine_translated: true,
                  download_count: 150,
                  files: [{ file_id: 991123, file_name: "frieren_01_en.srt" }],
                },
              },
            ],
          },
        }),
      });

      const subs = await provider.searchSubtitles!("Sousou no Frieren", "ru,en", 1, 1, ctx);
      expect(subs).toHaveLength(2);
      expect(subs[0]).toEqual({
        fileId: "991122",
        language: "ru",
        releaseName: "Frieren.S01E01.1080p.CR.WEB-DL",
        isHearingImpaired: false,
        isAiTranslated: false,
        downloadCount: 420,
        directUrl: null,
        provider: "OpenSubtitles",
      });
      expect(subs[1]).toEqual({
        fileId: "991123",
        language: "en",
        releaseName: "Frieren.S01E01.English.SDH",
        isHearingImpaired: true,
        isAiTranslated: true,
        downloadCount: 150,
        directUrl: null,
        provider: "OpenSubtitles",
      });

      expect(ctx.requests[0].url).toContain(`${OPEN_SUBTITLES_BASE_URL}/subtitles?`);
      expect(ctx.requests[0].url).toContain("query=sousou+no+frieren");
      expect(ctx.requests[0].url).toContain("languages=ru%2Cen");
      expect(ctx.requests[0].url).toContain("episode_number=1");
      expect(ctx.requests[0].url).toContain("season_number=1");
      expect(ctx.requests[0].headers["Api-Key"]).toBe("test_open_subtitles_key");
      expect(ctx.requests[0].headers["User-Agent"]).toBe("ZenithApp v1.0");
    });

    it("returns empty array for empty query string without fetching", async () => {
      const ctx = createTestContext({ settings: { api_key: "test_open_subtitles_key" } });
      expect(await provider.searchSubtitles!("   ", "ru", null, null, ctx)).toEqual([]);
      expect(ctx.requests).toHaveLength(0);
    });

    it("sanitizes spaces from comma-separated languages list", async () => {
      const ctx = createTestContext({
        settings: { api_key: "test_open_subtitles_key" },
        onFetch: () => ({ body: { data: [] } }),
      });

      await provider.searchSubtitles!("Frieren", "ru, en, es", 1, 1, ctx);
      expect(ctx.requests[0].url).toContain("languages=ru%2Cen%2Ces");
    });

    it("returns empty array on API rate limit error (429)", async () => {
      const ctx = createTestContext({
        settings: { api_key: "test_open_subtitles_key" },
        onFetch: () => ({ status: 429, statusText: "Too Many Requests" }),
      });
      expect(await provider.searchSubtitles!("Frieren", "ru", 1, 1, ctx)).toEqual([]);
    });

    it("handles network failure gracefully", async () => {
      const ctx = createTestContext({
        settings: { api_key: "test_open_subtitles_key" },
        onFetch: () => {
          throw new Error("Connection reset by peer");
        },
      });
      expect(await provider.searchSubtitles!("Frieren", "ru", 1, 1, ctx)).toEqual([]);
    });

    it("returns empty array and avoids network request when api_key is missing", async () => {
      const ctx = createTestContext();
      expect(await provider.searchSubtitles!("Frieren", "ru", 1, 1, ctx)).toEqual([]);
      expect(ctx.requests).toHaveLength(0);
    });
  });

  describe("getSubtitleDownloadLink", () => {
    it("requests download link via POST to /download endpoint", async () => {
      const ctx = createTestContext({
        settings: { api_key: "test_open_subtitles_key" },
        onFetch: () => ({
          body: {
            link: "https://dl.opensubtitles.org/subtitles/991122.ass",
            file_name: "frieren_01_ru.ass",
            requests: 1,
            remaining: 99,
          },
        }),
      });

      const link = await provider.getSubtitleDownloadLink!("991122", ctx);
      expect(link).toBe("https://dl.opensubtitles.org/subtitles/991122.ass");
      expect(ctx.requests[0].url).toBe(`${OPEN_SUBTITLES_BASE_URL}/download`);
      expect(ctx.requests[0].method).toBe("POST");
      expect(ctx.requests[0].body).toBe(JSON.stringify({ file_id: 991122 }));
      expect(ctx.requests[0].headers["Api-Key"]).toBe("test_open_subtitles_key");
      expect(ctx.requests[0].headers["Content-Type"]).toBe("application/json");
    });

    it("returns null for invalid or non-positive fileId", async () => {
      const ctx = createTestContext({ settings: { api_key: "test_open_subtitles_key" } });
      expect(await provider.getSubtitleDownloadLink!("0", ctx)).toBeNull();
      expect(ctx.requests).toHaveLength(0);
    });

    it("returns null when API returns error status", async () => {
      const ctx = createTestContext({
        settings: { api_key: "test_open_subtitles_key" },
        onFetch: () => ({ status: 403 }),
      });
      expect(await provider.getSubtitleDownloadLink!("991122", ctx)).toBeNull();
    });

    it("returns null when api_key is missing", async () => {
      const ctx = createTestContext();
      expect(await provider.getSubtitleDownloadLink!("991122", ctx)).toBeNull();
      expect(ctx.requests).toHaveLength(0);
    });

    it("returns null on network failure", async () => {
      const ctx = createTestContext({
        settings: { api_key: "test_open_subtitles_key" },
        onFetch: () => {
          throw new Error("Timeout");
        },
      });
      expect(await provider.getSubtitleDownloadLink!("991122", ctx)).toBeNull();
    });
  });

  describe("test and probeStatus", () => {
    it("reports test failure when api_key is not configured", async () => {
      const ctx = createTestContext();
      const result = await provider.test!(ctx);
      expect(result.success).toBe(false);
      expect((result as { error?: string }).error).toContain("API-ключ");
    });

    it("reports DEGRADED probe status when api_key is unset", async () => {
      const ctx = createTestContext();
      const status = await provider.probeStatus!(ctx);
      expect(status.status).toBe("DEGRADED");
      expect(status.isOperational).toBe(false);
    });

    it("reports test success when search responds with results", async () => {
      const ctx = createTestContext({
        settings: { api_key: "test_open_subtitles_key" },
        onFetch: () => ({ body: { data: [{ attributes: { files: [{ file_id: 1 }] } }] } }),
      });

      const result = await provider.test!(ctx);
      expect(result.success).toBe(true);
      expect(result.message).toContain("Найдено субтитров: 1");
    });

    it("reports test failure when API returns 401 unauthorized", async () => {
      const ctx = createTestContext({
        settings: { api_key: "test_open_subtitles_key" },
        onFetch: () => ({ status: 401, statusText: "Unauthorized" }),
      });

      const result = await provider.test!(ctx);
      expect(result.success).toBe(false);
      expect((result as { error?: string }).error).toContain("401");
    });

    it("reports test failure when network call rejects", async () => {
      const ctx = createTestContext({
        settings: { api_key: "test_open_subtitles_key" },
        onFetch: () => {
          throw new Error("Network offline");
        },
      });

      const result = await provider.test!(ctx);
      expect(result.success).toBe(false);
      expect((result as { error?: string }).error).toContain("Network offline");
    });

    it("returns valid probe status info when api_key is configured", async () => {
      const ctx = createTestContext({ settings: { api_key: "test_open_subtitles_key" } });
      const status = await provider.probeStatus!(ctx);
      expect(status.status).toBe("OK");
      expect(status.isOperational).toBe(true);
    });
  });
});
