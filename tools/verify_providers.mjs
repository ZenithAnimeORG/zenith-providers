import * as fs from "node:fs";
import * as path from "node:path";
import { validateManifest, validateEnvelope } from "@zenith/sdk/package";

function readZipEntries(buf) {
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    throw new Error("Invalid ZIP archive: End of Central Directory not found");
  }

  const numEntries = buf.readUInt16LE(eocdOffset + 8);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  const entries = [];
  let currentOffset = cdOffset;

  for (let i = 0; i < numEntries; i++) {
    if (buf.readUInt32LE(currentOffset) !== 0x02014b50) {
      throw new Error(`Corrupted Central Directory header at index ${i}`);
    }
    const uncompressedSize = buf.readUInt32LE(currentOffset + 24);
    const nameLength = buf.readUInt16LE(currentOffset + 28);
    const extraLength = buf.readUInt16LE(currentOffset + 30);
    const commentLength = buf.readUInt16LE(currentOffset + 32);

    const name = buf.toString("utf-8", currentOffset + 46, currentOffset + 46 + nameLength);
    entries.push({ name, size: uncompressedSize });

    currentOffset += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

const distDir = path.resolve("build", "distributions");
if (!fs.existsSync(distDir)) {
  console.error(`[verify] Error: ${distDir} does not exist`);
  process.exit(1);
}

const zpkFiles = fs.readdirSync(distDir).filter((f) => f.endsWith(".zpk"));
console.log(`[verify] Found ${zpkFiles.length} .zpk package(s) in ${distDir}`);

let failureCount = 0;

for (const zpkName of zpkFiles) {
  const zpkPath = path.join(distDir, zpkName);
  const buffer = fs.readFileSync(zpkPath);
  const entries = readZipEntries(buffer);

  // Find manifest
  const manifestEntry = entries.find((e) => e.name === "manifest.json");
  if (!manifestEntry) {
    console.error(`[verify] ${zpkName}: Missing manifest.json`);
    failureCount++;
    continue;
  }

  // Find manifest content from zip
  // Simple scan for manifest data in local entries
  let manifestObj = null;
  let offset = 0;
  while (offset < buffer.length - 30) {
    if (buffer.readUInt32LE(offset) === 0x04034b50) {
      const nameLen = buffer.readUInt16LE(offset + 26);
      const extraLen = buffer.readUInt16LE(offset + 28);
      const compSize = buffer.readUInt32LE(offset + 18);
      const entryName = buffer.toString("utf-8", offset + 30, offset + 30 + nameLen);
      const dataOffset = offset + 30 + nameLen + extraLen;
      if (entryName === "manifest.json") {
        const compData = buffer.subarray(dataOffset, dataOffset + compSize);
        // import zlib
        const { inflateRawSync } = await import("node:zlib");
        const rawJson = inflateRawSync(compData).toString("utf-8");
        manifestObj = JSON.parse(rawJson);
        break;
      }
      offset = dataOffset + compSize;
    } else {
      break;
    }
  }

  if (!manifestObj) {
    console.error(`[verify] ${zpkName}: Failed to read manifest.json content`);
    failureCount++;
    continue;
  }

  if (manifestObj.packageFormat === "zpk") {
    const validation = validateEnvelope(entries, manifestObj);
    if (!validation.valid) {
      console.error(`[verify] ${zpkName} envelope FAILED:\n` + validation.errors.join("\n"));
      failureCount++;
    } else {
      console.log(`[verify] ${zpkName} (${manifestObj.name} v${manifestObj.version}) [QuickJS] -> VALID`);
    }
  } else {
    console.error(`[verify] ${zpkName}: Unsupported packageFormat '${manifestObj.packageFormat}', expected 'zpk'`);
    failureCount++;
  }
}

if (failureCount > 0) {
  console.error(`[verify] ${failureCount} package(s) failed verification.`);
  process.exit(1);
} else {
  console.log("[verify] All packages verified successfully.");
}
