import { describe, it, expect, vi, beforeEach } from "vitest";
import providerExport, {
  BASIC_AUTH_HEADER,
  cleanForSearch,
  scoreCandidate,
  classifyTranslationType,
  detectLanguage,
  parsePlaylistToSources,
} from "../src/index.js";
import { ProviderContext } from "@zenith/sdk/broker";

const provider = providerExport.definition;

describe("Lift Provider (TypeScript)", () => {
  let mockFetch: any;
  let mockContext: ProviderContext;
  let settings: Record<string, string>;

  beforeEach(() => {
    settings = {
      base_url: "https://api.liftw.ws/",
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

  describe("Utility & Matching Functions", () => {
    it("cleans search queries", () => {
      expect(cleanForSearch('Sousou no Frieren: (TV) - "2023"')).toBe(
        "Sousou no Frieren TV 2023"
      );
    });

    it("scores search candidates", () => {
      const candidate1 = { name: "Хоримия: Кусочек", origin_name: "Horimiya: Piece" };
      const candidate2 = { name: "Другое аниме", origin_name: "Other Anime" };

      expect(scoreCandidate("Horimiya: Piece", candidate1)).toBeGreaterThan(
        scoreCandidate("Horimiya: Piece", candidate2)
      );
      expect(scoreCandidate("Horimiya", null)).toBe(0);
      expect(scoreCandidate("Horimiya", undefined)).toBe(0);
    });

    it("classifies translation types", () => {
      expect(classifyTranslationType("Дубляж")).toBe("DUB");
      expect(classifyTranslationType("English Sub")).toBe("SUB");
      expect(classifyTranslationType("AniLibria")).toBe("VO");
    });

    it("detects subtitle languages", () => {
      expect(detectLanguage("Русские (Full)")).toBe("ru");
      expect(detectLanguage("English Subtitles")).toBe("en");
      expect(detectLanguage("Japanese")).toBe("ja");
    });
  });

  describe("Playlist Parsing", () => {
    it("parses episodic playlist with multiple audio tracks", () => {
      const playlist = {
        title: "Horimiya",
        seasons: [
          {
            season: 1,
            episodes: [
              {
                episode: "2",
                streams: { hls: "https://cdn.lift.ws/ep2.m3u8" },
                audio: { names: ["Дубляж", "AniLibria"] },
              },
              {
                episode: "1",
                streams: { hls: "https://cdn.lift.ws/ep1.m3u8" },
                audio: { names: ["Дубляж", "AniLibria"] },
              },
            ],
          },
        ],
      };

      const sources = parsePlaylistToSources(playlist, 1);
      expect(sources).toHaveLength(2);

      const dub = sources.find((s) => s.translationName === "Дубляж");
      expect(dub).toBeDefined();
      expect(dub?.translationType).toBe("DUB");
      expect(dub?.episodes).toHaveLength(2);
      expect(dub?.episodes[0].number).toBe(1);
      expect(dub?.episodes[1].number).toBe(2);

      const anilibria = sources.find((s) => s.translationName === "AniLibria");
      expect(anilibria).toBeDefined();
      expect(anilibria?.translationType).toBe("VO");
    });

    it("parses movie playlist at root level", () => {
      const playlist = {
        title: "Kimi no Na wa",
        streams: { hls: "https://cdn.lift.ws/movie.m3u8" },
        audio: { names: ["Дубляж"] },
      };

      const sources = parsePlaylistToSources(playlist);
      expect(sources).toHaveLength(1);
      expect(sources[0].translationName).toBe("Дубляж");
      expect(sources[0].episodes).toHaveLength(1);
      expect(sources[0].episodes[0].url).toBe("https://cdn.lift.ws/movie.m3u8");
    });

    it("preserves episode 0 in episodic playlist", () => {
      const playlist = {
        title: "Prologue Series",
        seasons: [
          {
            season: 1,
            episodes: [
              {
                episode: 0,
                streams: { hls: "https://cdn.lift.ws/ep0.m3u8" },
                audio: { names: ["Дубляж"] },
              },
            ],
          },
        ],
      };

      const sources = parsePlaylistToSources(playlist, 1);
      expect(sources).toHaveLength(1);
      expect(sources[0].episodes).toHaveLength(1);
      expect(sources[0].episodes[0].number).toBe(0);
    });
  });

  describe("Provider lifecycle and actions", () => {
    it("handles test probe and returns success message", async () => {
      mockFetch.mockImplementationOnce(async (url: string, init: any) => {
        expect(init.headers["Authorization"]).toBe(BASIC_AUTH_HEADER);
        return {
          ok: true,
          status: 200,
          json: async () => ({ items: [{ id: 101, name: "Horimiya" }] }),
        };
      });

      const res = await provider.test!(mockContext);
      expect(res.success).toBe(true);
      expect(res.message).toContain("Lift API активен");
      expect(res.message).toContain("1");
    });

    it("handles test failure gracefully", async () => {
      mockFetch.mockRejectedValue(new Error("Lift host unreachable"));

      const res = await provider.test!(mockContext);
      expect(res.success).toBe(false);
      expect(res.error).toContain("Lift host unreachable");
    });

    it("probes status and reports active mirror", async () => {
      const res = await provider.probeStatus!(mockContext);
      expect(res.status).toBe("OK");
      expect(res.isOperational).toBe(true);
      expect(res.details?.mirror).toBe("https://api.liftw.ws/");
    });

    it("executes ping action", async () => {
      const res = await provider.executeAction!("ping", mockContext);
      expect(res).toContain("Lift mirror reachable: https://api.liftw.ws/");
    });
  });

  describe("Media Source Operations", () => {
    it("searches and returns video sources for title", async () => {
      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("/search")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              items: [
                { id: 42, name: "Хоримия", origin_name: "Horimiya" },
              ],
            }),
          };
        }
        if (url.includes("/playlist")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              title: "Horimiya",
              seasons: [
                {
                  season: 1,
                  episodes: [
                    {
                      episode: "1",
                      streams: { hls: "https://cdn.lift.ws/ep1.m3u8" },
                      audio: { names: ["AniLibria"] },
                    },
                  ],
                },
              ],
            }),
          };
        }
        return { ok: false, status: 404 };
      });

      const sources = await provider.getSources!(
        { id: "lift:42", title: "Horimiya" },
        mockContext
      );

      expect(sources).toHaveLength(1);
      expect(sources[0].translationName).toBe("AniLibria");
      expect(sources[0].episodes[0].url).toBe("https://cdn.lift.ws/ep1.m3u8");
    });

    it("resolves episode with HLS flag and headers", async () => {
      const episode = {
        number: 1,
        url: "https://cdn.lift.ws/master.m3u8",
      };

      const streams = await provider.resolveEpisode!(episode, mockContext);
      expect(streams).toHaveLength(1);
      expect(streams[0].url).toBe("https://cdn.lift.ws/master.m3u8");
      expect(streams[0].isHls).toBe(true);
      expect(streams[0].headers?.Authorization).toBe(BASIC_AUTH_HEADER);
    });
  });

  describe("Subtitles Operations", () => {
    it("searches and extracts subtitles for title and episode", async () => {
      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("/search")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              items: [{ id: 42, name: "Horimiya" }],
            }),
          };
        }
        if (url.includes("/playlist")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              seasons: [
                {
                  season: 1,
                  episodes: [
                    {
                      episode: "1",
                      cc: [
                        { url: "https://subs.lift.ws/ep1_ru.ass", name: "Русские" },
                        { url: "https://subs.lift.ws/ep1_en.vtt", name: "English" },
                      ],
                    },
                  ],
                },
              ],
            }),
          };
        }
        return { ok: false, status: 404 };
      });

      const subs = await provider.searchSubtitles!(
        "Horimiya",
        "ru,en",
        1,
        1,
        mockContext
      );

      expect(subs).toHaveLength(2);
      expect(subs[0].language).toBe("ru");
      expect(subs[0].directUrl).toBe("https://subs.lift.ws/ep1_ru.ass");
      expect(subs[1].language).toBe("en");

      const link = await provider.getSubtitleDownloadLink!(subs[0].fileId, mockContext);
      expect(link).toBe("https://subs.lift.ws/ep1_ru.ass");
    });

    it("matches episode 0 subtitles correctly", async () => {
      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("/search")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              items: [{ id: 42, name: "Horimiya" }],
            }),
          };
        }
        if (url.includes("/playlist")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              seasons: [
                {
                  season: 1,
                  episodes: [
                    {
                      episode: 0,
                      cc: [{ url: "https://subs.lift.ws/ep0_ru.ass", name: "Русские" }],
                    },
                    {
                      episode: 1,
                      cc: [{ url: "https://subs.lift.ws/ep1_ru.ass", name: "Русские" }],
                    },
                  ],
                },
              ],
            }),
          };
        }
        return { ok: false, status: 404 };
      });

      const subs = await provider.searchSubtitles!(
        "Horimiya",
        "ru",
        0,
        1,
        mockContext
      );

      expect(subs).toHaveLength(1);
      expect(subs[0].directUrl).toBe("https://subs.lift.ws/ep0_ru.ass");
    });

    it("falls back to candidate mirror on primary failure", async () => {
      let callCount = 0;
      mockFetch.mockImplementation(async (url: string) => {
        callCount++;
        if (url.startsWith("https://api.liftw.ws/")) {
          throw new Error("Primary mirror down");
        }
        if (url.startsWith("https://api.embandr.ws/")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ items: [] }),
          };
        }
        return { ok: false, status: 404 };
      });

      const res = await provider.getSources!(
        { id: "lift:1", title: "Horimiya" },
        mockContext
      );
      expect(res).toEqual([]);
      expect(callCount).toBeGreaterThanOrEqual(2);
    });
  });

  describe("Poster Source Operations", () => {
    it("fetches poster from search candidate or playlist", async () => {
      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("/search")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              items: [
                {
                  id: 42,
                  name: "Хоримия",
                  origin_name: "Horimiya",
                  poster: "https://cdn.lift.ws/posters/horimiya.jpg",
                },
              ],
            }),
          };
        }
        return { ok: false, status: 404 };
      });

      const poster = await provider.getPoster!(
        { id: "lift:42", title: "Horimiya" },
        mockContext
      );

      expect(poster).toBe("https://cdn.lift.ws/posters/horimiya.jpg");
    });
  });

  describe("Catalog Operations", () => {
    it("searches catalog items via getSearch", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          items: [
            {
              id: 42,
              name: "Хоримия",
              origin_name: "Horimiya",
              year: 2021,
              poster: "https://cdn.lift.ws/posters/horimiya.jpg",
            },
          ],
        }),
      });

      const res = await provider.getSearch!("Horimiya", 1, 20, mockContext);
      expect(res.items).toHaveLength(1);
      expect(res.items[0].title).toBe("Хоримия");
      expect(res.items[0].originalTitle).toBe("Horimiya");
      expect(res.items[0].mediaRef.id).toBe("42");
      expect(res.items[0].year).toBe(2021);
      expect(res.items[0].posterUrl).toBe("https://cdn.lift.ws/posters/horimiya.jpg");
      expect(res.hasNextPage).toBe(false);
    });

    it("gets media details via getDetails", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          title: "Horimiya",
          description: "Anime romance series",
          poster: "https://cdn.lift.ws/posters/horimiya.jpg",
        }),
      });

      const details = await provider.getDetails!(
        { id: "42", title: "Horimiya" },
        mockContext
      );

      expect(details.title).toBe("Horimiya");
      expect(details.description).toBe("Anime romance series");
      expect(details.posterUrl).toBe("https://cdn.lift.ws/posters/horimiya.jpg");
    });
  });
});
