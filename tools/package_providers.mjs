import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";
import * as crypto from "node:crypto";
import { validateManifest, validateEnvelope } from "@zenith/sdk/package";

function createZip(entries) {
  const localHeaders = [];
  const centralHeaders = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, "utf-8");
    const compressed = zlib.deflateRawSync(data);
    const crc = zlib.crc32(data);

    // Local file header (30 bytes + name)
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8); // Deflate
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    localHeaders.push(local, compressed);

    // Central directory header (46 bytes + name)
    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    centralHeaders.push(central);
    offset += local.length + compressed.length;
  }

  const centralDirOffset = offset;
  let centralDirSize = 0;
  for (const c of centralHeaders) centralDirSize += c.length;

  // End of central directory (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(centralDirOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localHeaders, ...centralHeaders, eocd]);
}

const providersDir = path.resolve("providers");
const outDistDir = path.resolve("build", "distributions");
if (!fs.existsSync(outDistDir)) {
  fs.mkdirSync(outDistDir, { recursive: true });
}

const entries = fs.readdirSync(providersDir, { withFileTypes: true });
const targetProviders = entries
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .filter((name) => {
    const jsFile = path.join(providersDir, name, "dist", "index.js");
    return fs.existsSync(jsFile);
  });

console.log(`[package] Packaging ${targetProviders.length} provider(s)...`);

for (const provider of targetProviders) {
  const providerDir = path.join(providersDir, provider);
  const manifestPath = path.join(providerDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    console.error(`[package] Error: ${manifestPath} not found`);
    process.exit(1);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));

  // Discover and merge locales/*.json into manifest.i18n
  const localesDir = path.join(providerDir, "locales");
  if (fs.existsSync(localesDir) && fs.statSync(localesDir).isDirectory()) {
    manifest.i18n = manifest.i18n || {};
    const localeFiles = fs.readdirSync(localesDir).filter((f) => f.endsWith(".json"));
    for (const localeFile of localeFiles) {
      const lang = path.basename(localeFile, ".json");
      try {
        const localeData = JSON.parse(fs.readFileSync(path.join(localesDir, localeFile), "utf-8"));
        manifest.i18n[lang] = localeData;
      } catch (err) {
        console.warn(`[package] Warning: Failed to parse ${localeFile} for ${provider}: ${err.message}`);
      }
    }
  }

  const manifestValidation = validateManifest(manifest);
  if (!manifestValidation.valid) {
    console.error(`[package] Error: Invalid manifest for ${provider}:\n`, manifestValidation.errors.join("\n"));
    process.exit(1);
  }

  const entrypoint = manifest.entrypoint ?? "index.js";
  const entrypointPath = path.join(providerDir, "dist", entrypoint);
  if (!fs.existsSync(entrypointPath)) {
    console.error(`[package] Error: Entrypoint ${entrypointPath} not found.`);
    process.exit(1);
  }

  const manifestJsonBuffer = Buffer.from(JSON.stringify(manifest, null, 2), "utf-8");

  const zipEntries = [
    { name: "manifest.json", data: manifestJsonBuffer },
    { name: entrypoint, data: fs.readFileSync(entrypointPath) },
  ];

  const settingsName = manifest.settings ?? "settings.json";
  const settingsPath = path.join(providerDir, settingsName);
  if (fs.existsSync(settingsPath)) {
    zipEntries.push({ name: settingsName, data: fs.readFileSync(settingsPath) });
  }

  const iconName = manifest.icon ?? "icon.png";
  const iconPath = path.join(providerDir, iconName);
  if (fs.existsSync(iconPath)) {
    zipEntries.push({ name: iconName, data: fs.readFileSync(iconPath) });
  }

  const assetsDir = path.join(providerDir, "assets");
  if (fs.existsSync(assetsDir) && fs.statSync(assetsDir).isDirectory()) {
    for (const item of fs.readdirSync(assetsDir, { withFileTypes: true })) {
      if (item.isFile() && /\.(svg|png)$/i.test(item.name)) {
        zipEntries.push({
          name: `assets/${item.name}`,
          data: fs.readFileSync(path.join(assetsDir, item.name)),
        });
      }
    }
  }

  const envelopeValidation = validateEnvelope(
    zipEntries.map((e) => ({ name: e.name, size: e.data.length })),
    manifest
  );

  if (!envelopeValidation.valid) {
    console.error(`[package] Error: Invalid envelope for ${provider}:\n`, envelopeValidation.errors.join("\n"));
    process.exit(1);
  }

  const zipBuffer = createZip(zipEntries);
  const zpkPath = path.join(outDistDir, `${manifest.id}.zpk`);
  fs.writeFileSync(zpkPath, zipBuffer);

  const sha256 = crypto.createHash("sha256").update(zipBuffer).digest("hex");
  console.log(`[package] Packed ${manifest.name} (${manifest.id}) -> ${zpkPath}`);
  console.log(`[package] Archive size: ${(zipBuffer.length / 1024).toFixed(1)} KiB | SHA-256: ${sha256}`);
}

console.log("[package] Provider packaging completed successfully.");
