import { describe, it, expect, vi, beforeEach } from "vitest";
import providerExport, { resolveIdentifiers, extractMalId } from "../src/index.js";
import { ProviderContext } from "@zenith-anime/sdk";

const provider = providerExport.definition;

describe("TheIntroDB Provider (TypeScript)", () => {
  let mockFetch: any;
  let mockContext: ProviderContext;
  let settings: Record<string, string>;

  beforeEach(() => {
    settings = {};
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

  describe("resolveIdentifiers", () => {
    it("extracts TMDB ID directly from externalIds", async () => {
      const ids = await resolveIdentifiers(
        { id: "100", externalIds: { tmdb: "12345" } },
        mockContext
      );
      expect(ids.tmdbId).toBe(12345);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("extracts IMDB ID directly from externalIds", async () => {
      const ids = await resolveIdentifiers(
        { id: "100", externalIds: { imdb: "tt1234567" } },
        mockContext
      );
      expect(ids.imdbId).toBe("tt1234567");
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("resolves TMDB and IMDB IDs via AniZip mappings using MAL ID", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          mappings: {
            themoviedb_id: "54321",
            imdb_id: "tt9876543",
          },
        }),
      });

      const ids = await resolveIdentifiers(
        { id: "52991", externalIds: { mal: "52991" } },
        mockContext
      );

      expect(ids.tmdbId).toBe(54321);
      expect(mockFetch).toHaveBeenCalledWith(
        "https://api.ani.zip/mappings?mal_id=52991",
        expect.any(Object)
      );
    });

    it("returns empty object when no IDs can be resolved", async () => {
      const ids = await resolveIdentifiers({ id: "unknown_show" }, mockContext);
      expect(ids).toEqual({});
    });
  });

  describe("extractMalId", () => {
    it("extracts MAL ID from various externalIds", () => {
      expect(extractMalId({ id: "custom", externalIds: { mal: "52991" } })).toBe(52991);
      expect(extractMalId({ id: "custom", externalIds: { myanimelist: "52991" } })).toBe(52991);
      expect(extractMalId({ id: "custom", externalIds: { shikimori: "52991" } })).toBe(52991);
    });
  });

  describe("getSkipTimes", () => {
    it("fetches and parses intro, credits, recap, and preview segments", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          tmdb_id: 12345,
          intro: [{ start_ms: 85500, end_ms: 175500, confidence: 0.95 }],
          credits: [{ start_ms: 1330000, end_ms: 1420000, confidence: 0.98 }],
          recap: [{ start_ms: 0, end_ms: 45000, confidence: 0.9 }],
          preview: [{ start_ms: 1420000, end_ms: 1435000, confidence: 0.85 }],
        }),
      });

      const intervals = await provider.getSkipTimes!(
        { id: "100", externalIds: { tmdb: "12345" } },
        1,
        1440.0,
        null,
        mockContext
      );

      expect(intervals).toHaveLength(4);
      expect(intervals[0]).toEqual({
        startTime: 85.5,
        endTime: 175.5,
        skipType: "op",
        episodeLength: 1440.0,
      });
      expect(intervals[1]).toEqual({
        startTime: 1330.0,
        endTime: 1420.0,
        skipType: "ed",
        episodeLength: 1440.0,
      });
      expect(intervals[2]).toEqual({
        startTime: 0.0,
        endTime: 45.0,
        skipType: "recap",
        episodeLength: 1440.0,
      });
      expect(intervals[3]).toEqual({
        startTime: 1420.0,
        endTime: 1435.0,
        skipType: "preview",
        episodeLength: 1440.0,
      });

      expect(mockFetch).toHaveBeenCalledWith(
        "https://api.theintrodb.org/v4/media?tmdb_id=12345&season=1&episode=1",
        expect.objectContaining({
          headers: expect.objectContaining({
            "User-Agent": "Zenith-App/0.1.0",
          }),
        })
      );
    });

    it("attaches Authorization header when api_key is configured", async () => {
      settings.api_key = "test_theintrodb_token_123";

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          tmdb_id: 12345,
          intro: [],
        }),
      });

      await provider.getSkipTimes!(
        { id: "100", externalIds: { tmdb: "12345" } },
        2,
        null,
        null,
        mockContext
      );

      expect(mockFetch).toHaveBeenCalledWith(
        "https://api.theintrodb.org/v4/media?tmdb_id=12345&season=1&episode=2",
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: "Bearer test_theintrodb_token_123",
          }),
        })
      );
    });

    it("respects season number from externalIds", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          tmdb_id: 12345,
          intros: [{ start_ms: 60000, end_ms: 150000 }],
        }),
      });

      const intervals = await provider.getSkipTimes!(
        { id: "100", externalIds: { tmdb: "12345", season: "2" } },
        3,
        1400.0,
        null,
        mockContext
      );

      expect(intervals).toHaveLength(1);
      expect(intervals[0].startTime).toBe(60.0);
      expect(intervals[0].endTime).toBe(150.0);
      expect(mockFetch).toHaveBeenCalledWith(
        "https://api.theintrodb.org/v4/media?tmdb_id=12345&season=2&episode=3",
        expect.any(Object)
      );
    });

    it("returns empty array on 404 Not Found without throwing", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
      });

      const intervals = await provider.getSkipTimes!(
        { id: "100", externalIds: { tmdb: "999999" } },
        1,
        null,
        null,
        mockContext
      );

      expect(intervals).toEqual([]);
    });

    it("returns empty array when no identifiers can be resolved", async () => {
      const intervals = await provider.getSkipTimes!(
        { id: "unresolvable" },
        1,
        null,
        null,
        mockContext
      );

      expect(intervals).toEqual([]);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("handles network error gracefully", async () => {
      mockFetch.mockRejectedValueOnce(new Error("Network connection reset"));

      const intervals = await provider.getSkipTimes!(
        { id: "100", externalIds: { tmdb: "12345" } },
        1,
        null,
        null,
        mockContext
      );

      expect(intervals).toEqual([]);
    });
  });

  describe("test and probeStatus", () => {
    it("reports test success when endpoint responds with 200", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
      });

      const result = await provider.test!(mockContext);
      expect(result.success).toBe(true);
      expect(result.message).toContain("TheIntroDB сервис готов к работе");
    });

    it("reports test failure when endpoint responds with 404 not found", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
        statusText: "Not Found",
      });

      const result = await provider.test!(mockContext);
      expect(result.success).toBe(false);
      expect((result as { error?: string }).error).toContain("404");
    });

    it("reports test failure on unexpected 500 server error", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
      });

      const result = await provider.test!(mockContext);
      expect(result.success).toBe(false);
      expect((result as { error?: string }).error).toContain("HTTP error 500");
    });

    it("returns valid probe status info", async () => {
      const status = await provider.probeStatus!(mockContext);
      expect(status.status).toBe("OK");
      expect(status.isOperational).toBe(true);
    });
  });
});
