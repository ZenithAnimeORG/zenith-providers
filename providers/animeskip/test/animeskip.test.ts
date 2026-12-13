import { describe, it, expect, vi, beforeEach } from "vitest";
import providerExport, {
  mapAnimeSkipType,
  resolveAniListId,
  extractMalId,
  DEFAULT_ANIME_SKIP_CLIENT_ID,
} from "../src/index.js";
import { ProviderContext } from "@zenith-anime/sdk";

const provider = providerExport.definition;

describe("AnimeSkip Provider (TypeScript)", () => {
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
      const id = await resolveAniListId(
        { id: "100", externalIds: { anilist: "153518" } },
        mockContext
      );
      expect(id).toBe(153518);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("resolves AniList ID via AniZip mappings using MAL ID", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          mappings: {
            anilist_id: 153518,
            mal_id: 52991,
          },
        }),
      });

      const id = await resolveAniListId(
        { id: "52991", externalIds: { mal: "52991" } },
        mockContext
      );

      expect(id).toBe(153518);
      expect(mockFetch).toHaveBeenCalledWith(
        "https://api.ani.zip/mappings?mal_id=52991",
        expect.any(Object)
      );
    });

    it("returns null when AniZip mapping fails", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
      });

      const id = await resolveAniListId({ id: "999999" }, mockContext);
      expect(id).toBeNull();
    });
  });

  describe("getSkipTimes", () => {
    it("queries AnimeSkip GraphQL and parses timestamps into intervals", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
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
        }),
      });

      const intervals = await provider.getSkipTimes!(
        { id: "52991", externalIds: { anilist: "153518" } },
        1,
        1420.0,
        null,
        mockContext
      );

      expect(intervals).toHaveLength(3);
      expect(intervals[0]).toEqual({
        startTime: 10.0,
        endTime: 60.0,
        skipType: "recap",
        episodeLength: 1420.0,
      });
      expect(intervals[1]).toEqual({
        startTime: 90.0,
        endTime: 180.0,
        skipType: "op",
        episodeLength: 1420.0,
      });
      expect(intervals[2]).toEqual({
        startTime: 1300.0,
        endTime: 1390.0,
        skipType: "ed",
        episodeLength: 1420.0,
      });

      expect(mockFetch).toHaveBeenCalledWith(
        "https://api.anime-skip.com/graphql",
        expect.objectContaining({
          headers: expect.objectContaining({
            "X-Client-ID": DEFAULT_ANIME_SKIP_CLIENT_ID,
          }),
        })
      );
    });

    it("uses custom client_id from settings when provided", async () => {
      settings.client_id = "custom_test_client_id";

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            findShowsByExternalId: [],
          },
        }),
      });

      await provider.getSkipTimes!(
        { id: "100", externalIds: { anilist: "153518" } },
        1,
        1400.0,
        null,
        mockContext
      );

      expect(mockFetch).toHaveBeenCalledWith(
        "https://api.anime-skip.com/graphql",
        expect.objectContaining({
          headers: expect.objectContaining({
            "X-Client-ID": "custom_test_client_id",
          }),
        })
      );
    });

    it("returns empty array when episode is not found", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            findShowsByExternalId: [
              {
                id: "show_1",
                episodes: [{ number: "1", timestamps: [] }],
              },
            ],
          },
        }),
      });

      const intervals = await provider.getSkipTimes!(
        { id: "100", externalIds: { anilist: "153518" } },
        5, // episode 5 requested
        null,
        null,
        mockContext
      );

      expect(intervals).toEqual([]);
    });

    it("handles network failure gracefully", async () => {
      mockFetch.mockRejectedValueOnce(new Error("AnimeSkip server unreachable"));

      const intervals = await provider.getSkipTimes!(
        { id: "100", externalIds: { anilist: "153518" } },
        1,
        1400.0,
        null,
        mockContext
      );

      expect(intervals).toEqual([]);
    });
  });

  describe("test and probeStatus", () => {
    it("reports test success when GraphQL responds 200", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
      });

      const result = await provider.test!(mockContext);
      expect(result.success).toBe(true);
      expect(result.message).toContain("AnimeSkip сопоставлен");
    });

    it("reports test failure on GraphQL error", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 401,
        statusText: "Unauthorized",
      });

      const result = await provider.test!(mockContext);
      expect(result.success).toBe(false);
      expect((result as { error?: string }).error).toContain("HTTP 401");
    });

    it("returns valid probe status info", async () => {
      const status = await provider.probeStatus!(mockContext);
      expect(status.status).toBe("OK");
      expect(status.isOperational).toBe(true);
    });
  });
});
