import { describe, it, expect } from "vitest";
import providerExport, {
  clearTrash,
  fetchWithMirror,
  getAuthCookies,
  getBestQuality,
  getQualityWeight,
  isAnubisChallenge,
  isBlockedResponse,
  parseQualities,
  solveAnubisChallenge,
} from "../src/index.js";
import { createTestContext } from "@zenith-anime/sdk/testing";

const provider = providerExport.definition;

describe("HDRezka Provider", () => {
  describe("Trash Decoder & Quality Parser", () => {
    it("clears trash from plain stream data", () => {
      const raw =
        "[1080p] https://stream.voidboost.cc/1080.mp4, [720p] https://stream.voidboost.cc/720.mp4";
      expect(clearTrash(raw)).toBe(raw);
    });

    it("clears obfuscated trash and base64 decodes url payload", () => {
      const plain = "[1080p] https://stream.voidboost.cc/1080.mp4";
      const b64 = globalThis.btoa(plain);
      expect(clearTrash(`#h//_//#@~^${b64}_|_`)).toBe(plain);
    });

    it("cleans multiple repeated trash markers without looping", () => {
      const plain = "[720p] https://stream.voidboost.cc/720.mp4";
      const b64 = globalThis.btoa(plain);
      expect(clearTrash(`_|_//_//_#@~^${b64}_|_//_//_`)).toBe(plain);
    });

    it("parses quality mapping with MP4 / HLS preference", () => {
      const input =
        "[1080p] https://stream.voidboost.cc/1080.m3u8:hls:manifest.m3u8 or https://stream.voidboost.cc/1080.mp4, [720p] https://stream.voidboost.cc/720.m3u8:hls:manifest.m3u8 or https://stream.voidboost.cc/720.mp4";
      const parsed = parseQualities(input);

      expect(parsed["1080p"]).toBe("https://stream.voidboost.cc/1080.mp4");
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

    it("does not false-positive on normal HTML containing '105'", () => {
      expect(isBlockedResponse("<html><div>Episode 105</div></html>")).toBe(false);
      expect(isBlockedResponse("<html>Ошибка доступа (105)</html>")).toBe(true);
      expect(isBlockedResponse("<html>Error 105</html>")).toBe(true);
      expect(isBlockedResponse("<html>Доступ ограничен</html>")).toBe(true);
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
      const solution = solveAnubisChallenge(`<script id="anubis_challenge">${challengeJson}</script>`);

      expect(solution).not.toBeNull();
      expect(solution?.challengeId).toBe("chal_123");
      expect(typeof solution?.nonce).toBe("number");
    });
  });

  describe("Provider lifecycle and actions", () => {
    it("handles test probe and returns success message", async () => {
      const ctx = createTestContext({
        settings: { mirror: "hdrezka.me" },
        onFetch: () => '<html><div class="b-content__inline_item">Horimiya</div></html>',
      });

      const res = await provider.test!(ctx);
      expect(res.success).toBe(true);
      expect(res.message).toContain("HDRezka зеркало https://hdrezka.me отвечает нормально");
    });

    it("probes status and reports active mirror and auth status", async () => {
      const ctx = createTestContext({ settings: { mirror: "hdrezka.me" } });
      const res = await provider.probeStatus!(ctx);
      expect(res.status).toBe("OK");
      expect(res.isOperational).toBe(true);
      expect(res.details?.mirror).toBe("https://hdrezka.me");
      expect(res.details?.hasAuth).toBe("false");

      await ctx.setSetting("auth_cookies", "dle_user_id=123");
      const resWithAuth = await provider.probeStatus!(ctx);
      expect(resWithAuth.details?.hasAuth).toBe("true");
    });

    it("executes ping and rotate_mirror actions", async () => {
      const ctx = createTestContext({
        settings: { mirror: "hdrezka.me" },
        onFetch: (url) => {
          if (url.includes("hdrezka.me")) return { status: 502 };
          if (url.includes("rezka.ag")) {
            return '<html><div class="b-content__inline_item">Item</div></html>';
          }
          return { status: 404 };
        },
      });

      expect(await provider.executeAction!("ping", ctx)).toContain("https://hdrezka.me");

      const rotated = await provider.executeAction!("rotate_mirror", ctx);
      expect(rotated).toContain("https://rezka.ag");
      expect(await ctx.getSetting("mirror")).toBe("https://rezka.ag");
    });

    it("handles test probe when all mirrors are blocked", async () => {
      const ctx = createTestContext({
        settings: { mirror: "hdrezka.me" },
        onFetch: () => "<html>Ошибка доступа (105)</html>",
      });

      const res = await provider.test!(ctx);
      expect(res.success).toBe(false);
      expect((res as { error?: string }).error).toContain(
        "Все зеркала HDRezka заблокированы (Ошибка доступа 105)"
      );
    });
  });

  describe("Mirror Rotation and Blocked Handling", () => {
    it("rotates through candidate mirrors when current mirror is blocked with Error 105", async () => {
      const ctx = createTestContext({
        settings: { mirror: "hdrezka.me" },
        onFetch: (url) => {
          if (url.includes("://hdrezka.me/")) return "<html>Ошибка доступа 105</html>";
          if (url.includes("://rezka.ag/")) return "<html>Доступ ограничен</html>";
          if (url.includes("://hdrezka.ag/")) {
            return '<html><div class="b-content__inline_item">Success Content</div></html>';
          }
          return { status: 404 };
        },
      });

      const result = await fetchWithMirror("films/best/", ctx);
      expect(result.mirror).toBe("https://hdrezka.ag");
      expect(result.text).toContain("Success Content");
      expect(await ctx.getSetting("mirror")).toBe("https://hdrezka.ag");
    });

    it("throws descriptive error when all candidate mirrors are geo-blocked", async () => {
      const ctx = createTestContext({
        settings: { mirror: "hdrezka.me" },
        onFetch: () => ({ status: 403, statusText: "Forbidden" }),
      });

      await expect(fetchWithMirror("films/best/", ctx)).rejects.toThrow(
        "Все зеркала HDRezka заблокированы (Ошибка доступа 105)"
      );
    });
  });

  describe("Authentication and Cookies", () => {
    it("returns manual auth_cookies setting if configured", async () => {
      const ctx = createTestContext({
        settings: { auth_cookies: "dle_user_id=123; dle_password=abc;" },
      });
      expect(await getAuthCookies(ctx, "https://hdrezka.me")).toBe(
        "dle_user_id=123; dle_password=abc;"
      );
    });

    it("performs automated login and stores session cookies when login and password set", async () => {
      const ctx = createTestContext({
        settings: { login: "testuser", password: "secretpass" },
        onFetch: (url, init) => {
          expect(url).toBe("https://hdrezka.me/ajax/login/");
          expect(init?.method).toBe("POST");
          expect(init?.body).toContain("login_name=testuser");
          expect(init?.body).toContain("login_password=secretpass");
          return {
            status: 200,
            setCookies: [
              "dle_user_id=9999; path=/",
              "dle_password=hash123; path=/",
              "other=val; path=/",
            ],
            body: { success: true },
          };
        },
      });

      const cookies = await getAuthCookies(ctx, "https://hdrezka.me");
      expect(cookies).toBe("dle_user_id=9999; dle_password=hash123");
      expect(await ctx.storage.get("hdrezka_session_cookies")).toBe(cookies);
    });

    it("uses cached session cookies from storage if available", async () => {
      const ctx = createTestContext({
        settings: { login: "testuser", password: "secretpass" },
        storage: { hdrezka_session_cookies: "dle_user_id=5555; dle_password=cachedhash" },
      });

      const cookies = await getAuthCookies(ctx, "https://hdrezka.me");
      expect(cookies).toBe("dle_user_id=5555; dle_password=cachedhash");
      expect(ctx.requests).toHaveLength(0);
    });

    it("attaches Cookie header in fetchWithMirror when auth cookies present", async () => {
      const ctx = createTestContext({
        settings: { mirror: "hdrezka.me", auth_cookies: "dle_user_id=123; dle_password=abc" },
        onFetch: () => '<html><div class="b-content__inline_item">OK</div></html>',
      });

      const res = await fetchWithMirror("films/best/", ctx);
      expect(res.text).toContain("OK");
      expect(ctx.requests[0].headers.Cookie).toBe("dle_user_id=123; dle_password=abc");
    });

    it("includes premium 1080p Ultra quality when auth_cookies configured in resolveEpisode", async () => {
      const streamPayload =
        "[1080p Ultra] https://stream.voidboost.cc/ultra.mp4, [1080p] https://stream.voidboost.cc/1080.mp4, [720p] https://stream.voidboost.cc/720.mp4";

      const ctx = createTestContext({
        settings: { mirror: "hdrezka.me", auth_cookies: "dle_user_id=123" },
        onFetch: () => ({ body: { success: true, url: streamPayload } }),
      });

      const streams = await provider.resolveEpisode!(
        { number: 1, url: "hdrezka://12345/56/1/1" },
        ctx
      );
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

      const ctx = createTestContext({
        settings: { mirror: "hdrezka.me" },
        onFetch: (url) => {
          if (url.includes("/search/")) return searchHtml;
          if (url.includes("12345-horimiya.html")) return pageHtml;
          return { status: 404 };
        },
      });

      const sources = await provider.getSources!(
        { id: "hdrezka:12345", title: "Horimiya" },
        ctx
      );

      expect(sources).toHaveLength(1);
      expect(sources[0].translationName).toBe("AniLibria");
      expect(sources[0].translationType).toBe("VO");
      expect(sources[0].episodes).toHaveLength(2);
      expect(sources[0].episodes[0].url).toBe("hdrezka://12345/56/1/1");
    });

    it("resolves episode stream from hdrezka:// URL", async () => {
      const streamPayload =
        "[1080p] https://stream.voidboost.cc/1080.mp4, [720p] https://stream.voidboost.cc/720.mp4";

      const ctx = createTestContext({
        settings: { mirror: "hdrezka.me" },
        onFetch: () => ({ body: { success: true, url: streamPayload } }),
      });

      const streams = await provider.resolveEpisode!(
        { number: 1, url: "hdrezka://12345/56/1/1" },
        ctx
      );
      expect(streams).toHaveLength(2);
      expect(streams[0].quality).toBe("1080p");
      expect(streams[0].url).toBe("https://stream.voidboost.cc/1080.mp4");
      expect(streams[1].quality).toBe("720p");

      expect(ctx.requests[0].method).toBe("POST");
      expect(ctx.requests[0].body).toContain("id=12345");
      expect(ctx.requests[0].body).toContain("translator_id=56");
      expect(ctx.requests[0].body).toContain("season=1");
      expect(ctx.requests[0].body).toContain("episode=1");
    });

    it("fails over to candidate mirror when active mirror fails on ajax/get_cdn_series", async () => {
      const streamPayload = "[720p] https://stream.voidboost.cc/720.mp4";

      const ctx = createTestContext({
        settings: { mirror: "hdrezka.me" },
        onFetch: (url) => {
          if (url.includes("hdrezka.me/ajax/get_cdn_series")) {
            return { status: 502, statusText: "Bad Gateway" };
          }
          if (url.includes("rezka.ag/ajax/get_cdn_series")) {
            return { body: { success: true, url: streamPayload } };
          }
          return { status: 404 };
        },
      });

      const streams = await provider.resolveEpisode!(
        { number: 1, url: "hdrezka://12345/56/1/1" },
        ctx
      );
      expect(streams).toHaveLength(1);
      expect(streams[0].quality).toBe("720p");
      expect(await ctx.getSetting("mirror")).toBe("https://rezka.ag");
    });

    it("resolves direct stream URL directly", async () => {
      const ctx = createTestContext();
      const streams = await provider.resolveEpisode!(
        { number: 1, url: "https://stream.voidboost.cc/direct.m3u8" },
        ctx
      );
      expect(streams).toHaveLength(1);
      expect(streams[0].url).toBe("https://stream.voidboost.cc/direct.m3u8");
      expect(streams[0].isHls).toBe(true);
    });
  });

  describe("Non-Catalog Contract", () => {
    it("does not expose CATALOG methods (media source only)", () => {
      expect(provider.getSearch).toBeUndefined();
      expect(provider.getDetails).toBeUndefined();
      expect(provider.getHomeSections).toBeUndefined();
    });
  });

  describe("Poster Source Operations", () => {
    it("extracts poster image URL from search results", async () => {
      const ctx = createTestContext({
        settings: { mirror: "hdrezka.me" },
        onFetch: () => `
          <html>
            <div class="b-content__inline_item">
              <img src="/uploads/images/horimiya.jpg" />
            </div>
          </html>
        `,
      });

      const poster = await provider.getPoster!(
        { id: "hdrezka:12345", title: "Horimiya" },
        ctx
      );
      expect(poster).toBe("https://hdrezka.me/uploads/images/horimiya.jpg");
    });

    it("falls back to engine/ajax/search.php in test() when /search/ returns 404", async () => {
      const ctx = createTestContext({
        onFetch: (url) => {
          if (url.includes("engine/ajax/search.php")) {
            return '<div class="b-search__live_section"><ul class="b-search__section_list"><li><a href="https://hdrezka.me/animation/1.html">Horimiya</a></li></ul></div>';
          }
          return { status: 404, body: "Not Found" };
        },
      });
      const res = await provider.test!(ctx);
      expect(res.success).toBe(true);
      expect(ctx.requests.some((r) => r.url.includes("engine/ajax/search.php"))).toBe(true);
    });
  });
});
