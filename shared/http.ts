import type { ProviderContext } from "@zenith-anime/sdk";

export function normalizeBaseUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function resolveUrl(base: string, raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith("data:") || trimmed.startsWith("javascript:")) {
    return null;
  }
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  const cleanBase = normalizeBaseUrl(base);
  if (!cleanBase) return null;
  return trimmed.startsWith("/") ? `${cleanBase}${trimmed}` : `${cleanBase}/${trimmed}`;
}

export function buildMirrorList(
  primary: string | null | undefined,
  fallbacks: readonly string[],
): string[] {
  const seen = new Set<string>();
  const mirrors: string[] = [];
  for (const candidate of [primary, ...fallbacks]) {
    if (!candidate) continue;
    const normalized = normalizeBaseUrl(candidate);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      mirrors.push(normalized);
    }
  }
  return mirrors;
}

export async function safeJson<T = unknown>(res: { text(): Promise<string> }): Promise<T | null> {
  try {
    const text = await res.text();
    if (!text || !text.trim()) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export async function fetchWithMirrors<T>(
  mirrors: readonly string[],
  fn: (mirror: string) => Promise<T>,
  logger?: ProviderContext["logger"],
): Promise<{ mirror: string; result: T }> {
  const errors: string[] = [];
  for (const mirror of mirrors) {
    try {
      const result = await fn(mirror);
      return { mirror, result };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${mirror}: ${msg}`);
      logger?.warn?.(`Mirror failed (${mirror}): ${msg}`);
    }
  }
  throw new Error(`All mirrors failed (${errors.join("; ")})`);
}
