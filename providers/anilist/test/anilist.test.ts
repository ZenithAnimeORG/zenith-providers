import { describe, it, expect, vi, beforeEach } from "vitest";
import providerExport, {
  toAniListStatus,
  extractTargetId,
  sanitizeGraphQLString,
  parseMediaItem,
  parseMediaDetails,
} from "../src/index.js";
import { ProviderContext } from "@zenith-anime/sdk";

const provider = providerExport.definition;

describe("AniList Provider (TypeScript)", () => {
  let mockFetch: any;
  let mockContext: ProviderContext;
  let settings: Record<string, string>;

  beforeEach(() => {
    settings = {
      access_token: "test_bearer_token",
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

  describe("Utility & Mapping Functions", () => {
    it("maps Zenith user media statuses to AniList GraphQL enum values", () => {
      expect(toAniListStatus("WATCHING")).toBe("CURRENT");
      expect(toAniListStatus("PLANNED")).toBe("PLANNING");
      expect(toAniListStatus("COMPLETED")).toBe("COMPLETED");
      expect(toAniListStatus("DROPPED")).toBe("DROPPED");
      expect(toAniListStatus("ON_HOLD")).toBe("PAUSED");
    });

    it("sanitizes GraphQL input strings", () => {
      expect(sanitizeGraphQLString('Attack "on" Titan\nSeason 1')).toBe(
        'Attack \\"on\\" Titan Season 1'
      );
    });

    it("extracts target ID from externalIds or mediaRef.id", () => {
      expect(
        extractTargetId({
          id: "anilist:16498",
          externalIds: { anilist: "16498" },
        })
      ).toBe("16498");

      expect(
        extractTargetId({
          id: "anilist:16498",
        })
      ).toBe("16498");

      expect(
        extractTargetId({
          id: "16498",
        })
      ).toBe("16498");
    });

    it("parses AniList media item correctly", () => {
      const parsed = parseMediaItem({
        id: 16498,
        idMal: 16498,
        title: {
          romaji: "Shingeki no Kyojin",
          english: "Attack on Titan",
          native: "進撃の巨人",
        },
        coverImage: {
          extraLarge: "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx16498.jpg",
          large: "https://s4.anilist.co/file/anilistcdn/media/anime/cover/medium/bx16498.jpg",
        },
        averageScore: 85,
        seasonYear: 2013,
        episodes: 25,
      });

      expect(parsed).not.toBeNull();
      expect(parsed?.mediaRef.id).toBe("anilist:16498");
      expect(parsed?.mediaRef.externalIds?.anilist).toBe("16498");
      expect(parsed?.mediaRef.externalIds?.mal).toBe("16498");
      expect(parsed?.title).toBe("Attack on Titan");
      expect(parsed?.originalTitle).toBe("Shingeki no Kyojin");
      expect(parsed?.score).toBe(8.5);
      expect(parsed?.year).toBe(2013);
      expect(parsed?.totalEpisodes).toBe(25);
    });

    it("parses AniList media details with studios and genres", () => {
      const details = parseMediaDetails({
        id: 16498,
        idMal: 16498,
        title: {
          english: "Attack on Titan",
          romaji: "Shingeki no Kyojin",
        },
        description: "Several hundred years ago, humans were nearly exterminated by giants.",
        coverImage: {
          extraLarge: "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx16498.jpg",
        },
        bannerImage: "https://s4.anilist.co/file/anilistcdn/media/anime/banner/16498.jpg",
        averageScore: 85,
        seasonYear: 2013,
        episodes: 25,
        status: "FINISHED",
        genres: ["Action", "Drama", "Fantasy"],
        studios: {
          nodes: [{ name: "WIT Studio" }],
        },
      });

      expect(details.title).toBe("Attack on Titan");
      expect(details.description).toContain("Several hundred years ago");
      expect(details.bannerUrl).toBe("https://s4.anilist.co/file/anilistcdn/media/anime/banner/16498.jpg");
      expect(details.genres).toEqual(["Action", "Drama", "Fantasy"]);
      expect(details.studios).toEqual(["WIT Studio"]);
      expect(details.status).toBe("FINISHED");
      expect(details.score).toBe(8.5);
    });
  });

  describe("Provider lifecycle and actions", () => {
    it("handles test probe and returns success message", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            Page: {
              pageInfo: { hasNextPage: false },
              media: [{ id: 16498, title: { english: "Attack on Titan" } }],
            },
          },
        }),
      });

      const res = await provider.test!(mockContext);
      expect(res.success).toBe(true);
      expect(res.message).toContain("AniList GraphQL активен");
      expect(res.message).toContain("1");
    });

    it("handles test failure gracefully", async () => {
      mockFetch.mockRejectedValueOnce(new Error("Network connection refused"));

      const res = await provider.test!(mockContext);
      expect(res.success).toBe(false);
      expect((res as { error?: string }).error).toContain("Network connection refused");
    });

    it("probes status", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: { Page: { media: [{ id: 1 }] } } }),
      });
      const res = await provider.probeStatus!(mockContext);
      expect(res.status).toBe("OK");
      expect(res.isOperational).toBe(true);
      expect(res.details?.endpoint).toBe("https://graphql.anilist.co");
    });

    it("executes ping action", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ data: { Page: { media: [{ id: 1 }] } } }),
      });
      const res = await provider.executeAction!("ping", mockContext);
      expect(res).toContain("AniList GraphQL reachable");
    });
  });

  describe("Catalog Operations", () => {
    it("searches catalog with query keyword", async () => {
      mockFetch.mockImplementationOnce(async (url: string, init: any) => {
        expect(url).toBe("https://graphql.anilist.co");
        expect(init.method).toBe("POST");
        const body = JSON.parse(init.body);
        expect(body.query).toContain('search: "Frieren"');
        expect(body.query).toContain("sort: POPULARITY_DESC");

        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              Page: {
                pageInfo: { hasNextPage: true },
                media: [
                  {
                    id: 154587,
                    title: { english: "Frieren: Beyond Journey's End", romaji: "Sousou no Frieren" },
                    coverImage: { extraLarge: "https://s4.anilist.co/frieren.jpg" },
                    averageScore: 91,
                    seasonYear: 2023,
                    episodes: 28,
                  },
                ],
              },
            },
          }),
        };
      });

      const res = await provider.getSearch!("Frieren", 1, 20, mockContext);
      expect(res.hasNextPage).toBe(true);
      expect(res.items).toHaveLength(1);
      expect(res.items[0].title).toBe("Frieren: Beyond Journey's End");
      expect(res.items[0].score).toBe(9.1);
    });

    it("searches catalog with empty query for trending titles", async () => {
      mockFetch.mockImplementationOnce(async (url: string, init: any) => {
        const body = JSON.parse(init.body);
        expect(body.query).toContain("sort: TRENDING_DESC");
        expect(body.query).not.toContain("search:");

        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              Page: {
                pageInfo: { hasNextPage: false },
                media: [{ id: 1, title: { romaji: "Cowboy Bebop" } }],
              },
            },
          }),
        };
      });

      const res = await provider.getSearch!("", 1, 20, mockContext);
      expect(res.items).toHaveLength(1);
      expect(res.items[0].title).toBe("Cowboy Bebop");
    });

    it("loads anime details by ID", async () => {
      mockFetch.mockImplementationOnce(async (url: string, init: any) => {
        const body = JSON.parse(init.body);
        expect(body.query).toContain("Media(id: 16498, type: ANIME)");

        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              Media: {
                id: 16498,
                title: { english: "Attack on Titan" },
                description: "Epic titan battles",
                coverImage: { extraLarge: "https://s4.anilist.co/aot.jpg" },
                averageScore: 85,
                genres: ["Action", "Fantasy"],
                studios: { nodes: [{ name: "WIT Studio" }] },
              },
            },
          }),
        };
      });

      const details = await provider.getDetails!(
        { id: "anilist:16498", externalIds: { anilist: "16498" } },
        mockContext
      );
      expect(details.title).toBe("Attack on Titan");
      expect(details.genres).toContain("Action");
      expect(details.studios).toContain("WIT Studio");
    });

    it("throws when details ID is missing or invalid", async () => {
      await expect(
        provider.getDetails!({ id: "invalid" }, mockContext)
      ).rejects.toThrow("Invalid AniList media ID");
    });

    it("loads home sections (trending, popular, topRated)", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            trending: { media: [{ id: 1, title: { english: "Trending Anime" } }] },
            popular: { media: [{ id: 2, title: { english: "Popular Anime" } }] },
            topRated: { media: [{ id: 3, title: { english: "Top Rated Anime" } }] },
          },
        }),
      });

      const sections = await provider.getHomeSections!(mockContext);
      expect(sections).toHaveLength(3);
      expect(sections[0].title).toBe("В тренде");
      expect(sections[0].items[0].title).toBe("Trending Anime");
      expect(sections[1].title).toBe("Популярное");
      expect(sections[2].title).toBe("Высокий рейтинг");
    });

    it("loads related anime titles", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            Media: {
              relations: {
                edges: [
                  {
                    relationType: "SEQUEL",
                    node: { id: 2, title: { english: "Attack on Titan Season 2" } },
                  },
                ],
              },
            },
          },
        }),
      });

      const related = await provider.getRelated!(
        { id: "anilist:16498", externalIds: { anilist: "16498" } },
        mockContext
      );
      expect(related).toHaveLength(1);
      expect(related[0].title).toBe("Attack on Titan Season 2");
    });
  });

  describe("Tracker Operations", () => {
    it("sends onEpisodeWatched mutation when token is available", async () => {
      mockFetch.mockImplementationOnce(async (url: string, init: any) => {
        expect(init.headers["Authorization"]).toBe("Bearer test_bearer_token");
        const body = JSON.parse(init.body);
        expect(body.query).toContain("SaveMediaListEntry(mediaId: 16498, progress: 5)");

        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              SaveMediaListEntry: { id: 999, progress: 5, status: "CURRENT" },
            },
          }),
        };
      });

      await provider.onEpisodeWatched!(
        { id: "anilist:16498", externalIds: { anilist: "16498" } },
        5,
        mockContext
      );
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("skips onEpisodeWatched if no token is configured", async () => {
      settings.access_token = "";
      await provider.onEpisodeWatched!(
        { id: "anilist:16498", externalIds: { anilist: "16498" } },
        5,
        mockContext
      );
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("sends syncStatus mutation with mapped status", async () => {
      mockFetch.mockImplementationOnce(async (url: string, init: any) => {
        expect(init.headers["Authorization"]).toBe("Bearer test_bearer_token");
        const body = JSON.parse(init.body);
        expect(body.query).toContain("SaveMediaListEntry(mediaId: 16498, status: COMPLETED)");

        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              SaveMediaListEntry: { id: 999, status: "COMPLETED" },
            },
          }),
        };
      });

      await provider.syncStatus!(
        { id: "anilist:16498", externalIds: { anilist: "16498" } },
        "COMPLETED",
        mockContext
      );
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("propagates GraphQL server errors", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          errors: [{ message: "Invalid token or expired session" }],
        }),
      });

      await expect(
        provider.syncStatus!(
          { id: "anilist:16498", externalIds: { anilist: "16498" } },
          "WATCHING",
          mockContext
        )
      ).rejects.toThrow("AniList GraphQL error");
    });

    it("propagates GraphQL error message even when HTTP status is 400", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
        statusText: "Bad Request",
        json: async () => ({
          errors: [{ message: "Field 'foo' not found on type 'Media'" }],
        }),
      });

      await expect(
        provider.getDetails!(
          { id: "anilist:16498", externalIds: { anilist: "16498" } },
          mockContext
        )
      ).rejects.toThrow("Field 'foo' not found on type 'Media'");
    });

    it("fetches details using MAL ID when anilist ID is absent", async () => {
      mockFetch.mockImplementationOnce(async (url: string, init: any) => {
        const body = JSON.parse(init.body);
        expect(body.query).toContain("Media(idMal: 16498, type: ANIME)");
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              Media: {
                id: 16498,
                idMal: 16498,
                title: { english: "Attack on Titan" },
              },
            },
          }),
        };
      });

      const details = await provider.getDetails!(
        { id: "shikimori:16498", externalIds: { mal: "16498" } },
        mockContext
      );
      expect(details.title).toBe("Attack on Titan");
    });

    it("fetches popular and latest catalog items", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            Page: {
              media: [{ id: 101, title: { english: "Popular Anime" } }],
            },
          },
        }),
      });

      const popular = await provider.getPopular!(1, 20, mockContext);
      expect(popular).toHaveLength(1);
      expect(popular[0].title).toBe("Popular Anime");

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            Page: {
              media: [{ id: 102, title: { english: "Latest Anime" } }],
            },
          },
        }),
      });

      const latest = await provider.getLatest!(1, 20, mockContext);
      expect(latest).toHaveLength(1);
      expect(latest[0].title).toBe("Latest Anime");
    });

    it("gets and updates user media tracking status", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            Media: {
              mediaListEntry: { status: "CURRENT" },
            },
          },
        }),
      });

      const status = await provider.getUserMediaStatus!(
        { id: "anilist:16498", externalIds: { anilist: "16498" } },
        mockContext
      );
      expect(status).toBe("WATCHING");

      mockFetch.mockImplementationOnce(async (url: string, init: any) => {
        const body = JSON.parse(init.body);
        expect(body.query).toContain("SaveMediaListEntry(mediaId: 16498, status: COMPLETED, progress: 25)");
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              SaveMediaListEntry: { id: 1, status: "COMPLETED", progress: 25 },
            },
          }),
        };
      });

      await provider.updateUserMediaStatus!(
        { id: "anilist:16498", externalIds: { anilist: "16498" } },
        "COMPLETED",
        25,
        mockContext
      );
      expect(mockFetch).toHaveBeenCalled();
    });
  });

  describe("getPoster", () => {
    it("fetches extraLarge poster by AniList ID", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            Media: {
              coverImage: {
                extraLarge: "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx16498-m5bTJJnTg4Er.png",
              },
            },
          },
        }),
      });

      const poster = await provider.getPoster!(
        { id: "anilist:16498", externalIds: { anilist: "16498" } },
        mockContext
      );

      expect(poster).toBe("https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx16498-m5bTJJnTg4Er.png");
    });
  });

  describe("getContentPolicy & adult filtering", () => {
    it("declares only adult toggle support without granular age ratings", async () => {
      const policy = await provider.getContentPolicy!(mockContext);
      expect(policy.supportsAgeRating).toBe(false);
      expect(policy.supportsAdultToggle).toBe(true);
      expect(policy.unsupportedReason).toBeTruthy();
    });

    it("adds isAdult: false when allowAdult is false and omits it when true", async () => {
      mockFetch.mockImplementationOnce(async (_url: string, init: any) => {
        const body = JSON.parse(init.body);
        expect(body.query).toContain("isAdult: false");
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: { Page: { pageInfo: { hasNextPage: false }, media: [] } } }),
        };
      });

      await provider.getSearch!("", 1, 20, mockContext, { allowAdult: false });

      mockFetch.mockImplementationOnce(async (_url: string, init: any) => {
        const body = JSON.parse(init.body);
        expect(body.query).not.toContain("isAdult: false");
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: { Page: { pageInfo: { hasNextPage: false }, media: [] } } }),
        };
      });

      await provider.getSearch!("", 1, 20, mockContext, { allowAdult: true });
    });
  });
});
