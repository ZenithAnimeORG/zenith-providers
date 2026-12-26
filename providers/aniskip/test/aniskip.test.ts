import { describe, it, expect } from "vitest";
import { createTestContext } from "@zenith-anime/sdk/testing";
import providerExport, { extractMalId, getBaseUrl } from "../src/index.js";

const provider = providerExport.definition;

const DEFAULT_SETTINGS = {
  base_url: "https://api.aniskip.com/v2/",
};

describe("AniSkip Provider (TypeScript)", () => {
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
      const ctx = createTestContext();
      expect(await getBaseUrl(ctx)).toBe("https://api.aniskip.com/v2/");
    });

    it("appends trailing slash to custom base URL", async () => {
      const ctx = createTestContext({ settings: { base_url: "https://custom.aniskip.org/v2" } });
      expect(await getBaseUrl(ctx)).toBe("https://custom.aniskip.org/v2/");
    });
  });

  describe("getSkipTimes", () => {
    it("fetches and parses opening and ending skip intervals", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "skip-times/54856/1": {
            body: {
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
            },
          },
        },
      });

      const intervals = await provider.getSkipTimes!(
        { id: "54856", externalIds: { mal: "54856" } },
        1,
        1420.0,
        null,
        ctx,
      );

      expect(intervals).toHaveLength(2);
      expect(intervals[0]).toEqual({ startTime: 85.5, endTime: 175.5, skipType: "op", episodeLength: 1420.0 });
      expect(intervals[1]).toEqual({ startTime: 1330.0, endTime: 1420.0, skipType: "ed", episodeLength: 1420.0 });

      expect(ctx.requests).toHaveLength(1);
      const reqUrl = new URL(ctx.requests[0].url);
      expect(reqUrl.pathname).toBe("/v2/skip-times/54856/1");
      expect(reqUrl.searchParams.getAll("types[]")).toEqual(["op", "ed", "recap", "mixed-op", "mixed-ed"]);
      expect(reqUrl.searchParams.get("episodeLength")).toBe("1420");
      expect(ctx.requests[0].headers["User-Agent"]).toBe("Zenith-App/0.1.0");
    });

    it("handles legacy start/end fields and recap intervals", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "skip-times/100/2": {
            body: {
              found: true,
              results: [{ start: 10.0, end: 45.0, skipType: "recap", episodeLength: 1200.0 }],
            },
          },
        },
      });

      const intervals = await provider.getSkipTimes!({ id: "100" }, 2, null, null, ctx);
      expect(intervals).toHaveLength(1);
      expect(intervals[0]).toEqual({ startTime: 10.0, endTime: 45.0, skipType: "recap", episodeLength: 1200.0 });
    });

    it("returns empty array on 404 Not Found without throwing", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "skip-times/999999/1": {
            status: 404,
            body: { found: false, statusCode: 404, message: "Not Found" },
          },
        },
      });

      const intervals = await provider.getSkipTimes!({ id: "999999" }, 1, 1400.0, null, ctx);
      expect(intervals).toEqual([]);
    });

    it("returns empty array when MAL ID cannot be determined", async () => {
      const ctx = createTestContext({ settings: DEFAULT_SETTINGS });
      const intervals = await provider.getSkipTimes!({ id: "unknown" }, 1, null, null, ctx);
      expect(intervals).toEqual([]);
      expect(ctx.requests).toHaveLength(0);
    });

    it("handles network error gracefully and returns empty array", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        onFetch: () => {
          throw new Error("Connection timeout");
        },
      });

      const intervals = await provider.getSkipTimes!({ id: "54856" }, 1, 1420.0, null, ctx);
      expect(intervals).toEqual([]);
    });
  });

  describe("test and probeStatus", () => {
    it("reports test success when API responds with intervals", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "skip-times/54856/1": {
            body: {
              found: true,
              results: [{ interval: { startTime: 85.0, endTime: 175.0 }, skipType: "op" }],
            },
          },
        },
      });

      const result = await provider.test!(ctx);
      expect(result.success).toBe(true);
      expect(result.message).toContain("найдено интервалов: 1");
    });

    it("reports test failure when API call rejects", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        onFetch: () => {
          throw new Error("Network down");
        },
      });

      const result = await provider.test!(ctx);
      expect(result.success).toBe(false);
      if (!result.success) expect(result.error).toContain("Network down");
    });

    it("reports test failure when API returns server error", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "skip-times/54856/1": { status: 500, statusText: "Internal Server Error", body: "" },
        },
      });

      const result = await provider.test!(ctx);
      expect(result.success).toBe(false);
      if (!result.success) expect(result.error).toContain("500");
    });

    it("returns valid probe status info", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "skip-times/54856/1": { status: 404, body: { found: false } },
        },
      });

      const status = await provider.probeStatus!(ctx);
      expect(status.status).toBe("OK");
      expect(status.isOperational).toBe(true);
      expect(status.details?.baseUrl).toBe("https://api.aniskip.com/v2/");
    });
  });
});
