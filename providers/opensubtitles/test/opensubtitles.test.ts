import { describe, it, expect, vi, beforeEach } from "vitest";
import providerExport, {
  OPEN_SUBTITLES_BASE_URL,
  getApiKey,
} from "../src/index.js";
import { ProviderContext } from "@zenith-anime/sdk";

const provider = providerExport.definition;

describe("OpenSubtitles Provider (TypeScript)", () => {
  let mockFetch: any;
  let mockContext: ProviderContext;
  let settings: Record<string, string>;

  beforeEach(() => {
    settings = {
      api_key: "test_open_subtitles_key",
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

  describe("getApiKey", () => {
    it("returns null when unset", async () => {
      delete settings.api_key;
      const key = await getApiKey(mockContext);
      expect(key).toBeNull();
    });

    it("returns custom key when configured", async () => {
      settings.api_key = "user_custom_opensubs_key";
      const key = await getApiKey(mockContext);
      expect(key).toBe("user_custom_opensubs_key");
    });
  });

  describe("searchSubtitles", () => {
    it("searches subtitles and parses results into ProviderSubtitle models", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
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
                files: [
                  {
                    file_id: 991122,
                    file_name: "frieren_01_ru.ass",
                  },
                ],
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
                files: [
                  {
                    file_id: 991123,
                    file_name: "frieren_01_en.srt",
                  },
                ],
              },
            },
          ],
        }),
      });

      const subs = await provider.searchSubtitles!(
        "Sousou no Frieren",
        "ru,en",
        1,
        1,
        mockContext
      );

      expect(subs).toHaveLength(2);
      expect(subs[0]).toEqual({
        fileId: 991122,
        language: "ru",
        releaseName: "Frieren.S01E01.1080p.CR.WEB-DL",
        isHearingImpaired: false,
        isAiTranslated: false,
        downloadCount: 420,
        directUrl: null,
        provider: "OpenSubtitles",
      });
      expect(subs[1]).toEqual({
        fileId: 991123,
        language: "en",
        releaseName: "Frieren.S01E01.English.SDH",
        isHearingImpaired: true,
        isAiTranslated: true,
        downloadCount: 150,
        directUrl: null,
        provider: "OpenSubtitles",
      });

      expect(mockFetch).toHaveBeenCalledWith(
        `${OPEN_SUBTITLES_BASE_URL}/subtitles?query=sousou%20no%20frieren&languages=ru%2Cen&episode_number=1&season_number=1&order_by=download_count&order_direction=desc`,
        expect.objectContaining({
          headers: expect.objectContaining({
            "Api-Key": "test_open_subtitles_key",
            "User-Agent": "ZenithApp v1.0",
          }),
        })
      );
    });

    it("returns empty array for empty query string without fetching", async () => {
      const subs = await provider.searchSubtitles!("   ", "ru", null, null, mockContext);
      expect(subs).toEqual([]);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("sanitizes spaces from comma-separated languages list", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: [] }),
      });

      await provider.searchSubtitles!("Frieren", "ru, en, es", 1, 1, mockContext);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining("languages=ru%2Cen%2Ces"),
        expect.any(Object)
      );
    });

    it("returns empty array on API rate limit error (429)", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 429,
        statusText: "Too Many Requests",
      });

      const subs = await provider.searchSubtitles!("Frieren", "ru", 1, 1, mockContext);
      expect(subs).toEqual([]);
    });

    it("handles network failure gracefully", async () => {
      mockFetch.mockRejectedValueOnce(new Error("Connection reset by peer"));

      const subs = await provider.searchSubtitles!("Frieren", "ru", 1, 1, mockContext);
      expect(subs).toEqual([]);
    });

    it("returns empty array and avoids network request when api_key is missing", async () => {
      delete settings.api_key;
      const subs = await provider.searchSubtitles!("Frieren", "ru", 1, 1, mockContext);
      expect(subs).toEqual([]);
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  describe("getSubtitles", () => {
    it("delegates to searchSubtitles using mediaRef title", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            {
              id: "sub_1",
              attributes: {
                language: "ru",
                release: "Horimiya S01E02",
                files: [{ file_id: 554433, file_name: "horimiya_02.ass" }],
              },
            },
          ],
        }),
      });

      const subs = await provider.getSubtitles!(
        { id: "42897", title: "Horimiya" },
        2,
        mockContext
      );

      expect(subs).toHaveLength(1);
      expect(subs[0].fileId).toBe(554433);
      expect(subs[0].language).toBe("ru");
    });
  });

  describe("getSubtitleDownloadLink", () => {
    it("requests download link via POST to /download endpoint", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          link: "https://dl.opensubtitles.org/subtitles/991122.ass",
          file_name: "frieren_01_ru.ass",
          requests: 1,
          remaining: 99,
        }),
      });

      const link = await provider.getSubtitleDownloadLink!(991122, mockContext);
      expect(link).toBe("https://dl.opensubtitles.org/subtitles/991122.ass");

      expect(mockFetch).toHaveBeenCalledWith(
        `${OPEN_SUBTITLES_BASE_URL}/download`,
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ file_id: 991122 }),
          headers: expect.objectContaining({
            "Api-Key": "test_open_subtitles_key",
            "Content-Type": "application/json",
          }),
        })
      );
    });

    it("returns null for invalid or non-positive fileId", async () => {
      const link = await provider.getSubtitleDownloadLink!(0, mockContext);
      expect(link).toBeNull();
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("returns null when API returns error status", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 403,
      });

      const link = await provider.getSubtitleDownloadLink!(991122, mockContext);
      expect(link).toBeNull();
    });

    it("returns null when api_key is missing", async () => {
      delete settings.api_key;
      const link = await provider.getSubtitleDownloadLink!(991122, mockContext);
      expect(link).toBeNull();
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("returns null on network failure", async () => {
      mockFetch.mockRejectedValueOnce(new Error("Timeout"));

      const link = await provider.getSubtitleDownloadLink!(991122, mockContext);
      expect(link).toBeNull();
    });
  });

  describe("test and probeStatus", () => {
    it("reports test failure when api_key is not configured", async () => {
      delete settings.api_key;
      const result = await provider.test!(mockContext);
      expect(result.success).toBe(false);
      expect((result as { error?: string }).error).toContain("API-ключ");
    });

    it("reports DEGRADED probe status when api_key is unset", async () => {
      delete settings.api_key;
      const status = await provider.probeStatus!(mockContext);
      expect(status.status).toBe("DEGRADED");
      expect(status.isOperational).toBe(false);
    });

    it("reports test success when search responds with results", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            {
              attributes: {
                files: [{ file_id: 1 }],
              },
            },
          ],
        }),
      });

      const result = await provider.test!(mockContext);
      expect(result.success).toBe(true);
      expect(result.message).toContain("Найдено субтитров: 1");
    });

    it("reports test failure when API returns 401 unauthorized", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 401,
        statusText: "Unauthorized",
      });

      const result = await provider.test!(mockContext);
      expect(result.success).toBe(false);
      expect((result as { error?: string }).error).toContain("401");
    });

    it("reports test failure when network call rejects", async () => {
      mockFetch.mockRejectedValueOnce(new Error("Network offline"));

      const result = await provider.test!(mockContext);
      expect(result.success).toBe(false);
      expect((result as { error?: string }).error).toContain("Network offline");
    });

    it("returns valid probe status info when api_key is configured", async () => {
      const status = await provider.probeStatus!(mockContext);
      expect(status.status).toBe("OK");
      expect(status.isOperational).toBe(true);
    });
  });
});
