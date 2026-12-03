import { describe, it, expect, vi, beforeEach } from "vitest";
import providerExport, {
  decodeKodik,
  unpack,
  decryptAesCbc,
  extractKodikMetadata,
} from "../src/index.js";
import { ProviderContext } from "@zenith/sdk/broker";
import CryptoJS from "crypto-js";

const provider = providerExport.definition;

describe("Kodik Provider (TypeScript)", () => {
  let mockFetch: any;
  let mockContext: ProviderContext;
  let settings: Record<string, string>;

  beforeEach(() => {
    settings = {
      api_token: "test_api_token_123",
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

  describe("Crypto & Deobfuscation Routines", () => {
    it("decodes Rot18 cipher encoded strings correctly", () => {
      // Let's create an obfuscated URL using Kodik's rot18 reverse
      const targetUrl = "https://cloud.kodik-storage.com/video/720.mp4";
      const b64 = Buffer.from(targetUrl).toString("base64");
      // Rot18 encode: char - 18 (mod 26)
      let encoded = "";
      for (let i = 0; i < b64.length; i++) {
        const code = b64.charCodeAt(i);
        if (code >= 97 && code <= 122) {
          // a-z: subtract 18
          const newCode = code - 18;
          encoded += String.fromCharCode(newCode >= 97 ? newCode : newCode + 26);
        } else if (code >= 65 && code <= 90) {
          // A-Z: subtract 18
          const newCode = code - 18;
          encoded += String.fromCharCode(newCode >= 65 ? newCode : newCode + 26);
        } else {
          encoded += b64.charAt(i);
        }
      }

      const decoded = decodeKodik(encoded);
      expect(decoded).toBe(targetUrl);
    });

    it("unpacks P.A.C.K.E.R. obfuscated code", () => {
      const packed = "function 0(){return 1;}";
      const unpacked = unpack(packed, 10, 2, ["testFunc", "42"]);
      expect(unpacked).toBe("function testFunc(){return 42;}");
    });

    it("decrypts AES-CBC encrypted payloads with CryptoJS", () => {
      const keyHex = "0123456789abcdef0123456789abcdef";
      const ivHex = "abcdef0123456789abcdef0123456789";
      const plaintext = "https://stream.example.com/secret_video.m3u8";

      const key = CryptoJS.enc.Hex.parse(keyHex);
      const iv = CryptoJS.enc.Hex.parse(ivHex);
      const encrypted = CryptoJS.AES.encrypt(plaintext, key, {
        iv,
        mode: CryptoJS.mode.CBC,
        padding: CryptoJS.pad.Pkcs7,
      });

      const ciphertextB64 = encrypted.toString();
      const decrypted = decryptAesCbc(ciphertextB64, keyHex, ivHex);
      expect(decrypted).toBe(plaintext);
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
  });

  describe("Provider API Operations", () => {
    it("probes status and reports active mirror", async () => {
      const status = await provider.probeStatus!(mockContext);
      expect(status.status).toBe("OK");
      expect(status.isOperational).toBe(true);
      expect(status.details?.mirror).toBe("https://kodik-api.com");
    });

    it("searches and groups sources by translations and seasons", async () => {
      mockFetch.mockImplementationOnce(async (url: string) => {
        expect(url).toContain("https://kodik-api.com/search");
        expect(url).toContain("shikimori_id=54856");
        expect(url).toContain("token=test_api_token_123");

        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: [
              {
                title: "Horimiya: Piece",
                link: "//kodikplayer.com/seria/101/hash1",
                translation: {
                  title: "AniLibria (Дубляж)",
                  type: "dubbing",
                },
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
                translation: {
                  title: "Субтитры",
                  type: "voice",
                },
                seasons: {
                  "1": {
                    episodes: {
                      "1": "//kodikplayer.com/seria/102/hash3",
                    },
                  },
                },
              },
            ],
          }),
        };
      });

      const sources = await provider.getSources!(
        { id: "54856", title: "Horimiya: Piece", externalIds: { shikimori: "54856" } },
        mockContext
      );

      expect(sources).toHaveLength(2);

      const dubSource = sources.find((s) => s.translationType === "DUB");
      expect(dubSource).toBeDefined();
      expect(dubSource?.translationName).toBe("AniLibria");
      expect(dubSource?.episodes).toHaveLength(2);
      expect(dubSource?.episodes[0].number).toBe(1);
      expect(dubSource?.episodes[0].url).toBe("https://kodikplayer.com/seria/101/hash1");
      expect(dubSource?.episodes[1].number).toBe(2);
      expect(dubSource?.episodes[1].url).toBe("https://kodikplayer.com/seria/101/hash2");

      const subSource = sources.find((s) => s.translationType === "SUB");
      expect(subSource).toBeDefined();
      expect(subSource?.episodes).toHaveLength(1);
    });

    it("resolves episode stream from iframe and decodes rot18 links", async () => {
      // 1. Mock iframe GET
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

      // Helper to rot18 encode a URL for mock response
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

      const stream720 = "https://cloud.kodik-storage.com/video/720.m3u8";
      const stream480 = "https://cloud.kodik-storage.com/video/480.mp4";

      mockFetch.mockImplementation(async (url: string, init?: any) => {
        if (url.includes("/seria/55555")) {
          return {
            ok: true,
            status: 200,
            text: async () => iframeHtml,
            headers: new Map([["set-cookie", "kodik_session=session_token_123; Path=/"]]),
          };
        } else if (url.includes("/ftor") || url.includes("/links") || url.includes("/video-links")) {
          expect(init.method).toBe("POST");
          expect(init.headers["X-Requested-With"]).toBe("XMLHttpRequest");
          expect(init.headers["Origin"]).toBe("https://kodikplayer.com");

          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                links: {
                  "720": [{ src: rot18Encode(stream720) }],
                  "480": [{ src: rot18Encode(stream480) }],
                },
              }),
          };
        }
        throw new Error(`Unexpected URL in mockFetch: ${url}`);
      });

      const streams = await provider.resolveEpisode!(
        { number: 1, url: "https://kodikplayer.com/seria/55555" },
        mockContext
      );

      expect(streams).toHaveLength(2);
      expect(streams[0].quality).toBe("720p");
      expect(streams[0].url).toBe(stream720);
      expect(streams[0].isHls).toBe(true);
      expect(streams[0].headers?.Referer).toBe("https://kodikplayer.com/");

      expect(streams[1].quality).toBe("480p");
      expect(streams[1].url).toBe(stream480);
      expect(streams[1].isHls).toBe(false);
    });

    it("verifies stream extractor capability contracts with both 2-arg and 3/4-arg SDK signatures", async () => {
      // 2-arg direct signature
      const canExtract2 = await provider.canExtractStream!(
        "https://kodikplayer.com/seria/123",
        mockContext
      );
      expect(canExtract2).toBe(true);

      // 3-arg SDK dispatcher signature
      const canExtract3 = await (provider.canExtractStream as any)!(
        "kodik",
        "https://kodikplayer.com/seria/123",
        mockContext
      );
      expect(canExtract3).toBe(true);

      const canExtractOther = await (provider.canExtractStream as any)!(
        "kodik",
        "https://youtube.com/watch?v=123",
        mockContext
      );
      expect(canExtractOther).toBe(false);
    });

    it("correctly preserves episode 0 in seasons without converting it to episode 1", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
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
        }),
      });

      const sources = await provider.getSources!(
        { id: "shikimori:10087", title: "Fate/Zero" },
        mockContext
      );

      expect(sources).toHaveLength(1);
      expect(sources[0].episodes).toHaveLength(2);
      expect(sources[0].episodes[0].number).toBe(0);
      expect(sources[0].episodes[0].url).toBe("https://kodikplayer.com/seria/0/prologue");
      expect(sources[0].episodes[1].number).toBe(1);
    });

    it("identifies SUB translation when translation.type is subtitles even if title has no sub keyword", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          results: [
            {
              title: "Horimiya",
              translation: { title: "Crunchyroll", type: "subtitles" },
              link: "//kodikplayer.com/seria/1",
            },
          ],
        }),
      });

      const sources = await provider.getSources!(
        { id: "shikimori:42897", title: "Horimiya" },
        mockContext
      );

      expect(sources).toHaveLength(1);
      expect(sources[0].translationType).toBe("SUB");
      expect(sources[0].translationName).toBe("Crunchyroll");
    });

    it("does not query shikimori_id when mediaRef belongs to a non-Shikimori catalog", async () => {
      mockFetch.mockImplementationOnce(async (url: string) => {
        expect(url).not.toContain("shikimori_id=99999");
        expect(url).toContain("title=Solo%20Leveling");
        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: [
              {
                title: "Solo Leveling",
                translation: { title: "Dubbing", type: "dubbing" },
                link: "//kodikplayer.com/seria/1",
              },
            ],
          }),
        };
      });

      const sources = await provider.getSources!(
        { id: "anilist:99999", title: "Solo Leveling" },
        mockContext
      );

      expect(sources).toHaveLength(1);
      expect(sources[0].translationType).toBe("DUB");
    });

    it("handles test probe failures gracefully without throwing", async () => {
      mockFetch.mockRejectedValue(new Error("Kodik connection timeout"));

      const res = await provider.test!(mockContext);
      expect(res.success).toBe(false);
      expect(res.error).toBeDefined();
    });

    it("handles IPC operations via __zenith_dispatch", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          results: [{ title: "Horimiya", link: "//kodik.info/seria/1" }],
        }),
      });

      // Bind global host mocks for dispatcher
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

      const raw = await dispatch(JSON.stringify({ type: "ProbeStatus" }));
      const result = JSON.parse(raw);
      expect(result.type).toBe("Success");
      expect(result.value.result.status).toBe("OK");
    });

    it("extracts poster URL from search results material_data", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          results: [
            {
              title: "Solo Leveling",
              link: "//kodik.info/seria/1",
              material_data: {
                poster_url: "https://shikimori.one/system/animes/original/54856.jpg",
              },
            },
          ],
        }),
      });

      const poster = await provider.getPoster!(
        { id: "shikimori:54856", title: "Solo Leveling" },
        mockContext
      );

      expect(poster).toBe("https://shikimori.one/system/animes/original/54856.jpg");
    });
  });

  describe("Catalog Operations", () => {
    it("searches catalog items via getSearch", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          results: [
            {
              id: "12345",
              title: "Horimiya",
              title_orig: "Horimiya",
              shikimori_id: "42897",
              year: 2021,
              material_data: {
                poster_url: "https://shikimori.one/poster.jpg",
                shikimori_rating: "8.2",
                episodes_total: "13",
              },
            },
          ],
        }),
      });

      const res = await provider.getSearch!("Horimiya", 1, 20, mockContext);
      expect(res.items).toHaveLength(1);
      expect(res.items[0].title).toBe("Horimiya");
      expect(res.items[0].mediaRef.id).toBe("shikimori:42897");
      expect(res.items[0].year).toBe(2021);
      expect(res.items[0].score).toBe(8.2);
      expect(res.items[0].totalEpisodes).toBe(13);
      expect(res.items[0].posterUrl).toBe("https://shikimori.one/poster.jpg");
    });

    it("gets anime details via getDetails", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          results: [
            {
              title: "Horimiya",
              title_orig: "Horimiya",
              year: 2021,
              material_data: {
                title: "Horimiya",
                description: "Story of Hori and Miyamura",
                poster_url: "https://shikimori.one/poster.jpg",
                shikimori_rating: "8.2",
                episodes_total: "13",
                genres: ["Романтика", "Комедия"],
              },
            },
          ],
        }),
      });

      const details = await provider.getDetails!(
        { id: "shikimori:42897", title: "Horimiya", externalIds: { shikimori: "42897" } },
        mockContext
      );

      expect(details.title).toBe("Horimiya");
      expect(details.description).toBe("Story of Hori and Miyamura");
      expect(details.score).toBe(8.2);
      expect(details.year).toBe(2021);
      expect(details.episodesCount).toBe(13);
      expect(details.genres).toEqual(["Романтика", "Комедия"]);
    });

    it("supports scraping mode for search when providerMode is SCRAPING", async () => {
      settings["providerMode"] = "SCRAPING";
      const sampleHtml = `
        <div class="serial-item">
          <a href="/serial/42897/horimiya">
            <img src="//kodik.info/poster.jpg" />
            <div class="title">Хоримия (Scraped)</div>
          </a>
        </div>
      `;
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => sampleHtml,
      });

      const res = await provider.getSearch!("Horimiya", 1, 20, mockContext);
      expect(res.items).toHaveLength(1);
      expect(res.items[0].title).toBe("Хоримия (Scraped)");
      expect(res.items[0].mediaRef.id).toBe("42897");
      expect(res.items[0].posterUrl).toBe("https://kodik.info/poster.jpg");
    });
  });
});

