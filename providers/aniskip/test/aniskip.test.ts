import { describe, it, expect, vi, beforeEach } from "vitest";
import providerExport, { extractMalId, getBaseUrl } from "../src/index.js";
import { ProviderContext } from "@zenith-anime/sdk";

const provider = providerExport.definition;

describe("AniSkip Provider (TypeScript)", () => {
  let mockFetch: any;
  let mockContext: ProviderContext;
  let settings: Record<string, string>;

  beforeEach(() => {
    settings = {
      base_url: "https://api.aniskip.com/v2/",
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

  describe("extractMalId", () => {
    it("extracts MAL ID from externalIds", () => {
      expect(extractMalId({ id: "custom_123", externalIds: { mal: "54856" } })).toBe(54856);
      expect(extractMalId({ id: "custom_123", externalIds: { myanimelist: "54856" } })).toBe(54856);
      expect(extractMalId({ id: "custom_123", externalIds: { shikimori: "54856" } })).toBe(54856);
    });

    it("extracts numeric MAL ID from id string", () => {
      expect(extractMalId({ id: "54856" })).toBe(54856);
      expect(extractMalId({ id: "shiki_54856" })).toBe(54856);
    });

    it("returns null for non-numeric ID", () => {
      expect(extractMalId({ id: "nonumeric" })).toBeNull();
      expect(extractMalId({ id: "" })).toBeNull();
    });
  });

  describe("getBaseUrl", () => {
    it("returns default URL when unset", async () => {
      settings = {};
      const url = await getBaseUrl(mockContext);
      expect(url).toBe("https://api.aniskip.com/v2/");
    });

    it("appends trailing slash to custom base URL", async () => {
      settings.base_url = "https://custom.aniskip.org/v2";
      const url = await getBaseUrl(mockContext);
      expect(url).toBe("https://custom.aniskip.org/v2/");
    });
  });

  describe("getSkipTimes", () => {
    it("fetches and parses opening and ending skip intervals", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          found: true,
          results: [
            {
              interval: { startTime: 85.5, endTime: 175.5 },
              skipType: "op",
              skipId: "op_01",
              episodeLength: 1420.0,
            },
            {
              interval: { startTime: 1330.0, endTime: 1420.0 },
              skipType: "ed",
              skipId: "ed_01",
              episodeLength: 1420.0,
            },
          ],
        }),
      });

      const intervals = await provider.getSkipTimes!(
        { id: "54856", externalIds: { mal: "54856" } },
        1,
        1420.0,
        null,
        mockContext
      );

      expect(intervals).toHaveLength(2);
      expect(intervals[0]).toEqual({
        startTime: 85.5,
        endTime: 175.5,
        skipType: "op",
        episodeLength: 1420.0,
      });
      expect(intervals[1]).toEqual({
        startTime: 1330.0,
        endTime: 1420.0,
        skipType: "ed",
        episodeLength: 1420.0,
      });

      expect(mockFetch).toHaveBeenCalledWith(
        "https://api.aniskip.com/v2/skip-times/54856/1?types[]=op&types[]=ed&types[]=recap&types[]=mixed-op&types[]=mixed-ed&episodeLength=1420",
        expect.objectContaining({
          headers: expect.objectContaining({
            "User-Agent": "Zenith-App/0.1.0",
          }),
        })
      );
    });

    it("handles legacy start/end fields and recap intervals", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          found: true,
          results: [
            {
              start: 10.0,
              end: 45.0,
              skipType: "recap",
              episodeLength: 1200.0,
            },
          ],
        }),
      });

      const intervals = await provider.getSkipTimes!(
        { id: "100" },
        2,
        null,
        null,
        mockContext
      );

      expect(intervals).toHaveLength(1);
      expect(intervals[0]).toEqual({
        startTime: 10.0,
        endTime: 45.0,
        skipType: "recap",
        episodeLength: 1200.0,
      });
    });

    it("returns empty array on 404 Not Found without throwing", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
        json: async () => ({ found: false, statusCode: 404, message: "Not Found" }),
      });

      const intervals = await provider.getSkipTimes!(
        { id: "999999" },
        1,
        1400.0,
        null,
        mockContext
      );

      expect(intervals).toEqual([]);
    });

    it("returns empty array when MAL ID cannot be determined", async () => {
      const intervals = await provider.getSkipTimes!(
        { id: "unknown" },
        1,
        null,
        null,
        mockContext
      );

      expect(intervals).toEqual([]);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("handles network error gracefully and returns empty array", async () => {
      mockFetch.mockRejectedValueOnce(new Error("Connection timeout"));

      const intervals = await provider.getSkipTimes!(
        { id: "54856" },
        1,
        1420.0,
        null,
        mockContext
      );

      expect(intervals).toEqual([]);
    });
  });

  describe("test and probeStatus", () => {
    it("reports test success when API responds with intervals", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          found: true,
          results: [
            {
              interval: { startTime: 85.0, endTime: 175.0 },
              skipType: "op",
            },
          ],
        }),
      });

      const result = await provider.test!(mockContext);
      expect(result.success).toBe(true);
      expect(result.message).toContain("найдено интервалов: 1");
    });

    it("reports test failure when API call rejects", async () => {
      mockFetch.mockRejectedValueOnce(new Error("Network down"));

      const result = await provider.test!(mockContext);
      expect(result.success).toBe(false);
      expect((result as { error?: string }).error).toContain("Network down");
    });

    it("reports test failure when API returns server error", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
      });

      const result = await provider.test!(mockContext);
      expect(result.success).toBe(false);
      expect((result as { error?: string }).error).toContain("500");
    });

    it("returns valid probe status info", async () => {
      const status = await provider.probeStatus!(mockContext);
      expect(status.status).toBe("OK");
      expect(status.isOperational).toBe(true);
      expect(status.details?.baseUrl).toBe("https://api.aniskip.com/v2/");
    });
  });
});
