import { describe, it, expect } from "vitest";
import providerExport, {
  BASIC_AUTH_HEADER,
  detectLanguage,
  parsePlaylistToSources,
  scoreCandidate,
} from "../src/index.js";
import { createTestContext } from "@zenith-anime/sdk/testing";

const provider = providerExport.definition;

describe("Lift Provider", () => {
  describe("Utility & Matching Functions", () => {
    it("scores search candidates using normalized title similarity", () => {
      const candidate1 = { name: "Хоримия: Кусочек", origin_name: "Horimiya: Piece" };
      const candidate2 = { name: "Другое аниме", origin_name: "Other Anime" };

      expect(scoreCandidate("Horimiya: Piece", candidate1)).toBeGreaterThan(
        scoreCandidate("Horimiya: Piece", candidate2)
      );
      expect(scoreCandidate("Horimiya", null)).toBe(0);
      expect(scoreCandidate("Horimiya", undefined)).toBe(0);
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
      expect(dub?.translationType).toBe("DUB");
      expect(dub?.episodes).toHaveLength(2);
      expect(dub?.episodes[0].number).toBe(1);
      expect(dub?.episodes[1].number).toBe(2);

      const anilibria = sources.find((s) => s.translationName === "AniLibria");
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
      expect(sources[0].episodes[0].number).toBe(0);
    });

    it("falls back to dash_vp9 when hls stream is missing", () => {
      const episodic = {
        seasons: [
          {
            season: 1,
            episodes: [
              {
                episode: 1,
                streams: { dash_vp9: "https://cdn.lift.ws/ep1.mpd" },
                audio: { names: ["Дубляж"] },
              },
            ],
          },
        ],
      };
      expect(parsePlaylistToSources(episodic, 1)[0].episodes[0].url).toBe(
        "https://cdn.lift.ws/ep1.mpd"
      );

      const movie = {
        streams: { dash_vp9: "https://cdn.lift.ws/movie.mpd" },
        audio: { names: ["Дубляж"] },
      };
      expect(parsePlaylistToSources(movie)[0].episodes[0].url).toBe(
        "https://cdn.lift.ws/movie.mpd"
      );
    });
  });

  describe("Provider lifecycle and actions", () => {
    it("handles test probe and returns success message", async () => {
      const ctx = createTestContext({
        settings: { base_url: "https://api.liftw.ws/" },
        onFetch: (_url, init) => {
          expect(init?.headers?.Authorization).toBe(BASIC_AUTH_HEADER);
          return { body: { items: [{ id: 101, name: "Horimiya" }] } };
        },
      });

      const res = await provider.test!(ctx);
      expect(res.success).toBe(true);
      expect(res.message).toContain("Lift API активен");
      expect(res.message).toContain("1");
    });

    it("handles test failure gracefully", async () => {
      const ctx = createTestContext({
        settings: { base_url: "https://api.liftw.ws/" },
        onFetch: () => {
          throw new Error("Lift host unreachable");
        },
      });

      const res = await provider.test!(ctx);
      expect(res.success).toBe(false);
      expect((res as { error?: string }).error).toContain("Lift host unreachable");
    });

    it("probes status and reports active mirror", async () => {
      const ctx = createTestContext({ settings: { base_url: "https://api.liftw.ws/" } });
      const res = await provider.probeStatus!(ctx);
      expect(res.status).toBe("OK");
      expect(res.isOperational).toBe(true);
      expect(res.details?.mirror).toBe("https://api.liftw.ws");
    });

    it("executes ping action", async () => {
      const ctx = createTestContext({ settings: { base_url: "https://api.liftw.ws/" } });
      expect(await provider.executeAction!("ping", ctx)).toContain(
        "Lift mirror reachable: https://api.liftw.ws"
      );
    });
  });

  describe("Media Source Operations", () => {
    it("searches and returns video sources for title", async () => {
      const ctx = createTestContext({
        settings: { base_url: "https://api.liftw.ws/" },
        onFetch: (url) => {
          if (url.includes("/search")) {
            return { body: { items: [{ id: 42, name: "Хоримия", origin_name: "Horimiya" }] } };
          }
          if (url.includes("/playlist")) {
            return {
              body: {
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
              },
            };
          }
          return { status: 404 };
        },
      });

      const sources = await provider.getSources!({ id: "lift:42", title: "Horimiya" }, ctx);
      expect(sources).toHaveLength(1);
      expect(sources[0].translationName).toBe("AniLibria");
      expect(sources[0].episodes[0].url).toBe("https://cdn.lift.ws/ep1.m3u8");
    });

    it("resolves episode with HLS flag and headers", async () => {
      const ctx = createTestContext();
      const streams = await provider.resolveEpisode!(
        { number: 1, url: "https://cdn.lift.ws/master.m3u8" },
        ctx
      );
      expect(streams).toHaveLength(1);
      expect(streams[0].url).toBe("https://cdn.lift.ws/master.m3u8");
      expect(streams[0].isHls).toBe(true);
      expect(streams[0].headers?.Authorization).toBe(BASIC_AUTH_HEADER);
    });

    it("falls back to candidate mirror on primary failure", async () => {
      const ctx = createTestContext({
        settings: { base_url: "https://api.liftw.ws/" },
        onFetch: (url) => {
          if (url.startsWith("https://api.liftw.ws/")) {
            throw new Error("Primary mirror down");
          }
          if (url.startsWith("https://api.embandr.ws/")) {
            return { body: { items: [] } };
          }
          return { status: 404 };
        },
      });

      const res = await provider.getSources!({ id: "lift:1", title: "Horimiya" }, ctx);
      expect(res).toEqual([]);
      expect(ctx.requests.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe("Subtitles Operations", () => {
    it("searches, extracts, and filters subtitles by requested languages", async () => {
      const ctx = createTestContext({
        settings: { base_url: "https://api.liftw.ws/" },
        onFetch: (url) => {
          if (url.includes("/search")) {
            return { body: { items: [{ id: 42, name: "Horimiya" }] } };
          }
          if (url.includes("/playlist")) {
            return {
              body: {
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
              },
            };
          }
          return { status: 404 };
        },
      });

      const allSubs = await provider.searchSubtitles!("Horimiya", "ru,en", 1, 1, ctx);
      expect(allSubs).toHaveLength(2);
      expect(allSubs[0].language).toBe("ru");
      expect(allSubs[1].language).toBe("en");

      const ruOnly = await provider.searchSubtitles!("Horimiya", "ru", 1, 1, ctx);
      expect(ruOnly).toHaveLength(1);
      expect(ruOnly[0].language).toBe("ru");
      expect(ruOnly[0].directUrl).toBe("https://subs.lift.ws/ep1_ru.ass");

      const link = await provider.getSubtitleDownloadLink!(ruOnly[0].fileId!, ctx);
      expect(link).toBe("https://subs.lift.ws/ep1_ru.ass");
    });

    it("matches episode 0 subtitles correctly", async () => {
      const ctx = createTestContext({
        settings: { base_url: "https://api.liftw.ws/" },
        onFetch: (url) => {
          if (url.includes("/search")) {
            return { body: { items: [{ id: 42, name: "Horimiya" }] } };
          }
          if (url.includes("/playlist")) {
            return {
              body: {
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
              },
            };
          }
          return { status: 404 };
        },
      });

      const subs = await provider.searchSubtitles!("Horimiya", "ru", 0, 1, ctx);
      expect(subs).toHaveLength(1);
      expect(subs[0].directUrl).toBe("https://subs.lift.ws/ep0_ru.ass");
    });
  });

  describe("Poster Source Operations", () => {
    it("fetches poster from search candidate", async () => {
      const ctx = createTestContext({
        settings: { base_url: "https://api.liftw.ws/" },
        onFetch: () => ({
          body: {
            items: [
              {
                id: 42,
                name: "Хоримия",
                origin_name: "Horimiya",
                poster: "https://cdn.lift.ws/posters/horimiya.jpg",
              },
            ],
          },
        }),
      });

      const poster = await provider.getPoster!({ id: "lift:42", title: "Horimiya" }, ctx);
      expect(poster).toBe("https://cdn.lift.ws/posters/horimiya.jpg");
    });
  });

  describe("Non-Catalog Contract", () => {
    it("does not expose CATALOG methods (media & subtitles source only)", () => {
      expect(provider.getSearch).toBeUndefined();
      expect(provider.getDetails).toBeUndefined();
      expect(provider.getHomeSections).toBeUndefined();
      expect(provider.searchSubtitles).toBeDefined();
    });
  });
});
