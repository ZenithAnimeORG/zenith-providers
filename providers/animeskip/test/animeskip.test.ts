import { describe, it, expect } from "vitest";
import { createTestContext } from "@zenith-anime/sdk/testing";
import providerExport, {
  mapAnimeSkipType,
  resolveAniListId,
  extractMalId,
  DEFAULT_ANIME_SKIP_CLIENT_ID,
} from "../src/index.js";

const provider = providerExport.definition;

describe("AnimeSkip Provider (TypeScript)", () => {
  describe("mapAnimeSkipType", () => {
    it("maps opening variations to 'op'", () => {
      expect(mapAnimeSkipType("op")).toBe("op");
      expect(mapAnimeSkipType("Opening")).toBe("op");
      expect(mapAnimeSkipType("new intro")).toBe("op");
    });

    it("maps ending variations to 'ed'", () => {
      expect(mapAnimeSkipType("ed")).toBe("ed");
      expect(mapAnimeSkipType("Ending")).toBe("ed");
      expect(mapAnimeSkipType("new credits")).toBe("ed");
    });

    it("maps recap and mixed types", () => {
      expect(mapAnimeSkipType("recap")).toBe("recap");
      expect(mapAnimeSkipType("mixed-op")).toBe("mixed-op");
      expect(mapAnimeSkipType("mixed-ed")).toBe("mixed-ed");
      expect(mapAnimeSkipType("Mixed Opening")).toBe("mixed-op");
      expect(mapAnimeSkipType("Mixed Ending")).toBe("mixed-ed");
    });

    it("returns null for unknown types", () => {
      expect(mapAnimeSkipType("canon")).toBeNull();
      expect(mapAnimeSkipType("filler")).toBeNull();
    });
  });

  describe("extractMalId", () => {
    it("extracts MAL ID from various externalIds", () => {
      expect(extractMalId({ id: "custom", externalIds: { mal: "52991" } })).toBe(52991);
      expect(extractMalId({ id: "custom", externalIds: { myanimelist: "52991" } })).toBe(52991);
      expect(extractMalId({ id: "custom", externalIds: { shikimori: "52991" } })).toBe(52991);
    });
  });

  describe("resolveAniListId", () => {
    it("uses externalIds.anilist directly when present", async () => {
      const ctx = createTestContext();
      const id = await resolveAniListId({ id: "100", externalIds: { anilist: "153518" } }, ctx);
      expect(id).toBe(153518);
      expect(ctx.requests).toHaveLength(0);
    });

    it("resolves and caches AniList ID via AniZip mappings using MAL ID", async () => {
      const ctx = createTestContext({
        routes: {
          "api.ani.zip/mappings": {
            body: { mappings: { anilist_id: 153518, mal_id: 52991 } },
          },
        },
      });

      const first = await resolveAniListId({ id: "52991", externalIds: { mal: "52991" } }, ctx);
      const second = await resolveAniListId({ id: "52991", externalIds: { mal: "52991" } }, ctx);

      expect(first).toBe(153518);
      expect(second).toBe(153518);
      expect(ctx.requests).toHaveLength(1);
      expect(ctx.requests[0].url).toBe("https://api.ani.zip/mappings?mal_id=52991");
    });

    it("returns null when AniZip mapping fails", async () => {
      const ctx = createTestContext({
        routes: { "api.ani.zip/mappings": { status: 404, body: "" } },
      });

      const id = await resolveAniListId({ id: "999999" }, ctx);
      expect(id).toBeNull();
    });
  });

  describe("getSkipTimes", () => {
    it("queries AnimeSkip GraphQL and parses timestamps into intervals", async () => {
      const ctx = createTestContext({
        routes: {
          "api.anime-skip.com/graphql": {
            body: {
              data: {
                findShowsByExternalId: [
                  {
                    id: "show_1",
                    episodes: [
                      {
                        number: "1",
                        timestamps: [
                          { at: 10.0, type: { name: "recap" } },
                          { at: 60.0, type: { name: "Canon" } },
                          { at: 90.0, type: { name: "Opening" } },
                          { at: 180.0, type: { name: "Canon" } },
                          { at: 1300.0, type: { name: "Ending" } },
                          { at: 1390.0, type: { name: "Preview" } },
                        ],
                      },
                    ],
                  },
                ],
              },
            },
          },
        },
      });

      const intervals = await provider.getSkipTimes!(
        { id: "52991", externalIds: { anilist: "153518" } },
        1,
        1420.0,
        null,
        ctx,
      );

      expect(intervals).toHaveLength(3);
      expect(intervals[0]).toEqual({ startTime: 10.0, endTime: 60.0, skipType: "recap", episodeLength: 1420.0 });
      expect(intervals[1]).toEqual({ startTime: 90.0, endTime: 180.0, skipType: "op", episodeLength: 1420.0 });
      expect(intervals[2]).toEqual({ startTime: 1300.0, endTime: 1390.0, skipType: "ed", episodeLength: 1420.0 });

      expect(ctx.requests).toHaveLength(1);
      expect(ctx.requests[0].url).toBe("https://api.anime-skip.com/graphql");
      expect(ctx.requests[0].headers["X-Client-ID"]).toBe(DEFAULT_ANIME_SKIP_CLIENT_ID);
    });

    it("uses custom client_id from settings when provided", async () => {
      const ctx = createTestContext({
        settings: { client_id: "custom_test_client_id" },
        routes: {
          "api.anime-skip.com/graphql": { body: { data: { findShowsByExternalId: [] } } },
        },
      });

      await provider.getSkipTimes!({ id: "100", externalIds: { anilist: "153518" } }, 1, 1400.0, null, ctx);
      expect(ctx.requests[0].headers["X-Client-ID"]).toBe("custom_test_client_id");
    });

    it("returns empty array when episode is not found", async () => {
      const ctx = createTestContext({
        routes: {
          "api.anime-skip.com/graphql": {
            body: {
              data: {
                findShowsByExternalId: [{ id: "show_1", episodes: [{ number: "1", timestamps: [] }] }],
              },
            },
          },
        },
      });

      const intervals = await provider.getSkipTimes!(
        { id: "100", externalIds: { anilist: "153518" } },
        5,
        null,
        null,
        ctx,
      );
      expect(intervals).toEqual([]);
    });

    it("handles network failure gracefully", async () => {
      const ctx = createTestContext({
        onFetch: () => {
          throw new Error("AnimeSkip server unreachable");
        },
      });

      const intervals = await provider.getSkipTimes!(
        { id: "100", externalIds: { anilist: "153518" } },
        1,
        1400.0,
        null,
        ctx,
      );
      expect(intervals).toEqual([]);
    });
  });

  describe("test and probeStatus", () => {
    it("reports test success when GraphQL responds 200", async () => {
      const ctx = createTestContext({
        routes: {
          "api.anime-skip.com/graphql": { body: { data: { findShowsByExternalId: [] } } },
        },
      });

      const result = await provider.test!(ctx);
      expect(result.success).toBe(true);
      expect(result.message).toContain("AnimeSkip сопоставлен");
    });

    it("reports test failure on GraphQL error", async () => {
      const ctx = createTestContext({
        routes: {
          "api.anime-skip.com/graphql": { status: 401, statusText: "Unauthorized", body: "" },
        },
      });

      const result = await provider.test!(ctx);
      expect(result.success).toBe(false);
      if (!result.success) expect(result.error).toContain("HTTP 401");
    });

    it("returns valid probe status info", async () => {
      const ctx = createTestContext({
        routes: {
          "api.anime-skip.com/graphql": { body: { data: { findShowsByExternalId: [] } } },
        },
      });

      const status = await provider.probeStatus!(ctx);
      expect(status.status).toBe("OK");
      expect(status.isOperational).toBe(true);
    });
  });
});
