import * as esbuild from "esbuild";
import * as fs from "node:fs";
import * as path from "node:path";

const atobBanner = `
if (typeof globalThis !== "undefined") {
  const b64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";
  if (typeof globalThis.atob === "undefined") {
    globalThis.atob = function(input) {
      const str = String(input ?? "").replace(/[\\t\\n\\f\\r ]+/g, "").replace(/=+$/, "");
      let out = "";
      for (let i = 0; i < str.length; ) {
        const b0 = b64.indexOf(str.charAt(i++));
        const b1 = b64.indexOf(str.charAt(i++));
        const b2 = b64.indexOf(str.charAt(i++));
        const b3 = b64.indexOf(str.charAt(i++));
        if (b0 < 0 || b1 < 0) break;
        out += String.fromCharCode((b0 << 2) | (b1 >> 4));
        if (b2 >= 0) out += String.fromCharCode(((b1 & 15) << 4) | (b2 >> 2));
        if (b3 >= 0) out += String.fromCharCode(((b2 & 3) << 6) | b3);
      }
      return out;
    };
  }
  if (typeof globalThis.btoa === "undefined") {
    globalThis.btoa = function(input) {
      const str = String(input ?? "");
      let out = "";
      for (
        let block = 0, charCode = 0, idx = 0, map = b64;
        str.charAt(idx | 0) || ((map = "="), idx % 1);
        out += map.charAt(63 & (block >> (8 - (idx % 1) * 8)))
      ) {
        charCode = str.charCodeAt((idx += 3 / 4));
        if (charCode > 0xff) {
          throw new Error("btoa failed: string contains character outside Latin1 range");
        }
        block = (block << 8) | charCode;
      }
      return out;
    };
  }
}
`;

const providersDir = path.resolve("providers");
const entries = fs.readdirSync(providersDir, { withFileTypes: true });

const targetProviders = entries
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .filter((name) => {
    const entryFile = path.join(providersDir, name, "src", "index.ts");
    return fs.existsSync(entryFile);
  });

console.log(`[build] Found ${targetProviders.length} TypeScript provider(s): ${targetProviders.join(", ")}`);

const MAX_BUNDLE_BYTES = 5 * 1024 * 1024; // 5 MiB ceiling

const builtinSecretsDefine = {
  __ZENITH_KODIK_TOKEN__: JSON.stringify(process.env.KODIK_TOKEN ?? ""),
  __ZENITH_KODIK_FALLBACK_TOKENS__: JSON.stringify(process.env.KODIK_FALLBACK_TOKENS ?? ""),
  __ZENITH_YUMMY_PUBLIC_TOKEN__: JSON.stringify(process.env.YUMMY_PUBLIC_TOKEN ?? ""),
  __ZENITH_YUMMY_PRIVATE_TOKEN__: JSON.stringify(process.env.YUMMY_PRIVATE_TOKEN ?? ""),
  __ZENITH_ANIME_SKIP_CLIENT_ID__: JSON.stringify(process.env.ANIME_SKIP_CLIENT_ID ?? ""),
  __ZENITH_OPENSUBTITLES_API_KEY__: JSON.stringify(process.env.OPENSUBTITLES_API_KEY ?? ""),
  __ZENITH_THEINTRODB_API_KEY__: JSON.stringify(process.env.THEINTRODB_API_KEY ?? ""),
};

for (const provider of targetProviders) {
  const providerDir = path.join(providersDir, provider);
  const entryPoint = path.join(providerDir, "src", "index.ts");
  const outDir = path.join(providerDir, "dist");
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }
  const outFile = path.join(outDir, "index.js");

  console.log(`[build] Bundling ${provider} -> ${outFile}...`);
  await esbuild.build({
    entryPoints: [entryPoint],
    bundle: true,
    outfile: outFile,
    format: "iife",
    target: "es2020",
    platform: "browser",
    conditions: ["browser", "import"],
    minify: true,
    define: builtinSecretsDefine,
    banner: {
      js: atobBanner,
    },
    metafile: true,
  });

  const stat = fs.statSync(outFile);
  const sizeKiB = (stat.size / 1024).toFixed(1);
  console.log(`[build] Built ${provider}: ${sizeKiB} KiB`);

  if (stat.size > MAX_BUNDLE_BYTES) {
    console.error(`[build] Error: ${provider} bundle size ${stat.size} exceeds 5 MiB ceiling`);
    process.exit(1);
  }
}

console.log("[build] All TypeScript providers bundled successfully.");
