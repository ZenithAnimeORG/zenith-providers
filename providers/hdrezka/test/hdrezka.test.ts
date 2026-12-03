import { describe, it, expect, vi, beforeEach } from "vitest";
import providerExport, {
  clearTrash,
  parseQualities,
  getBestQuality,
  getQualityWeight,
  cleanForSearch,
  classifyTranslationType,
  isAnubisChallenge,
  solveAnubisChallenge,
  parseInlineItems,
  getAuthCookies,
  fetchWithMirror,
} from "../src/index.js";
import { ProviderContext } from "@zenith/sdk/broker";

const provider = providerExport.definition;

describe("HDRezka Provider (TypeScript)", () => {
  let mockFetch: any;
  let mockContext: ProviderContext;
  let settings: Record<string, string>;
  let storageMap: Record<string, string>;

  beforeEach(() => {
    settings = {
      mirror: "hdrezka.me",
    };
    storageMap = {};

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
      storage: {
        async get(key: string) {
          return storageMap[key] ?? null;
        },
        async set(key: string, value: string) {
          storageMap[key] = value;
        },
        async delete(key: string) {
          delete storageMap[key];
        },
        async clear() {
          storageMap = {};
        },
      },
      logger: {
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
      },
    } as unknown as ProviderContext;
  });

  describe("Trash Decoder & Quality Parser", () => {
    it("clears trash from plain stream data", () => {
      const raw = "[1080p] https://stream.voidboost.cc/1080.mp4, [720p] https://stream.voidboost.cc/720.mp4";
      expect(clearTrash(raw)).toBe(raw);
    });

    it("clears obfuscated trash and base64 decodes url payload", () => {
      const plain = "[1080p] https://stream.voidboost.cc/1080.mp4";
      const b64 = globalThis.btoa(plain);
      // Prepend static trash and markers
      const obfuscated = `#h//_//#@~^${b64}_|_`;
      const cleared = clearTrash(obfuscated);
      expect(cleared).toBe(plain);
    });

    it("cleans multiple repeated trash markers without looping", () => {
      const plain = "[720p] https://stream.voidboost.cc/720.mp4";
      const b64 = globalThis.btoa(plain);
      const obfuscated = `_|_//_//_#@~^${b64}_|_//_//_`;
      const cleared = clearTrash(obfuscated);
      expect(cleared).toBe(plain);
    });

    it("parses quality mapping with MP4 / HLS preference", () => {
      const input = "[1080p] https://stream.voidboost.cc/1080.m3u8:hls:manifest.m3u8 or https://stream.voidboost.cc/1080.mp4, [720p] https://stream.voidboost.cc/720.m3u8:hls:manifest.m3u8 or https://stream.voidboost.cc/720.mp4";
      const parsed = parseQualities(input);

      // High quality prefers MP4
      expect(parsed["1080p"]).toBe("https://stream.voidboost.cc/1080.mp4");
      // Lower quality prefers HLS
      expect(parsed["720p"]).toBe("https://stream.voidboost.cc/720.m3u8:hls:manifest.m3u8");
    });

    it("calculates quality weights and selects best non-premium quality", () => {
      expect(getQualityWeight("1080p Ultra")).toBe(3000);
      expect(getQualityWeight("1080p")).toBe(2000);
      expect(getQualityWeight("720p")).toBe(1000);

      const qualities = {
        "1080p Ultra": "https://stream.com/ultra.mp4",
        "1080p": "https://stream.com/1080.mp4",
        "720p": "https://stream.com/720.mp4",
      };
      expect(getBestQuality(qualities)).toBe("1080p");
    });

    it("cleans search strings", () => {
      expect(cleanForSearch('Хоримия: Кусочек (2023) [TV] - "Special"')).toBe(
        "Хоримия Кусочек 2023 TV Special"
      );
    });

    it("classifies translation types", () => {
      expect(classifyTranslationType("Дубляж")).toBe("DUB");
      expect(classifyTranslationType("Субтитры")).toBe("SUB");
      expect(classifyTranslationType("AniDUB")).toBe("VO");
    });
  });

  describe("Anubis Proof-of-Work Challenge Solver", () => {
    it("detects anubis challenge HTML", () => {
      expect(isAnubisChallenge('<html><div id="anubis_challenge">...</div></html>')).toBe(true);
      expect(isAnubisChallenge("<html><body>Normal Page</body></html>")).toBe(false);
    });

    it("solves challenge nonce with difficulty matching prefix zeros", () => {
      const challengeJson = JSON.stringify({
        challenge: { id: "chal_123", randomData: "abcdef" },
        rules: { difficulty: 2 },
      });
      const html = `<script id="anubis_challenge">${challengeJson}</script>`;
      const solution = solveAnubisChallenge(html);

      expect(solution).not.toBeNull();
      expect(solution?.challengeId).toBe("chal_123");
      expect(typeof solution?.nonce).toBe("number");
    });
  });

  describe("Provider lifecycle and actions", () => {
    it("handles test probe and returns success message", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => '<html><div class="b-content__inline_item">Horimiya</div></html>',
      });

      const res = await provider.test!(mockContext);
      expect(res.success).toBe(true);
      expect(res.message).toContain("HDRezka зеркало hdrezka.me отвечает нормально");
    });

    it("probes status and reports active mirror and auth status", async () => {
      const res = await provider.probeStatus!(mockContext);
      expect(res.status).toBe("OK");
      expect(res.isOperational).toBe(true);
      expect(res.details?.mirror).toBe("hdrezka.me");
      expect(res.details?.hasAuth).toBe(false);

      settings.auth_cookies = "dle_user_id=123";
      const resWithAuth = await provider.probeStatus!(mockContext);
      expect(resWithAuth.details?.hasAuth).toBe(true);
    });

    it("executes ping action", async () => {
      const res = await provider.executeAction!("ping", mockContext);
      expect(res).toContain("HDRezka active mirror: hdrezka.me");
    });

    it("executes rotate_mirror action", async () => {
      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("hdrezka.me")) {
          return { ok: false, status: 502 };
        }
        if (url.includes("rezka.ag")) {
          return {
            ok: true,
            status: 200,
            text: async () => '<html><div class="b-content__inline_item">Item</div></html>',
          };
        }
        return { ok: false, status: 404 };
      });

      const res = await provider.executeAction!("rotate_mirror", mockContext);
      expect(res).toContain("HDRezka switched to mirror: rezka.ag");
      expect(settings.mirror).toBe("rezka.ag");
    });

    it("handles test probe when all mirrors are blocked", async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => "<html>Ошибка доступа (105)</html>",
      });

      const res = await provider.test!(mockContext);
      expect(res.success).toBe(false);
      expect(res.error).toContain("Все зеркала HDRezka заблокированы (Ошибка доступа 105)");
    });
  });

  describe("Mirror Rotation and Blocked Handling", () => {
    it("rotates through candidate mirrors when current mirror is blocked with Error 105", async () => {
      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("://hdrezka.me/")) {
          return { ok: true, status: 200, text: async () => "<html>Ошибка доступа 105</html>" };
        }
        if (url.includes("://rezka.ag/")) {
          return { ok: true, status: 200, text: async () => "<html>Доступ ограничен</html>" };
        }
        if (url.includes("://hdrezka.ag/")) {
          return {
            ok: true,
            status: 200,
            text: async () => '<html><div class="b-content__inline_item">Success Content</div></html>',
          };
        }
        return { ok: false, status: 404 };
      });

      const result = await fetchWithMirror("films/best/", mockContext);
      expect(result.mirror).toBe("hdrezka.ag");
      expect(result.text).toContain("Success Content");
      expect(settings.mirror).toBe("hdrezka.ag");
    });

    it("throws descriptive error when all candidate mirrors are geo-blocked", async () => {
      mockFetch.mockImplementation(async (url: string) => {
        return { ok: false, status: 403, statusText: "Forbidden" };
      });

      await expect(fetchWithMirror("films/best/", mockContext)).rejects.toThrow(
        "Все зеркала HDRezka заблокированы (Ошибка доступа 105)"
      );
    });
  });

  describe("Authentication and Cookies", () => {
    it("returns manual auth_cookies setting if configured", async () => {
      settings.auth_cookies = "dle_user_id=123; dle_password=abc;";
      const cookies = await getAuthCookies(mockContext, "hdrezka.me");
      expect(cookies).toBe("dle_user_id=123; dle_password=abc;");
    });

    it("performs automated login and stores session cookies when login and password set", async () => {
      settings.login = "testuser";
      settings.password = "secretpass";

      mockFetch.mockImplementationOnce(async (url: string, init: any) => {
        expect(url).toBe("https://hdrezka.me/ajax/login/");
        expect(init.method).toBe("POST");
        expect(init.body).toContain("login_name=testuser");
        expect(init.body).toContain("login_password=secretpass");

        return {
          ok: true,
          status: 200,
          headers: {
            get(name: string) {
              if (name.toLowerCase() === "set-cookie") {
                return "dle_user_id=9999; path=/, dle_password=hash123; path=/, other=val";
              }
              return null;
            },
          },
          text: async () => '{"success":true}',
        };
      });

      const cookies = await getAuthCookies(mockContext, "hdrezka.me");
      expect(cookies).toContain("dle_user_id=9999");
      expect(cookies).toContain("dle_password=hash123");
      expect(storageMap["hdrezka_session_cookies"]).toBe(cookies);
    });

    it("uses cached session cookies from storage if available", async () => {
      settings.login = "testuser";
      settings.password = "secretpass";
      storageMap["hdrezka_session_cookies"] = "dle_user_id=5555; dle_password=cachedhash";

      const cookies = await getAuthCookies(mockContext, "hdrezka.me");
      expect(cookies).toBe("dle_user_id=5555; dle_password=cachedhash");
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it("attaches Cookie header in fetchWithMirror when auth cookies present", async () => {
      settings.auth_cookies = "dle_user_id=123; dle_password=abc";

      mockFetch.mockImplementationOnce(async (url: string, init: any) => {
        expect(init.headers["Cookie"]).toBe("dle_user_id=123; dle_password=abc");
        return {
          ok: true,
          status: 200,
          text: async () => '<html><div class="b-content__inline_item">OK</div></html>',
        };
      });

      const res = await fetchWithMirror("films/best/", mockContext);
      expect(res.text).toContain("OK");
    });

    it("includes premium 1080p Ultra quality when auth_cookies configured in resolveEpisode", async () => {
      settings.auth_cookies = "dle_user_id=123";
      const streamPayload =
        "[1080p Ultra] https://stream.voidboost.cc/ultra.mp4, [1080p] https://stream.voidboost.cc/1080.mp4, [720p] https://stream.voidboost.cc/720.mp4";

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          url: streamPayload,
        }),
      });

      const episode = {
        number: 1,
        url: "hdrezka://12345/56/1/1",
      };

      const streams = await provider.resolveEpisode!(episode, mockContext);
      expect(streams).toHaveLength(3);
      expect(streams[0].quality).toBe("1080p Ultra");
      expect(streams[0].url).toBe("https://stream.voidboost.cc/ultra.mp4");
    });
  });

  describe("Media Source Operations", () => {
    it("searches and extracts series episodes by translator", async () => {
      const searchHtml = `
        <html>
          <div class="b-content__inline_item">
            <a href="/animation/12345-horimiya.html">Horimiya</a>
          </div>
        </html>
      `;

      const pageHtml = `
        <html>
          <input type="hidden" id="post_id" value="12345" />
          <ul id="translators-list">
            <li class="active" data-translator_id="56">AniLibria</li>
          </ul>
          <div id="simple-episodes-list-56">
            <li class="b-simple_episode__item" data-season_id="1" data-episode_id="1">1 серия</li>
            <li class="b-simple_episode__item" data-season_id="1" data-episode_id="2">2 серия</li>
          </div>
        </html>
      `;

      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("/search/")) {
          return { ok: true, status: 200, text: async () => searchHtml };
        }
        if (url.includes("12345-horimiya.html")) {
          return { ok: true, status: 200, text: async () => pageHtml };
        }
        return { ok: false, status: 404 };
      });

      const sources = await provider.getSources!(
        { id: "hdrezka:12345", title: "Horimiya" },
        mockContext
      );

      expect(sources).toHaveLength(1);
      expect(sources[0].translationName).toBe("AniLibria");
      expect(sources[0].translationType).toBe("VO");
      expect(sources[0].episodes).toHaveLength(2);
      expect(sources[0].episodes[0].number).toBe(1);
      expect(sources[0].episodes[0].url).toBe("hdrezka://12345/56/1/1");
      expect(sources[0].episodes[1].number).toBe(2);
    });

    it("resolves episode stream from hdrezka:// URL", async () => {
      const streamPayload = "[1080p] https://stream.voidboost.cc/1080.mp4, [720p] https://stream.voidboost.cc/720.mp4";

      mockFetch.mockImplementationOnce(async (url: string, init: any) => {
        expect(url).toContain("ajax/get_cdn_series");
        expect(init.method).toBe("POST");
        expect(init.body).toContain("id=12345");
        expect(init.body).toContain("translator_id=56");
        expect(init.body).toContain("season=1");
        expect(init.body).toContain("episode=1");

        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            url: streamPayload,
          }),
        };
      });

      const episode = {
        number: 1,
        url: "hdrezka://12345/56/1/1",
      };

      const streams = await provider.resolveEpisode!(episode, mockContext);
      expect(streams).toHaveLength(2);
      expect(streams[0].quality).toBe("1080p");
      expect(streams[0].url).toBe("https://stream.voidboost.cc/1080.mp4");
      expect(streams[1].quality).toBe("720p");
    });

    it("fails over to candidate mirror when active mirror fails on ajax/get_cdn_series", async () => {
      const streamPayload = "[720p] https://stream.voidboost.cc/720.mp4";

      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("hdrezka.me/ajax/get_cdn_series")) {
          return { ok: false, status: 502, statusText: "Bad Gateway" };
        }
        if (url.includes("rezka.ag/ajax/get_cdn_series")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              success: true,
              url: streamPayload,
            }),
          };
        }
        return { ok: false, status: 404 };
      });

      const episode = {
        number: 1,
        url: "hdrezka://12345/56/1/1",
      };

      const streams = await provider.resolveEpisode!(episode, mockContext);
      expect(streams).toHaveLength(1);
      expect(streams[0].quality).toBe("720p");
      expect(streams[0].url).toBe("https://stream.voidboost.cc/720.mp4");
      expect(settings.mirror).toBe("rezka.ag");
    });

    it("resolves direct stream URL directly", async () => {
      const episode = {
        number: 1,
        url: "https://stream.voidboost.cc/direct.m3u8",
      };

      const streams = await provider.resolveEpisode!(episode, mockContext);
      expect(streams).toHaveLength(1);
      expect(streams[0].url).toBe("https://stream.voidboost.cc/direct.m3u8");
      expect(streams[0].isHls).toBe(true);
    });
  });

  describe("Catalog Operations", () => {
    it("searches catalog items", async () => {
      const searchHtml = `
        <html>
          <div class="b-content__inline_item">
            <div class="b-content__inline_item-link">
              <a href="/anime/12345-horimiya.html">Хоримия</a>
            </div>
            <img src="/uploads/images/horimiya.jpg" />
            <div class="b-content__inline_item-misc">2021, Япония, Аниме</div>
          </div>
        </html>
      `;

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => searchHtml,
      });

      const res = await provider.getSearch!("Хоримия", 1, 20, mockContext);
      expect(res.items).toHaveLength(1);
      expect(res.items[0].title).toBe("Хоримия");
      expect(res.items[0].year).toBe(2021);
      expect(res.items[0].posterUrl).toBe("https://hdrezka.me/uploads/images/horimiya.jpg");
    });

    it("gets media details", async () => {
      const detailsHtml = `
        <html>
          <div class="b-post__title"><h1>Хоримия</h1></div>
          <div class="b-post__origtitle">Horimiya</div>
          <div class="b-post__description_text">История Кёко Хори и Идзуми Миямуры.</div>
          <div class="b-sidecover"><img src="/uploads/images/horimiya-cover.jpg" /></div>
        </html>
      `;

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => detailsHtml,
      });

      const details = await provider.getDetails!(
        { id: "/anime/12345-horimiya.html", title: "Хоримия" },
        mockContext
      );
      expect(details.title).toBe("Хоримия");
      expect(details.originalTitle).toBe("Horimiya");
      expect(details.description).toContain("История Кёко Хори");
      expect(details.posterUrl).toBe("https://hdrezka.me/uploads/images/horimiya-cover.jpg");
    });

    it("parses inline items with parseInlineItems", () => {
      const html = `
        <div class="b-content__inline_item">
          <div class="b-content__inline_item-link">
            <a href="/anime/123-horimiya.html">Horimiya</a>
          </div>
          <img src="/uploads/images/horimiya.jpg" />
          <div class="b-content__inline_item-misc">2021, Аниме</div>
        </div>
      `;
      const items = parseInlineItems(html, "hdrezka.me");
      expect(items).toHaveLength(1);
      expect(items[0].title).toBe("Horimiya");
      expect(items[0].mediaRef.id).toBe("/anime/123-horimiya.html");
      expect(items[0].posterUrl).toBe("https://hdrezka.me/uploads/images/horimiya.jpg");
      expect(items[0].year).toBe(2021);
    });

    it("fetches popular and latest items via getPopular and getLatest", async () => {
      const sampleHtml = `
        <div class="b-content__inline_item">
          <div class="b-content__inline_item-link"><a href="/anime/1.html">Popular Anime</a></div>
          <img src="/1.jpg" />
        </div>
      `;
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => sampleHtml,
      });

      const pop = await provider.getPopular!(1, 10, mockContext);
      expect(pop).toHaveLength(1);
      expect(pop[0].title).toBe("Popular Anime");

      const latest = await provider.getLatest!(1, 10, mockContext);
      expect(latest).toHaveLength(1);
    });

    it("fetches home sections via getHomeSections", async () => {
      const sampleHtml = `
        <div class="b-content__inline_item">
          <div class="b-content__inline_item-link"><a href="/anime/1.html">Section Anime</a></div>
          <img src="/1.jpg" />
        </div>
      `;
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        text: async () => sampleHtml,
      });

      const sections = await provider.getHomeSections!(mockContext);
      expect(sections).toHaveLength(2);
      expect(sections[0].title).toBe("Популярные фильмы и сериалы");
      expect(sections[1].title).toBe("Новинки");
    });
  });

  describe("Poster Source Operations", () => {
    it("extracts poster image URL from search results", async () => {
      const searchHtml = `
        <html>
          <div class="b-content__inline_item">
            <img src="/uploads/images/horimiya.jpg" />
          </div>
        </html>
      `;

      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => searchHtml,
      });

      const poster = await provider.getPoster!(
        { id: "hdrezka:12345", title: "Horimiya" },
        mockContext
      );

      expect(poster).toBe("https://hdrezka.me/uploads/images/horimiya.jpg");
    });

    it("supports API mode search when providerMode is API", async () => {
      settings["providerMode"] = "API";
      const searchHtml = `
        <div class="b-content__inline_item">
          <div class="b-content__inline_item-link"><a href="/films/100-horimiya.html">Horimiya (API)</a></div>
          <img src="/poster.jpg" />
        </div>
      `;
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => searchHtml,
      });

      const res = await provider.getSearch!("Horimiya", 1, 20, mockContext);
      expect(res.items).toHaveLength(1);
      expect(res.items[0].title).toBe("Horimiya (API)");
    });
  });
});

