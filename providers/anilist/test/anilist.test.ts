import { describe, it, expect } from "vitest";
import { createTestContext } from "@zenith-anime/sdk/testing";
import providerExport, {
  toAniListStatus,
  extractTargetId,
  parseMediaItem,
  parseMediaDetails,
} from "../src/index.js";

const provider = providerExport.definition;

const DEFAULT_SETTINGS = {
  access_token: "test_bearer_token",
};

describe("AniList Provider (TypeScript)", () => {
  describe("Utility & Mapping Functions", () => {
    it("maps Zenith user media statuses to AniList GraphQL enum values", () => {
      expect(toAniListStatus("WATCHING")).toBe("CURRENT");
      expect(toAniListStatus("PLANNED")).toBe("PLANNING");
      expect(toAniListStatus("COMPLETED")).toBe("COMPLETED");
      expect(toAniListStatus("DROPPED")).toBe("DROPPED");
      expect(toAniListStatus("ON_HOLD")).toBe("PAUSED");
    });

    it("extracts target ID from externalIds or mediaRef.id", () => {
      expect(extractTargetId({ id: "anilist:16498", externalIds: { anilist: "16498" } })).toBe("16498");
      expect(extractTargetId({ id: "anilist:16498" })).toBe("16498");
      expect(extractTargetId({ id: "16498" })).toBe("16498");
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
        title: { english: "Attack on Titan", romaji: "Shingeki no Kyojin" },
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
        studios: { nodes: [{ name: "WIT Studio" }] },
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
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "graphql.anilist.co": {
            body: {
              data: {
                Page: {
                  pageInfo: { hasNextPage: false },
                  media: [{ id: 16498, title: { english: "Attack on Titan" } }],
                },
              },
            },
          },
        },
      });

      const res = await provider.test!(ctx);
      expect(res.success).toBe(true);
      expect(res.message).toContain("AniList GraphQL активен");
      expect(res.message).toContain("1");
    });

    it("handles test failure gracefully", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        onFetch: () => {
          throw new Error("Network connection refused");
        },
      });

      const res = await provider.test!(ctx);
      expect(res.success).toBe(false);
      if (!res.success) expect(res.error).toContain("Network connection refused");
    });

    it("probes status", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "graphql.anilist.co": { body: { data: { Page: { media: [{ id: 1 }] } } } },
        },
      });

      const res = await provider.probeStatus!(ctx);
      expect(res.status).toBe("OK");
      expect(res.isOperational).toBe(true);
      expect(res.details?.endpoint).toBe("https://graphql.anilist.co");
    });

    it("executes ping action", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "graphql.anilist.co": { body: { data: { Page: { media: [{ id: 1 }] } } } },
        },
      });

      const res = await provider.executeAction!("ping", ctx);
      expect(res).toContain("AniList GraphQL reachable");
    });

    it("aligns getFilters options and optionLabels keys", async () => {
      const ctx = createTestContext({ locale: "en" });
      const groups = await provider.getFilters!(ctx);
      for (const filter of groups[0].filters) {
        if (filter.type === "select" && filter.optionLabels) {
          expect(Object.keys(filter.optionLabels).sort()).toEqual([...filter.options].sort());
        }
      }
    });
  });

  describe("Catalog Operations", () => {
    it("searches catalog with query keyword via GraphQL variables", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        onFetch: (url, init) => {
          expect(url).toBe("https://graphql.anilist.co");
          expect(init?.method).toBe("POST");
          const body = (init?.json ?? JSON.parse(init?.body || "{}")) as any;
          expect(body.variables).toMatchObject({ search: "Frieren", sort: ["POPULARITY_DESC"], page: 1, perPage: 20 });

          return {
            body: {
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
            },
          };
        },
      });

      const res = await provider.getSearch!("Frieren", 1, 20, ctx);
      expect(res.hasNextPage).toBe(true);
      expect(res.items).toHaveLength(1);
      expect(res.items[0].title).toBe("Frieren: Beyond Journey's End");
      expect(res.items[0].score).toBe(9.1);
    });

    it("searches catalog with empty query for trending titles", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        onFetch: (_url, init) => {
          const body = (init?.json ?? JSON.parse(init?.body || "{}")) as any;
          expect(body.variables.sort).toEqual(["TRENDING_DESC"]);
          expect(body.variables.search).toBeUndefined();

          return {
            body: {
              data: {
                Page: {
                  pageInfo: { hasNextPage: false },
                  media: [{ id: 1, title: { romaji: "Cowboy Bebop" } }],
                },
              },
            },
          };
        },
      });

      const res = await provider.getSearch!("", 1, 20, ctx);
      expect(res.items).toHaveLength(1);
      expect(res.items[0].title).toBe("Cowboy Bebop");
    });

    it("loads anime details by ID", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        onFetch: (_url, init) => {
          const body = (init?.json ?? JSON.parse(init?.body || "{}")) as any;
          expect(body.variables).toEqual({ id: 16498 });

          return {
            body: {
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
            },
          };
        },
      });

      const details = await provider.getDetails!({ id: "anilist:16498", externalIds: { anilist: "16498" } }, ctx);
      expect(details.title).toBe("Attack on Titan");
      expect(details.genres).toContain("Action");
      expect(details.studios).toContain("WIT Studio");
    });

    it("throws when details ID is missing or invalid", async () => {
      const ctx = createTestContext({ settings: DEFAULT_SETTINGS });
      await expect(provider.getDetails!({ id: "invalid" }, ctx)).rejects.toThrow("Invalid AniList media ID");
    });

    it("loads home sections (trending, popular, topRated)", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "graphql.anilist.co": {
            body: {
              data: {
                trending: { media: [{ id: 1, title: { english: "Trending Anime" } }] },
                popular: { media: [{ id: 2, title: { english: "Popular Anime" } }] },
                topRated: { media: [{ id: 3, title: { english: "Top Rated Anime" } }] },
              },
            },
          },
        },
      });

      const sections = await provider.getHomeSections!(ctx);
      expect(sections).toHaveLength(3);
      expect(sections[0].title).toBe("В тренде");
      expect(sections[0].items[0].title).toBe("Trending Anime");
      expect(sections[1].title).toBe("Популярное");
      expect(sections[1].items[0].title).toBe("Popular Anime");
      expect(sections[2].title).toBe("Высокий рейтинг");
      expect(sections[2].items[0].title).toBe("Top Rated Anime");
    });

    it("loads related anime titles", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "graphql.anilist.co": {
            body: {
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
            },
          },
        },
      });

      const related = await provider.getRelated!({ id: "anilist:16498", externalIds: { anilist: "16498" } }, ctx);
      expect(related).toHaveLength(1);
      expect(related[0].title).toBe("Attack on Titan Season 2");
    });

    it("fetches details using MAL ID when anilist ID is absent", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        onFetch: (_url, init) => {
          const body = (init?.json ?? JSON.parse(init?.body || "{}")) as any;
          expect(body.variables).toEqual({ idMal: 16498 });
          return {
            body: {
              data: {
                Media: {
                  id: 16498,
                  idMal: 16498,
                  title: { english: "Attack on Titan" },
                },
              },
            },
          };
        },
      });

      const details = await provider.getDetails!({ id: "shikimori:16498", externalIds: { mal: "16498" } }, ctx);
      expect(details.title).toBe("Attack on Titan");
    });
  });

  describe("Tracker Operations", () => {
    it("sends onEpisodeWatched mutation when token is available", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        onFetch: (_url, init) => {
          expect(init?.headers?.Authorization).toBe("Bearer test_bearer_token");
          const body = (init?.json ?? JSON.parse(init?.body || "{}")) as any;
          expect(body.variables).toEqual({ mediaId: 16498, progress: 5 });
          return { body: { data: { SaveMediaListEntry: { id: 999, progress: 5, status: "CURRENT" } } } };
        },
      });

      await provider.onEpisodeWatched!({ id: "anilist:16498", externalIds: { anilist: "16498" } }, 5, ctx);
      expect(ctx.requests).toHaveLength(1);
    });

    it("skips onEpisodeWatched if no token is configured", async () => {
      const ctx = createTestContext({ settings: { access_token: "" } });
      await provider.onEpisodeWatched!({ id: "anilist:16498", externalIds: { anilist: "16498" } }, 5, ctx);
      expect(ctx.requests).toHaveLength(0);
    });

    it("sends syncStatus mutation with mapped status", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        onFetch: (_url, init) => {
          expect(init?.headers?.Authorization).toBe("Bearer test_bearer_token");
          const body = (init?.json ?? JSON.parse(init?.body || "{}")) as any;
          expect(body.variables).toEqual({ mediaId: 16498, status: "COMPLETED" });
          return { body: { data: { SaveMediaListEntry: { id: 999, status: "COMPLETED" } } } };
        },
      });

      await provider.syncStatus!({ id: "anilist:16498", externalIds: { anilist: "16498" } }, "COMPLETED", ctx);
      expect(ctx.requests).toHaveLength(1);
    });

    it("propagates GraphQL server errors", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "graphql.anilist.co": {
            body: { errors: [{ message: "Invalid token or expired session" }] },
          },
        },
      });

      await expect(
        provider.syncStatus!({ id: "anilist:16498", externalIds: { anilist: "16498" } }, "WATCHING", ctx),
      ).rejects.toThrow("Invalid token or expired session");
    });

    it("propagates HTTP 400 errors from GraphQL endpoint", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "graphql.anilist.co": {
            status: 400,
            statusText: "Bad Request",
            body: { errors: [{ message: "Field 'foo' not found on type 'Media'" }] },
          },
        },
      });

      await expect(
        provider.getDetails!({ id: "anilist:16498", externalIds: { anilist: "16498" } }, ctx),
      ).rejects.toThrow("GraphQL HTTP 400");
    });
  });

  describe("getPoster", () => {
    it("fetches extraLarge poster by AniList ID", async () => {
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        routes: {
          "graphql.anilist.co": {
            body: {
              data: {
                Media: {
                  coverImage: {
                    extraLarge: "https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx16498-m5bTJJnTg4Er.png",
                  },
                },
              },
            },
          },
        },
      });

      const poster = await provider.getPoster!({ id: "anilist:16498", externalIds: { anilist: "16498" } }, ctx);
      expect(poster).toBe("https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx16498-m5bTJJnTg4Er.png");
    });
  });

  describe("getContentPolicy & adult filtering", () => {
    it("declares only adult toggle support without granular age ratings", async () => {
      const ctx = createTestContext({ settings: DEFAULT_SETTINGS });
      const policy = await provider.getContentPolicy!(ctx);
      expect(policy.supportsAgeRating).toBe(false);
      expect(policy.supportsAdultToggle).toBe(true);
      expect(policy.unsupportedReason).toBeTruthy();
    });

    it("sets isAdult variable to false when allowAdult is false and omits it when true", async () => {
      const seenVariables: Array<Record<string, unknown>> = [];
      const ctx = createTestContext({
        settings: DEFAULT_SETTINGS,
        onFetch: (_url, init) => {
          const body = (init?.json ?? JSON.parse(init?.body || "{}")) as any;
          seenVariables.push(body.variables);
          return { body: { data: { Page: { pageInfo: { hasNextPage: false }, media: [] } } } };
        },
      });

      await provider.getSearch!("", 1, 20, ctx, { allowAdult: "false" });
      await provider.getSearch!("", 1, 20, ctx, { allowAdult: "true" });

      expect(seenVariables[0].isAdult).toBe(false);
      expect(seenVariables[1].isAdult).toBeUndefined();
    });
  });
});
