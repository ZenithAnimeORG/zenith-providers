import * as fs from "node:fs";
import * as path from "node:path";
import * as vm from "node:vm";

const TIMEOUT_MS = Number.parseInt(process.env.SMOKE_TIMEOUT_MS || "5000", 10);
const FILTER = process.argv.slice(2).map((s) => s.toLowerCase());

const ENV_SETTINGS = {
  kodik: {
    token: process.env.KODIK_TOKEN || "",
  },
  yummy: {
    public_token: process.env.YUMMY_PUBLIC_TOKEN || "",
    private_token: process.env.YUMMY_PRIVATE_TOKEN || "",
  },
  animeskip: {
    client_id: process.env.ANIME_SKIP_CLIENT_ID || "",
  },
  opensubtitles: {
    api_key: process.env.OPENSUBTITLES_API_KEY || "",
  },
  theintrodb: {
    api_key: process.env.THEINTRODB_API_KEY || "",
  },
};

function createLiveContext(providerName) {
  const settings = { ...(ENV_SETTINGS[providerName] || {}) };
  const storage = new Map();

  return {
    async fetch(url, init = {}) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        const res = await globalThis.fetch(url, {
          ...init,
          signal: controller.signal,
          redirect: "follow",
        });
        const bodyText = await res.text();
        return {
          ok: res.ok,
          status: res.status,
          statusText: res.statusText,
          headers: res.headers,
          url: res.url,
          async text() {
            return bodyText;
          },
          async json() {
            return JSON.parse(bodyText);
          },
        };
      } finally {
        clearTimeout(timer);
      }
    },
    async getSetting(key) {
      return settings[key] ?? null;
    },
    async setSetting(key, value) {
      settings[key] = value;
    },
    storage: {
      async get(key) {
        return storage.get(key) ?? null;
      },
      async set(key, value) {
        storage.set(key, value);
      },
      async remove(key) {
        storage.delete(key);
      },
    },
    logger: {
      debug() {},
      info() {},
      warn() {},
      error() {},
    },
  };
}

function loadBundledProvider(bundlePath) {
  const code = fs.readFileSync(bundlePath, "utf-8");
  const sandbox = {
    console,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    ArrayBuffer,
    DataView,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    JSON,
    Promise,
    Error,
    RegExp,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Symbol,
    Proxy,
    Reflect,
    atob: globalThis.atob,
    btoa: globalThis.btoa,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: bundlePath });
  return sandbox.__zenith_provider;
}

const SAMPLE_MEDIA = {
  id: "shikimori:42897",
  title: "Horimiya",
  alternateTitles: ["Хоримия", "Horimiya"],
  externalIds: {
    shikimori: "42897",
    mal: "42897",
    anilist: "124080",
  },
};

const providersDir = path.resolve("providers");
const dirs = fs
  .readdirSync(providersDir, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .filter((name) => fs.existsSync(path.join(providersDir, name, "dist", "index.js")))
  .filter((name) => FILTER.length === 0 || FILTER.includes(name.toLowerCase()))
  .sort();

if (dirs.length === 0) {
  console.error("[smoke] No built providers found. Run `npm run build` first.");
  process.exit(1);
}

console.log(`[smoke] Running live checks against ${dirs.length} provider(s) (timeout=${TIMEOUT_MS}ms)...\n`);

async function runProviderSmoke(name) {
  const manifest = JSON.parse(fs.readFileSync(path.join(providersDir, name, "manifest.json"), "utf-8"));
  const caps = manifest.capabilities || [];
  const bundlePath = path.join(providersDir, name, "dist", "index.js");
  const provider = loadBundledProvider(bundlePath);
  const ctx = createLiveContext(name);

  const row = {
    name,
    caps: caps.join(","),
    test: "SKIP",
    probe: "SKIP",
    extra: "-",
    latencyMs: 0,
    note: "",
  };

  if (!provider) {
    row.test = "FAIL";
    row.note = "__zenith_provider not registered";
    return row;
  }

  const started = Date.now();
  try {
    if (typeof provider.test === "function") {
      const tRes = await provider.test(ctx);
      row.test = tRes?.success ? "PASS" : "FAIL";
      row.note = tRes?.success ? tRes.message || "" : tRes?.error || tRes?.message || "Failed";
    }
  } catch (err) {
    row.test = "ERR";
    row.note = err instanceof Error ? err.message : String(err);
  }

  try {
    if (typeof provider.probeStatus === "function") {
      const pRes = await provider.probeStatus(ctx);
      row.probe = pRes?.status || (pRes?.isOperational ? "OK" : "ERROR");
    }
  } catch {
    row.probe = "ERR";
  }

  try {
    if (caps.includes("CATALOG") && typeof provider.getSearch === "function") {
      const sr = await provider.getSearch("Horimiya", 1, 3, ctx);
      row.extra = `search=${sr?.items?.length ?? 0}`;
    } else if (caps.includes("BALANCER") && typeof provider.resolveTranslations === "function") {
      const br = await provider.resolveTranslations(["AniLibria", "Studio Band", "Crunchyroll Sub"], ctx);
      row.extra = `balanced=${Object.keys(br || {}).length}`;
    } else if (caps.includes("TORRENT_SOURCE") && typeof provider.searchTorrents === "function") {
      const tr = await provider.searchTorrents(SAMPLE_MEDIA, ctx);
      row.extra = `torrents=${tr?.length ?? 0}`;
    } else if (caps.includes("SKIP_TIMINGS") && typeof provider.getSkipTimings === "function") {
      const sk = await provider.getSkipTimings(SAMPLE_MEDIA, 1, ctx);
      row.extra = `skips=${sk?.length ?? 0}`;
    } else if (caps.includes("MEDIA_SOURCE") && typeof provider.getSources === "function") {
      const ms = await provider.getSources(SAMPLE_MEDIA, ctx);
      row.extra = `sources=${ms?.length ?? 0}`;
    } else if (caps.includes("SUBTITLES") && typeof provider.searchSubtitles === "function") {
      const sub = await provider.searchSubtitles("Horimiya", "en,ru", 1, 1, ctx);
      row.extra = `subs=${sub?.length ?? 0}`;
    }
  } catch (err) {
    row.extra = `err:${(err instanceof Error ? err.message : String(err)).slice(0, 40)}`;
  }

  row.latencyMs = Date.now() - started;
  return row;
}

const PROVIDER_TIMEOUT_MS = Number.parseInt(process.env.SMOKE_PROVIDER_TIMEOUT_MS || "15000", 10);

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const results = await Promise.all(
  dirs.map(async (name) => {
    const row = await withTimeout(runProviderSmoke(name), PROVIDER_TIMEOUT_MS, name).catch((err) => ({
      name,
      caps: "",
      test: "TIMEOUT",
      probe: "TIMEOUT",
      extra: "-",
      latencyMs: PROVIDER_TIMEOUT_MS,
      note: err instanceof Error ? err.message : String(err),
    }));
    console.log(
      `${row.name.padEnd(16)} test=${row.test.padEnd(7)} probe=${String(row.probe).padEnd(8)} ${row.extra.padEnd(16)} ${String(row.latencyMs).padStart(5)}ms  ${row.note.slice(0, 90)}`,
    );
    return row;
  }),
);

const passed = results.filter((r) => r.test === "PASS").length;
console.log(`\n[smoke] Summary: ${passed}/${results.length} passed test().`);
process.exit(0);
