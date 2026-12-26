import { describe, it, expect } from "vitest";
import { createTestContext, dispatchOperation } from "@zenith-anime/sdk/testing";
import providerExport from "../src/index.js";

const provider = providerExport.definition;

const BASE_SETTINGS = {
  base_url: "https://shikimori.io",
  access_token: "test_oauth_token",
};

describe("Shikimori Provider", () => {
  it("handles test probe and returns success message", async () => {
    const context = createTestContext({
      settings: BASE_SETTINGS,
      routes: {
        "https://shikimori.io/api/graphql": {
          body: {
            data: {
              animes: [
                {
                  id: "42897",
                  malId: "42897",
                  name: "Horimiya",
                  russian: "Хоримия",
                  score: 8.2,
                  episodes: 13,
                  airedOn: { year: 2021 },
                  poster: { originalUrl: "/system/animes/original/42897.jpg" },
                },
              ],
            },
          },
        },
      },
    });

    const res = await provider.test!(context);
    expect(res.success).toBe(true);
    expect(res.message).toContain("Shikimori API активен");
    expect(res.message).toContain("1");
  });

  it("probes status and reports active mirror", async () => {
    const context = createTestContext({
      settings: BASE_SETTINGS,
      routes: {
        "https://shikimori.io/api/graphql": { body: { data: { animes: [{ id: "1" }] } } },
      },
    });

    const res = await provider.probeStatus!(context);
    expect(res.status).toBe("OK");
    expect(res.isOperational).toBe(true);
    expect(res.details?.mirror).toBe("https://shikimori.io");
  });

  it("executes ping action", async () => {
    const context = createTestContext({
      settings: BASE_SETTINGS,
      routes: {
        "https://shikimori.io/api/graphql": { body: { data: { animes: [{ id: "1" }] } } },
      },
    });

    const res = await provider.executeAction!("ping", context);
    expect(res).toContain("Shikimori mirror reachable: https://shikimori.io");
  });

  it("searches catalog and parses GraphQL anime items", async () => {
    const context = createTestContext({
      settings: BASE_SETTINGS,
      onFetch: (url, init) => {
        expect(url).toBe("https://shikimori.io/api/graphql");
        expect(init?.method).toBe("POST");
        const body = init?.json as { query: string };
        expect(body.query).toContain('search: "Frieren"');
        expect(body.query).toContain("page: 1");

        return {
          body: {
            data: {
              animes: [
                {
                  id: "52991",
                  malId: "52991",
                  name: "Sousou no Frieren",
                  russian: "Провожающая в последний путь Фрирен",
                  score: 9.14,
                  episodes: 28,
                  airedOn: { year: 2023 },
                  poster: { originalUrl: "https://shikimori.io/system/animes/original/52991.jpg" },
                },
              ],
            },
          },
        };
      },
    });

    const result = await provider.getSearch!("Frieren", 1, 20, context);
    expect(result.items).toHaveLength(1);
    expect(result.hasNextPage).toBe(false);

    expect(result.items[0]).toMatchObject({
      mediaRef: {
        id: "shikimori:52991",
        externalIds: { shikimori: "52991", mal: "52991" },
      },
      title: "Провожающая в последний путь Фрирен",
      originalTitle: "Sousou no Frieren",
      score: 9.14,
      year: 2023,
      totalEpisodes: 28,
      posterUrl: "https://shikimori.io/system/animes/original/52991.jpg",
    });
  });

  it("fetches and parses anime details", async () => {
    const context = createTestContext({
      settings: BASE_SETTINGS,
      onFetch: (url, init) => {
        expect(url).toBe("https://shikimori.io/api/graphql");
        const body = init?.json as { query: string };
        expect(body.query).toContain('animes(ids: "52991")');

        return {
          body: {
            data: {
              animes: [
                {
                  id: "52991",
                  malId: "52991",
                  name: "Sousou no Frieren",
                  russian: "Провожающая в последний путь Фрирен",
                  kind: "tv",
                  status: "released",
                  score: 9.14,
                  episodes: 28,
                  episodesAired: 28,
                  description: "Приключения эльфийки после победы над Королём демонов.",
                  poster: { originalUrl: "/system/animes/original/52991.jpg" },
                  genres: [
                    { name: "Adventure", russian: "Приключения" },
                    { name: "Fantasy", russian: "Фэнтези" },
                  ],
                  studios: [{ name: "Madhouse" }],
                },
              ],
            },
          },
        };
      },
    });

    const details = await provider.getDetails!(
      { id: "shikimori:52991", externalIds: { shikimori: "52991" } },
      context,
    );

    expect(details).toMatchObject({
      title: "Провожающая в последний путь Фрирен",
      originalTitle: "Sousou no Frieren",
      description: "Приключения эльфийки после победы над Королём демонов.",
      score: 9.14,
      episodesCount: 28,
      genres: ["Приключения", "Фэнтези"],
      studios: ["Madhouse"],
      status: "released",
      posterUrl: "https://shikimori.io/system/animes/original/52991.jpg",
    });
  });

  it("fetches home sections: trending, popular, latest", async () => {
    const context = createTestContext({
      settings: BASE_SETTINGS,
      routes: {
        "https://shikimori.io/api/graphql": {
          body: {
            data: {
              trending: [
                { id: "1", name: "Trending 1", russian: "Тренд 1", score: 8.5, poster: { originalUrl: "/1.jpg" } },
              ],
              popular: [
                { id: "2", name: "Popular 1", russian: "Популярное 1", score: 9.0, poster: { originalUrl: "/2.jpg" } },
              ],
              latest: [
                { id: "3", name: "Latest 1", russian: "Новинка 1", score: 7.8, poster: { originalUrl: "/3.jpg" } },
              ],
            },
          },
        },
      },
    });

    const sections = await provider.getHomeSections!(context);
    expect(sections).toHaveLength(3);
    expect(sections.map((s) => s.title)).toEqual(["В тренде", "Популярное", "Новинки"]);
    expect(sections.every((s) => s.items.length === 1)).toBe(true);
  });

  it("fetches related anime", async () => {
    const context = createTestContext({
      settings: BASE_SETTINGS,
      routes: {
        "https://shikimori.io/api/graphql": {
          body: {
            data: {
              animes: [
                {
                  related: [
                    {
                      anime: {
                        id: "52992",
                        name: "Frieren Special",
                        russian: "Фрирен: Спецвыпуск",
                        score: 8.0,
                        poster: { originalUrl: "/special.jpg" },
                      },
                    },
                  ],
                },
              ],
            },
          },
        },
      },
    });

    const related = await provider.getRelated!(
      { id: "shikimori:52991", externalIds: { shikimori: "52991" } },
      context,
    );
    expect(related).toHaveLength(1);
    expect(related[0].title).toBe("Фрирен: Спецвыпуск");
  });

  it("sends episode watched update when token is present", async () => {
    const context = createTestContext({
      settings: BASE_SETTINGS,
      routes: { "https://shikimori.io/api/v2/user_rates": { status: 200, body: "OK" } },
    });

    await provider.onEpisodeWatched!(
      { id: "shikimori:52991", externalIds: { shikimori: "52991" } },
      5,
      context,
    );

    expect(context.requests[0]?.headers.Authorization).toBe("Bearer test_oauth_token");
    expect(JSON.parse(context.requests[0]?.body ?? "{}")).toEqual({
      user_rate: {
        target_id: 52991,
        target_type: "Anime",
        episodes: 5,
      },
    });
  });

  it("syncs user media status when token is present", async () => {
    const context = createTestContext({
      settings: BASE_SETTINGS,
      routes: { "https://shikimori.io/api/v2/user_rates": { status: 200, body: "OK" } },
    });

    await provider.syncStatus!(
      { id: "shikimori:52991", externalIds: { shikimori: "52991" } },
      "COMPLETED",
      context,
    );

    expect(JSON.parse(context.requests[0]?.body ?? "{}")).toEqual({
      user_rate: {
        target_id: 52991,
        target_type: "Anime",
        status: "completed",
      },
    });
  });

  it("fetches poster via getPoster", async () => {
    const context = createTestContext({
      settings: BASE_SETTINGS,
      routes: {
        "https://shikimori.io/api/graphql": {
          body: {
            data: {
              animes: [
                {
                  id: "52991",
                  name: "Sousou no Frieren",
                  poster: { originalUrl: "https://shikimori.io/poster.jpg" },
                },
              ],
            },
          },
        },
      },
    });

    const poster = await provider.getPoster!(
      { id: "shikimori:52991", externalIds: { shikimori: "52991" } },
      context,
    );
    expect(poster).toBe("https://shikimori.io/poster.jpg");
  });

  it("handles IPC operations via dispatchOperation without leaking global mocks", async () => {
    const result = await dispatchOperation(
      { kind: "Test" },
      {
        settings: BASE_SETTINGS,
        routes: {
          "https://shikimori.io/api/graphql": {
            body: {
              data: {
                animes: [
                  {
                    id: "42897",
                    name: "Horimiya",
                    russian: "Хоримия",
                    poster: { originalUrl: "/horimiya.jpg" },
                  },
                ],
              },
            },
          },
        },
      },
    );

    expect(result.kind).toBe("Success");
    expect((result as any).value?.result?.kind).toBe("Success");
  });

  it("sanitizes GraphQL search queries containing quotes, backslashes and newlines", async () => {
    const context = createTestContext({
      settings: BASE_SETTINGS,
      onFetch: (_url, init) => {
        const body = init?.json as { query: string };
        expect(body.query).toContain('search: "Fate\\\\ \\"Zero\\" Special"');
        return { body: { data: { animes: [] } } };
      },
    });

    const res = await provider.getSearch!('Fate\\ "Zero"\nSpecial', 1, 20, context);
    expect(res.items).toHaveLength(0);
    expect(res.hasNextPage).toBe(false);
  });

  it("extracts target ID from complex prefixed IDs", async () => {
    const context = createTestContext({
      settings: BASE_SETTINGS,
      onFetch: (_url, init) => {
        const body = init?.json as { query: string };
        expect(body.query).toContain('animes(ids: "52991")');
        return {
          body: {
            data: {
              animes: [
                {
                  id: "52991",
                  name: "Frieren",
                  score: 9.0,
                  poster: { originalUrl: "/poster.jpg" },
                },
              ],
            },
          },
        };
      },
    });

    const details = await provider.getDetails!({ id: "shikimori:anime:52991" }, context);
    expect(details.title).toBe("Frieren");
  });

  it("handles test probe failures gracefully without throwing", async () => {
    const context = createTestContext({
      settings: BASE_SETTINGS,
      onFetch: () => {
        throw new Error("Network connection refused");
      },
    });

    const res = await provider.test!(context);
    expect(res.success).toBe(false);
    expect((res as { error?: string }).error).toContain("Network connection refused");
  });

  it("loads character details via REST endpoint", async () => {
    const context = createTestContext({
      settings: BASE_SETTINGS,
      routes: {
        "https://shikimori.io/api/characters/1": {
          body: {
            id: 1,
            name: "Frieren",
            russian: "Фрирен",
            image: { original: "/system/characters/original/1.jpg" },
            animes: [{ id: 52991, name: "Sousou no Frieren", russian: "Фрирен", roles: ["Main"] }],
            seyu: [{ id: 10, name: "Atsumi Tanezaki", russian: "Ацуми Танэдзаки" }],
          },
        },
      },
    });

    const res = await provider.getCharacter!("1", context);
    expect(res?.name).toBe("Frieren");
    expect(res?.imageUrl).toBe("https://shikimori.io/system/characters/original/1.jpg");
    expect(res?.animes).toHaveLength(1);
    expect(res?.seiyuu).toHaveLength(1);
  });

  it("loads person details via REST endpoint", async () => {
    const context = createTestContext({
      settings: BASE_SETTINGS,
      routes: {
        "https://shikimori.io/api/people/10": {
          body: {
            id: 10,
            name: "Atsumi Tanezaki",
            job_title: "Voice Actor",
            birth_on: { year: 1990, month: 9, day: 27 },
            roles: [
              {
                characters: [{ id: 1, name: "Frieren" }],
                animes: [{ id: 52991, name: "Sousou no Frieren" }],
              },
            ],
            works: [],
          },
        },
      },
    });

    const res = await provider.getPerson!("10", context);
    expect(res?.name).toBe("Atsumi Tanezaki");
    expect(res?.birthDate).toBe("27.09.1990");
    expect(res?.voiceRoles).toHaveLength(1);
  });

  it("loads manga details and related anime via REST endpoints", async () => {
    const context = createTestContext({
      settings: BASE_SETTINGS,
      routes: {
        "https://shikimori.io/api/mangas/126287": {
          body: {
            id: 126287,
            name: "Sousou no Frieren",
            russian: "Провожающая в последний путь Фрирен",
            kind: "manga",
            status: "ongoing",
            volumes: 13,
            chapters: 130,
            score: "8.85",
            url: "/mangas/126287-sousou-no-frieren",
          },
        },
        "https://shikimori.io/api/mangas/126287/related": {
          body: [
            {
              relation: "Adaptation",
              relation_russian: "Адаптация",
              anime: { id: 52991, name: "Sousou no Frieren", russian: "Фрирен", image: { original: "/system/animes/1.jpg" } },
            },
          ],
        },
      },
    });

    const res = await provider.getManga!("126287", context);
    expect(res?.name).toBe("Sousou no Frieren");
    expect(res?.score).toBe(8.85);
    expect(res?.externalUrl).toBe("https://shikimori.io/mangas/126287-sousou-no-frieren");
    expect(res?.relatedAnime).toHaveLength(1);
    expect(res?.relatedAnime?.[0]?.anime?.mediaRef.id).toBe("shikimori:52991");
  });

  it("exposes content policy and catalog filters", async () => {
    const context = createTestContext({ settings: BASE_SETTINGS });
    const apiPolicy = await provider.getContentPolicy!(context);
    expect(apiPolicy.supportsAgeRating).toBe(true);
    expect(apiPolicy.supportsAdultToggle).toBe(true);
    expect(apiPolicy.ratingTiers.map((t) => t.id)).toEqual(["g", "pg_13", "r", "r_plus"]);

    const filters = await provider.getFilters!(context);
    expect(filters[0].isAvailable).toBe(true);
  });

  it("applies maxRating and allowAdult (rx) filters in GraphQL search", async () => {
    const capturedQueries: string[] = [];
    const context = createTestContext({
      settings: BASE_SETTINGS,
      onFetch: (_url, init) => {
        capturedQueries.push((init?.json as { query: string }).query);
        return { body: { data: { animes: [] } } };
      },
    });

    await provider.getSearch!("", 1, 20, context, { maxRating: "r_plus", allowAdult: "true" });
    await provider.getSearch!("", 1, 20, context, { maxRating: "pg_13", allowAdult: "true" });

    expect(capturedQueries[0]).toContain('rating: "g,pg,pg_13,r,r_plus,rx"');
    expect(capturedQueries[0]).toContain("censored: false");
    expect(capturedQueries[1]).toContain('rating: "g,pg,pg_13"');
    expect(capturedQueries[1]).toContain("censored: true");
  });
});
