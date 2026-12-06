export function parseIntSafe(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.trunc(raw);
  if (typeof raw === "string") {
    const m = raw.match(/-?\d+/);
    if (m) {
      const n = Number.parseInt(m[0], 10);
      if (Number.isFinite(n)) return n;
    }
  }
  return undefined;
}

export function parseFloatSafe(raw: unknown): number | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const m = raw.replace(",", ".").match(/-?\d+(?:\.\d+)?/);
    if (m) {
      const n = Number.parseFloat(m[0]);
      if (Number.isFinite(n)) return n;
    }
  }
  return undefined;
}

export function parseYear(raw: unknown): number | undefined {
  if (typeof raw === "number" && raw >= 1900 && raw <= 2100) return Math.trunc(raw);
  if (typeof raw === "string") {
    const m = raw.match(/\b(19\d{2}|20\d{2})\b/);
    if (m) return Number.parseInt(m[1], 10);
  }
  return undefined;
}

export function parseSizeBytes(raw: string | null | undefined): number {
  if (!raw) return 0;
  const normalized = raw.replace(/\u00A0/g, " ").replace(",", ".").trim();
  const m = normalized.match(/(\d+(?:\.\d+)?)\s*(tb|tib|gb|gib|mb|mib|kb|kib|b|тб|гб|мб|кб|б)\b/i);
  if (!m) return 0;
  const value = Number.parseFloat(m[1]);
  if (!Number.isFinite(value) || value < 0) return 0;
  const unit = m[2].toLowerCase();
  if (unit === "tb" || unit === "tib" || unit === "тб") return Math.round(value * 1024 ** 4);
  if (unit === "gb" || unit === "gib" || unit === "гб") return Math.round(value * 1024 ** 3);
  if (unit === "mb" || unit === "mib" || unit === "мб") return Math.round(value * 1024 ** 2);
  if (unit === "kb" || unit === "kib" || unit === "кб") return Math.round(value * 1024);
  return Math.round(value);
}

export function detectQuality(title: string | null | undefined): string | undefined {
  if (!title) return undefined;
  const lower = title.toLowerCase();
  if (/\b(2160p|4k|uhd)\b/.test(lower)) return "2160p";
  if (/\b(1080p|fhd|full\s*hd|bdrip\s*1080)\b/.test(lower)) return "1080p";
  if (/\b(720p|hd)\b/.test(lower)) return "720p";
  if (/\b(480p|dvdrip)\b/.test(lower)) return "480p";
  if (/\b360p\b/.test(lower)) return "360p";
  return undefined;
}
