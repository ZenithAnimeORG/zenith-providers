import { describe, it, expect } from "vitest";
import providerExport, { decodeKodik, extractKodikMetadata } from "../src/index.js";
import { createTestContext, dispatchOperation } from "@zenith-anime/sdk/testing";

const provider = providerExport.definition;

function rot18Encode(plain: string): string {
  const b64 = Buffer.from(plain).toString("base64");
  let enc = "";
  for (let i = 0; i < b64.length; i++) {
    const code = b64.charCodeAt(i);
    if (code >= 97 && code <= 122) {
      const newCode = code - 18;
      enc += String.fromCharCode(newCode >= 97 ? newCode : newCode + 26);
    } else if (code >= 65 && code <= 90) {
      const newCode = code - 18;
      enc += String.fromCharCode(newCode >= 65 ? newCode : newCode + 26);
    } else {
      enc += b64.charAt(i);
    }
  }
  return enc;
}

describe("Kodik Provider", () => {
  describe("Deobfuscation & Metadata Extraction", () => {
    it("decodes Rot18 cipher encoded strings correctly", () => {
      const targetUrl = "https://cloud.kodik-storage.com/video/720.mp4";
      expect(decodeKodik(rot18Encode(targetUrl))).toBe(targetUrl);
    });

    it("extracts metadata from Kodik iframe HTML", () => {
      const sampleHtml = `
        <!DOCTYPE html>
        <html>
        <head>
          <script>
            var videoId = "98765";
            var videoType = "seria";
            var videoHash = "fedcba9876543210";
            var urlParams = '{"d":"kodik.info","d_sign":"abc123sign","pd":"example.com"}';
            var ref = "https://shikimori.one/";
          </script>
        </head>
        <body></body>
        </html>
      `;

      const meta = extractKodikMetadata(sampleHtml);
      expect(meta).not.toBeNull();
      expect(meta?.id).toBe("98765");
      expect(meta?.type).toBe("seria");
      expect(meta?.hash).toBe("fedcba9876543210");
      expect(meta?.paramsMap.d).toBe("kodik.info");
      expect(meta?.paramsMap.d_sign).toBe("abc123sign");
    });

    it("does not overwrite urlParams.ref with HTML link href attribute", () => {
      const html = `
        <html><head>
          <link rel="icon" href="/assets/images/favicon.png">
        </head><body><script>
          var urlParams = '{"d":"kodikplayer.com","d_sign":"sig1","pd":"kodikplayer.com","pd_sign":"sig2","ref":"https://kodikplayer.com/","ref_sign":"sig3"}';
          vInfo.type = 'seria';
          vInfo.hash = 'abc123';
          vInfo.id = '1211977';
        </script></body></html>
      `;
      const meta = extractKodikMetadata(html);
      expect(meta).not.toBeNull();
      expect(meta?.id).toBe("1211977");
      expect(meta?.paramsMap.ref).toBe("https://kodikplayer.com/");
      expect(meta?.paramsMap.ref_sign).toBe("sig3");
    });
  });

  describe("Provider API Operations", () => {
    it("probes status and reports active mirror", async () => {
      const ctx = createTestContext({ settings: { api_token: "test_api_token_123" } });
      const status = await provider.probeStatus!(ctx);
      expect(status.status).toBe("OK");
      expect(status.isOperational).toBe(true);
      expect(status.details?.mirror).toBe("https://kodik-api.com");
    });

    it("searches and groups sources by translations and seasons", async () => {
      const ctx = createTestContext({
        settings: { api_token: "test_api_token_123" },
        onFetch: (url) => {
          expect(url).toContain("https://kodik-api.com/search");
          expect(url).toContain("shikimori_id=54856");
          expect(url).toContain("token=test_api_token_123");
          return {
            body: {
              results: [
                {
                  title: "Horimiya: Piece",
                  link: "//kodikplayer.com/seria/101/hash1",
                  translation: { title: "AniLibria (Дубляж)", type: "dubbing" },
                  seasons: {
                    "1": {
                      episodes: {
                        "1": "//kodikplayer.com/seria/101/hash1",
                        "2": "//kodikplayer.com/seria/101/hash2",
                      },
                    },
                  },
                },
                {
                  title: "Horimiya: Piece",
                  link: "//kodikplayer.com/seria/102/hash3",
                  translation: { title: "Субтитры", type: "voice" },
                  seasons: {
                    "1": { episodes: { "1": "//kodikplayer.com/seria/102/hash3" } },
                  },
                },
              ],
            },
          };
        },
      });

      const sources = await provider.getSources!(
        { id: "54856", title: "Horimiya: Piece", externalIds: { shikimori: "54856" } },
        ctx
      );

      expect(sources).toHaveLength(2);
      const dubSource = sources.find((s) => s.translationType === "DUB");
      expect(dubSource?.translationName).toBe("AniLibria");
      expect(dubSource?.episodes).toHaveLength(2);
      expect(dubSource?.episodes[0].url).toBe("https://kodikplayer.com/seria/101/hash1");

      const subSource = sources.find((s) => s.translationType === "SUB");
      expect(subSource?.episodes).toHaveLength(1);
    });

    it("resolves episode stream from iframe and decodes rot18 links", async () => {
      const iframeHtml = `
        <!DOCTYPE html>
        <html>
        <head>
          <script>
            var videoId = "55555";
            var videoType = "seria";
            var videoHash = "aabbccddeeff";
            var urlParams = '{"d":"kodikplayer.com","d_sign":"sign777"}';
          </script>
        </head>
        <body></body>
        </html>
      `;
      const stream720 = "https://cloud.kodik-storage.com/video/720.m3u8";
      const stream480 = "https://cloud.kodik-storage.com/video/480.mp4";

      const ctx = createTestContext({
        settings: { api_token: "test_api_token_123" },
        onFetch: (url, init) => {
          if (url.includes("/seria/55555")) {
            return {
              status: 200,
              body: iframeHtml,
              setCookies: ["kodik_session=session_token_123; Path=/"],
            };
          }
          if (url.includes("/ftor") || url.includes("/links") || url.includes("/video-links")) {
            expect(init?.method).toBe("POST");
            expect(init?.headers?.["X-Requested-With"]).toBe("XMLHttpRequest");
            expect(init?.headers?.Origin).toBe("https://kodikplayer.com");
            expect(init?.headers?.Cookie).toBe("kodik_session=session_token_123");
            return {
              body: {
                links: {
                  "720": [{ src: rot18Encode(stream720) }],
                  "480": [{ src: rot18Encode(stream480) }],
                },
              },
            };
          }
          throw new Error(`Unexpected URL: ${url}`);
        },
      });

      const streams = await provider.resolveEpisode!(
        { number: 1, url: "https://kodikplayer.com/seria/55555" },
        ctx
      );

      expect(streams).toHaveLength(2);
      expect(streams[0].quality).toBe("720p");
      expect(streams[0].url).toBe(stream720);
      expect(streams[0].isHls).toBe(true);
      expect(streams[0].headers?.Referer).toBe("https://kodikplayer.com/");
      expect(streams[1].quality).toBe("480p");
      expect(streams[1].isHls).toBe(false);
    });

    it("verifies stream extractor capability contracts with both 2-arg and 3-arg signatures", async () => {
      const ctx = createTestContext();
      expect(
        await (provider.canExtractStream as any)("https://kodikplayer.com/seria/123", ctx)
      ).toBe(true);
      expect(
        await (provider.canExtractStream as any)("kodik", "https://kodikplayer.com/seria/123", ctx)
      ).toBe(true);
      expect(
        await (provider.canExtractStream as any)("kodik", "https://youtube.com/watch?v=123", ctx)
      ).toBe(false);
    });

    it("preserves episode 0 in seasons without converting it to episode 1", async () => {
      const ctx = createTestContext({
        settings: { api_token: "test_api_token_123" },
        onFetch: () => ({
          body: {
            results: [
              {
                title: "Fate/Zero",
                translation: { title: "AniLibria", type: "voice" },
                seasons: {
                  "1": {
                    episodes: {
                      "0": "//kodikplayer.com/seria/0/prologue",
                      "1": "//kodikplayer.com/seria/1/ep1",
                    },
                  },
                },
              },
            ],
          },
        }),
      });

      const sources = await provider.getSources!(
        { id: "shikimori:10087", title: "Fate/Zero" },
        ctx
      );

      expect(sources).toHaveLength(1);
      expect(sources[0].episodes[0].number).toBe(0);
      expect(sources[0].episodes[0].url).toBe("https://kodikplayer.com/seria/0/prologue");
      expect(sources[0].episodes[1].number).toBe(1);
    });

    it("identifies SUB translation when translation.type is subtitles", async () => {
      const ctx = createTestContext({
        settings: { api_token: "test_api_token_123" },
        onFetch: () => ({
          body: {
            results: [
              {
                title: "Horimiya",
                translation: { title: "Crunchyroll", type: "subtitles" },
                link: "//kodikplayer.com/seria/1",
              },
            ],
          },
        }),
      });

      const sources = await provider.getSources!(
        { id: "shikimori:42897", title: "Horimiya" },
        ctx
      );
      expect(sources[0].translationType).toBe("SUB");
      expect(sources[0].translationName).toBe("Crunchyroll");
    });

    it("does not query shikimori_id when mediaRef belongs to a non-Shikimori catalog", async () => {
      const ctx = createTestContext({
        settings: { api_token: "test_api_token_123" },
        onFetch: (url) => {
          expect(url).not.toContain("shikimori_id=99999");
          expect(url).toContain("title=Solo+Leveling");
          return {
            body: {
              results: [
                {
                  title: "Solo Leveling",
                  translation: { title: "Dubbing", type: "dubbing" },
                  link: "//kodikplayer.com/seria/1",
                },
              ],
            },
          };
        },
      });

      const sources = await provider.getSources!(
        { id: "anilist:99999", title: "Solo Leveling" },
        ctx
      );
      expect(sources).toHaveLength(1);
      expect(sources[0].translationType).toBe("DUB");
    });

    it("handles test probe failures gracefully without throwing", async () => {
      const ctx = createTestContext({
        settings: { api_token: "test_api_token_123" },
        onFetch: () => {
          throw new Error("Kodik connection timeout");
        },
      });

      const res = await provider.test!(ctx);
      expect(res.success).toBe(false);
      expect((res as { error?: string }).error).toBeDefined();
    });

    it("handles IPC operations via dispatchOperation", async () => {
      const result = await dispatchOperation(
        { kind: "ProbeStatus" },
        { settings: { api_token: "test_api_token_123" } }
      );
      expect(result.kind).toBe("Success");
      if (result.kind === "Success") {
        expect((result.value as { result: { status: string } }).result.status).toBe("OK");
      }
    });

    it("extracts poster URL from search results material_data", async () => {
      const ctx = createTestContext({
        settings: { api_token: "test_api_token_123" },
        onFetch: () => ({
          body: {
            results: [
              {
                title: "Solo Leveling",
                link: "//kodik.info/seria/1",
                material_data: {
                  poster_url: "https://shikimori.one/system/animes/original/54856.jpg",
                },
              },
            ],
          },
        }),
      });

      const poster = await provider.getPoster!(
        { id: "shikimori:54856", title: "Solo Leveling" },
        ctx
      );
      expect(poster).toBe("https://shikimori.one/system/animes/original/54856.jpg");
    });
  });

  describe("Non-Catalog Contract", () => {
    it("does not expose CATALOG methods (media source & extractor only)", () => {
      expect(provider.getSearch).toBeUndefined();
      expect(provider.getDetails).toBeUndefined();
      expect(provider.getHomeSections).toBeUndefined();
      expect(provider.extractStream).toBeDefined();
    });
  });
});
