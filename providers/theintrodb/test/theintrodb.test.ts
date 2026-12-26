import { describe, it, expect } from "vitest";
import { createTestContext } from "@zenith-anime/sdk/testing";
import providerExport, { resolveIdentifiers, extractMalId } from "../src/index.js";

const provider = providerExport.definition;

describe("TheIntroDB Provider", () => {
  describe("resolveIdentifiers", () => {
    it("extracts TMDB ID directly from externalIds", async () => {
      const context = createTestContext();
      const ids = await resolveIdentifiers({ id: "100", externalIds: { tmdb: "12345" } }, context);
      expect(ids.tmdbId).toBe(12345);
      expect(context.requests).toHaveLength(0);
    });

    it("extracts IMDB ID directly from externalIds", async () => {
      const context = createTestContext();
      const ids = await resolveIdentifiers({ id: "100", externalIds: { imdb: "tt1234567" } }, context);
      expect(ids.imdbId).toBe("tt1234567");
      expect(context.requests).toHaveLength(0);
    });

    it("resolves TMDB and IMDB IDs via AniZip mappings using MAL ID", async () => {
      const context = createTestContext({
        routes: {
          "https://api.ani.zip/mappings?mal_id=52991": {
            body: { mappings: { themoviedb_id: "54321", imdb_id: "tt9876543" } },
          },
        },
      });

      const ids = await resolveIdentifiers({ id: "52991", externalIds: { mal: "52991" } }, context);
      expect(ids.tmdbId).toBe(54321);
      expect(context.requests[0]?.url).toBe("https://api.ani.zip/mappings?mal_id=52991");
    });

    it("returns empty object when no IDs can be resolved", async () => {
      const context = createTestContext();
      const ids = await resolveIdentifiers({ id: "unknown_show" }, context);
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
      const context = createTestContext({
        routes: {
          "https://api.theintrodb.org/v4/media?tmdb_id=12345&season=1&episode=1": {
            body: {
              tmdb_id: 12345,
              intro: [{ start_ms: 85500, end_ms: 175500, confidence: 0.95 }],
              credits: [{ start_ms: 1330000, end_ms: 1420000, confidence: 0.98 }],
              recap: [{ start_ms: 0, end_ms: 45000, confidence: 0.9 }],
              preview: [{ start_ms: 1420000, end_ms: 1435000, confidence: 0.85 }],
            },
          },
        },
      });

      const intervals = await provider.getSkipTimes!(
        { id: "100", externalIds: { tmdb: "12345" } },
        1,
        1440.0,
        null,
        context,
      );

      expect(intervals).toEqual([
        { startTime: 85.5, endTime: 175.5, skipType: "op", episodeLength: 1440.0 },
        { startTime: 1330.0, endTime: 1420.0, skipType: "ed", episodeLength: 1440.0 },
        { startTime: 0.0, endTime: 45.0, skipType: "recap", episodeLength: 1440.0 },
        { startTime: 1420.0, endTime: 1435.0, skipType: "preview", episodeLength: 1440.0 },
      ]);
      expect(context.requests[0]?.headers["User-Agent"]).toBe("Zenith-App/0.1.0");
    });

    it("attaches Authorization header when api_key is configured", async () => {
      const context = createTestContext({
        settings: { api_key: "test_theintrodb_token_123" },
        routes: {
          "https://api.theintrodb.org/v4/media?tmdb_id=12345&season=1&episode=2": {
            body: { tmdb_id: 12345, intro: [] },
          },
        },
      });

      await provider.getSkipTimes!(
        { id: "100", externalIds: { tmdb: "12345" } },
        2,
        null,
        null,
        context,
      );

      expect(context.requests[0]?.headers.Authorization).toBe("Bearer test_theintrodb_token_123");
    });

    it("respects season number from externalIds", async () => {
      const context = createTestContext({
        routes: {
          "https://api.theintrodb.org/v4/media?tmdb_id=12345&season=2&episode=3": {
            body: { tmdb_id: 12345, intros: [{ start_ms: 60000, end_ms: 150000 }] },
          },
        },
      });

      const intervals = await provider.getSkipTimes!(
        { id: "100", externalIds: { tmdb: "12345", season: "2" } },
        3,
        1400.0,
        null,
        context,
      );

      expect(intervals).toHaveLength(1);
      expect(intervals[0]).toMatchObject({ startTime: 60.0, endTime: 150.0 });
    });

    it("returns empty array on 404 Not Found without throwing", async () => {
      const context = createTestContext({
        onFetch: () => ({ status: 404, body: "Not Found" }),
      });

      const intervals = await provider.getSkipTimes!(
        { id: "100", externalIds: { tmdb: "999999" } },
        1,
        null,
        null,
        context,
      );

      expect(intervals).toEqual([]);
    });

    it("returns empty array when no identifiers can be resolved", async () => {
      const context = createTestContext();
      const intervals = await provider.getSkipTimes!({ id: "unresolvable" }, 1, null, null, context);
      expect(intervals).toEqual([]);
      expect(context.requests).toHaveLength(0);
    });

    it("handles network error gracefully", async () => {
      const context = createTestContext({
        onFetch: () => {
          throw new Error("Network connection reset");
        },
      });

      const intervals = await provider.getSkipTimes!(
        { id: "100", externalIds: { tmdb: "12345" } },
        1,
        null,
        null,
        context,
      );

      expect(intervals).toEqual([]);
    });
  });

  describe("test and probeStatus", () => {
    it("reports test success when endpoint responds with 200", async () => {
      const context = createTestContext({
        routes: { "https://api.theintrodb.org/v4/media?tmdb_id=1&season=1&episode=1": { status: 200, body: {} } },
      });

      const result = await provider.test!(context);
      expect(result.success).toBe(true);
      expect(result.message).toContain("TheIntroDB сервис готов к работе");
    });

    it("reports test failure when endpoint responds with 404 or 500", async () => {
      const ctx404 = createTestContext({
        onFetch: () => ({ status: 404, statusText: "Not Found", body: "" }),
      });
      const res404 = await provider.test!(ctx404);
      expect(res404.success).toBe(false);
      expect((res404 as { error?: string }).error).toContain("404");

      const ctx500 = createTestContext({
        onFetch: () => ({ status: 500, statusText: "Internal Server Error", body: "" }),
      });
      const res500 = await provider.test!(ctx500);
      expect(res500.success).toBe(false);
      expect((res500 as { error?: string }).error).toContain("HTTP error 500");
    });

    it("returns valid probe status info", async () => {
      const context = createTestContext();
      const status = await provider.probeStatus!(context);
      expect(status.status).toBe("OK");
      expect(status.isOperational).toBe(true);
    });
  });
});
