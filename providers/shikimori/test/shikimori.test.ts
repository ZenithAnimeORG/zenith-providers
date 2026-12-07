import { describe, it, expect, vi, beforeEach } from "vitest";
import providerExport from "../src/index.js";
import { ProviderContext } from "@zenith/sdk";

const provider = providerExport.definition;

describe("Shikimori Provider (TypeScript)", () => {
  let mockFetch: any;
  let mockContext: ProviderContext;
  let settings: Record<string, string>;

  beforeEach(() => {
    settings = {
      base_url: "https://shikimori.io",
      access_token: "test_oauth_token",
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

  it("handles test probe and returns success message", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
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
      }),
    });

    const res = await provider.test!(mockContext);
    expect(res.success).toBe(true);
    expect(res.message).toContain("Shikimori API активен");
    expect(res.message).toContain("1");
  });

  it("probes status and reports active mirror", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ data: { animes: [{ id: "1" }] } }),
    });
    const res = await provider.probeStatus!(mockContext);
    expect(res.status).toBe("OK");
    expect(res.isOperational).toBe(true);
    expect(res.details?.mirror).toBe("https://shikimori.io");
  });

  it("executes ping action", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ data: { animes: [{ id: "1" }] } }),
    });
    const res = await provider.executeAction!("ping", mockContext);
    expect(res).toContain("Shikimori mirror reachable: https://shikimori.io");
  });

  it("searches catalog and parses GraphQL anime items", async () => {
    mockFetch.mockImplementationOnce(async (url: string, init: any) => {
      expect(url).toBe("https://shikimori.io/api/graphql");
      expect(init.method).toBe("POST");
      const body = JSON.parse(init.body);
      expect(body.query).toContain('search: "Frieren"');
      expect(body.query).toContain("page: 1");

      return {
        ok: true,
        status: 200,
        json: async () => ({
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
        }),
      };
    });

    const result = await provider.getSearch!("Frieren", 1, 20, mockContext);
    expect(result.items).toHaveLength(1);
    expect(result.hasNextPage).toBe(false);

    const item = result.items[0];
    expect(item.mediaRef.id).toBe("shikimori:52991");
    expect(item.mediaRef.externalIds?.shikimori).toBe("52991");
    expect(item.mediaRef.externalIds?.mal).toBe("52991");
    expect(item.title).toBe("Провожающая в последний путь Фрирен");
    expect(item.originalTitle).toBe("Sousou no Frieren");
    expect(item.score).toBe(9.14);
    expect(item.year).toBe(2023);
    expect(item.totalEpisodes).toBe(28);
    expect(item.posterUrl).toBe("https://shikimori.io/system/animes/original/52991.jpg");
  });

  it("fetches and parses anime details", async () => {
    mockFetch.mockImplementationOnce(async (url: string, init: any) => {
      expect(url).toBe("https://shikimori.io/api/graphql");
      const body = JSON.parse(init.body);
      expect(body.query).toContain('animes(ids: "52991")');

      return {
        ok: true,
        status: 200,
        json: async () => ({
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
        }),
      };
    });

    const details = await provider.getDetails!(
      { id: "shikimori:52991", externalIds: { shikimori: "52991" } },
      mockContext
    );

    expect(details.title).toBe("Провожающая в последний путь Фрирен");
    expect(details.originalTitle).toBe("Sousou no Frieren");
    expect(details.description).toBe("Приключения эльфийки после победы над Королём демонов.");
    expect(details.score).toBe(9.14);
    expect(details.episodesCount).toBe(28);
    expect(details.genres).toEqual(["Приключения", "Фэнтези"]);
    expect(details.studios).toEqual(["Madhouse"]);
    expect(details.status).toBe("released");
    expect(details.posterUrl).toBe("https://shikimori.io/system/animes/original/52991.jpg");
  });

  it("fetches home sections: trending, popular, latest", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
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
      }),
    });

    const sections = await provider.getHomeSections!(mockContext);
    expect(sections).toHaveLength(3);
    expect(sections[0].title).toBe("В тренде");
    expect(sections[0].items).toHaveLength(1);
    expect(sections[1].title).toBe("Популярное");
    expect(sections[1].items).toHaveLength(1);
    expect(sections[2].title).toBe("Новинки");
    expect(sections[2].items).toHaveLength(1);
  });

  it("fetches popular and latest anime via getPopular and getLatest", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          animes: [
            {
              id: "101",
              malId: "101",
              name: "Pop Anime",
              russian: "Популярное",
              score: 8.8,
              episodes: 12,
              airedOn: { year: 2023 },
              poster: { originalUrl: "/pop.jpg" },
            },
          ],
        },
      }),
    });

    const pop = await provider.getPopular!(1, 10, mockContext);
    expect(pop).toHaveLength(1);
    expect(pop[0].title).toBe("Популярное");
    expect(pop[0].score).toBe(8.8);

    const latest = await provider.getLatest!(1, 10, mockContext);
    expect(latest).toHaveLength(1);
    expect(latest[0].title).toBe("Популярное");
  });

  it("fetches related anime", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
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
      }),
    });

    const related = await provider.getRelated!(
      { id: "shikimori:52991", externalIds: { shikimori: "52991" } },
      mockContext
    );
    expect(related).toHaveLength(1);
    expect(related[0].title).toBe("Фрирен: Спецвыпуск");
  });

  it("sends episode watched update when token is present", async () => {
    let capturedBody: any;
    let capturedHeaders: any;
    mockFetch.mockImplementationOnce(async (url: string, init: any) => {
      capturedHeaders = init.headers;
      capturedBody = JSON.parse(init.body);
      return { ok: true, status: 200, text: async () => "OK" };
    });

    await provider.onEpisodeWatched!(
      { id: "shikimori:52991", externalIds: { shikimori: "52991" } },
      5,
      mockContext
    );

    expect(capturedHeaders["Authorization"]).toBe("Bearer test_oauth_token");
    expect(capturedBody).toEqual({
      user_rate: {
        target_id: 52991,
        target_type: "Anime",
        episodes: 5,
      },
    });
  });

  it("syncs user media status when token is present", async () => {
    let capturedBody: any;
    mockFetch.mockImplementationOnce(async (url: string, init: any) => {
      capturedBody = JSON.parse(init.body);
      return { ok: true, status: 200, text: async () => "OK" };
    });

    await provider.syncStatus!(
      { id: "shikimori:52991", externalIds: { shikimori: "52991" } },
      "COMPLETED",
      mockContext
    );

    expect(capturedBody).toEqual({
      user_rate: {
        target_id: 52991,
        target_type: "Anime",
        status: "completed",
      },
    });
  });

  it("fetches poster via getPoster", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          animes: [
            {
              id: "52991",
              name: "Sousou no Frieren",
              poster: { originalUrl: "https://shikimori.io/poster.jpg" },
            },
          ],
        },
      }),
    });

    const poster = await provider.getPoster!(
      { id: "shikimori:52991", externalIds: { shikimori: "52991" } },
      mockContext
    );
    expect(poster).toBe("https://shikimori.io/poster.jpg");
  });

  it("handles IPC operations via __zenith_dispatch", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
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
      }),
    });

    // Provide context mocks for global dispatcher
    (globalThis as any).__zenith_host_fetch = async (reqJson: string) => {
      const req = JSON.parse(reqJson);
      const res = await mockFetch(req.url, req);
      const body = await res.json();
      return JSON.stringify({
        statusCode: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    };
    (globalThis as any).__zenith_host_get_setting = async (key: string) => settings[key] ?? null;

    const dispatch = (globalThis as any).__zenith_dispatch;
    expect(dispatch).toBeDefined();

    const raw = await dispatch(JSON.stringify({ type: "Test" }));
    const result = JSON.parse(raw);
    expect(result.type).toBe("Success");
    expect(result.value.result.success).toBe(true);
  });

  it("sanitizes GraphQL search queries containing quotes, backslashes and newlines", async () => {
    mockFetch.mockImplementationOnce(async (url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.query).toContain('search: "Fate\\\\ \\"Zero\\" Special"');
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { animes: [] } }),
      };
    });

    const res = await provider.getSearch!('Fate\\ "Zero"\nSpecial', 1, 20, mockContext);
    expect(res.items).toHaveLength(0);
    expect(res.hasNextPage).toBe(false);
  });

  it("extracts target ID from complex prefixed IDs", async () => {
    mockFetch.mockImplementationOnce(async (url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.query).toContain('animes(ids: "52991")');
      return {
        ok: true,
        status: 200,
        json: async () => ({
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
        }),
      };
    });

    const details = await provider.getDetails!(
      { id: "shikimori:anime:52991" },
      mockContext
    );
    expect(details.title).toBe("Frieren");
  });

  it("handles test probe failures gracefully without throwing", async () => {
    mockFetch.mockRejectedValueOnce(new Error("Network connection refused"));

    const res = await provider.test!(mockContext);
    expect(res.success).toBe(false);
    expect((res as { error?: string }).error).toContain("Network connection refused");
  });

  it("supports scraping mode for search when providerMode is SCRAPING", async () => {
    settings["providerMode"] = "SCRAPING";
    const sampleHtml = `
      <div class="cc-entries">
        <article class="c-anime">
          <a class="cover" href="/animes/52991-sousou-no-frieren" title="Провожающая в последний путь Фрирен">
            <img src="/system/animes/original/52991.jpg" />
          </a>
          <span class="title">Провожающая в последний путь Фрирен</span>
        </article>
      </div>
    `;
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: async () => sampleHtml,
    });

    const res = await provider.getSearch!("Frieren", 1, 20, mockContext);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].title).toBe("Провожающая в последний путь Фрирен");
    expect(res.items[0].mediaRef.id).toBe("shikimori:52991");
  });

  it("loads character details via REST endpoint", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        id: 1,
        name: "Frieren",
        russian: "Фрирен",
        image: { original: "/system/characters/original/1.jpg" },
        animes: [{ id: 52991, name: "Sousou no Frieren", russian: "Фрирен", roles: ["Main"] }],
        seyu: [{ id: 10, name: "Atsumi Tanezaki", russian: "Ацуми Танэдзаки" }],
      }),
    });

    const res = await provider.getCharacter!(1, mockContext);
    expect(res?.name).toBe("Frieren");
    expect(res?.imageUrl).toBe("https://shikimori.io/system/characters/original/1.jpg");
    expect(res?.animes).toHaveLength(1);
    expect(res?.seiyuu).toHaveLength(1);
  });

  it("loads person details via REST endpoint", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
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
      }),
    });

    const res = await provider.getPerson!(10, mockContext);
    expect(res?.name).toBe("Atsumi Tanezaki");
    expect(res?.birthDate).toBe("27.09.1990");
    expect(res?.voiceRoles).toHaveLength(1);
  });

  it("loads manga details and related anime via REST endpoints", async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          id: 126287,
          name: "Sousou no Frieren",
          russian: "Провожающая в последний путь Фрирен",
          kind: "manga",
          status: "ongoing",
          volumes: 13,
          chapters: 130,
          score: "8.85",
          url: "/mangas/126287-sousou-no-frieren",
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [
          {
            relation: "Adaptation",
            relation_russian: "Адаптация",
            anime: { id: 52991, name: "Sousou no Frieren", russian: "Фрирен", image: { original: "/system/animes/1.jpg" } },
          },
        ],
      });

    const res = await provider.getManga!(126287, mockContext);
    expect(res?.name).toBe("Sousou no Frieren");
    expect(res?.score).toBe(8.85);
    expect(res?.externalUrl).toBe("https://shikimori.io/mangas/126287-sousou-no-frieren");
    expect(res?.relatedAnime).toHaveLength(1);
    expect(res?.relatedAnime?.[0]?.anime?.mediaRef.id).toBe("shikimori:52991");
  });

  it("exposes content policy and disables filters in SCRAPING mode", async () => {
    delete settings["providerMode"];
    const apiPolicy = await provider.getContentPolicy!(mockContext);
    expect(apiPolicy.supportsAgeRating).toBe(true);
    expect(apiPolicy.supportsAdultToggle).toBe(true);
    expect(apiPolicy.ratingTiers.map((t) => t.id)).toEqual(["g", "pg_13", "r", "r_plus"]);

    settings["providerMode"] = "SCRAPING";
    const scrapingPolicy = await provider.getContentPolicy!(mockContext);
    expect(scrapingPolicy.supportsAgeRating).toBe(false);
    expect(scrapingPolicy.supportsAdultToggle).toBe(false);
    expect(scrapingPolicy.unsupportedReason).toBeTruthy();

    const scrapingFilters = await provider.getFilters!(mockContext);
    expect(scrapingFilters[0].isAvailable).toBe(false);
    expect(scrapingFilters[0].unavailableReason).toBeTruthy();
    delete settings["providerMode"];
  });

  it("applies maxRating and allowAdult (rx) filters in GraphQL search", async () => {
    mockFetch.mockImplementationOnce(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.query).toContain('rating: "g,pg,pg_13,r,r_plus,rx"');
      expect(body.query).toContain("censored: false");
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { animes: [] } }),
      };
    });

    await provider.getSearch!("", 1, 20, mockContext, {
      maxRating: "r_plus",
      allowAdult: true,
    });

    mockFetch.mockImplementationOnce(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.query).toContain('rating: "g,pg,pg_13"');
      expect(body.query).toContain("censored: true");
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { animes: [] } }),
      };
    });

    await provider.getSearch!("", 1, 20, mockContext, {
      maxRating: "pg_13",
      allowAdult: true,
    });
  });
});
