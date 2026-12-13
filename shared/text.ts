import type { MediaRef } from "@zenith-anime/sdk";

export function cleanText(text: string | null | undefined): string {
  if (!text) return "";
  return text.replace(/\s+/g, " ").trim();
}

export function stripHtml(html: string | null | undefined): string {
  if (!html) return "";
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function normalizeTitle(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[\[\(][^\]\)]*[\]\)]/g, " ")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function titleSimilarity(a: string, b: string): number {
  const na = normalizeTitle(a);
  const nb = normalizeTitle(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) {
    const ratio = Math.min(na.length, nb.length) / Math.max(na.length, nb.length);
    return 0.75 + ratio * 0.2;
  }

  const tokensA = new Set(na.split(" ").filter((t) => t.length > 1));
  const tokensB = new Set(nb.split(" ").filter((t) => t.length > 1));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let intersection = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection++;
  }
  const union = tokensA.size + tokensB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

export function extractQueryCandidates(mediaRef: MediaRef, preferRussian = false): string[] {
  const ref = mediaRef as MediaRef & {
    originalTitle?: string;
    russianTitle?: string;
    englishTitle?: string;
    romajiTitle?: string;
    synonyms?: string[];
  };

  const ordered = preferRussian
    ? [ref.russianTitle, ref.title, ref.originalTitle, ref.englishTitle, ref.romajiTitle, ...(ref.alternateTitles ?? []), ...(ref.synonyms ?? [])]
    : [ref.title, ref.originalTitle, ref.englishTitle, ref.romajiTitle, ref.russianTitle, ...(ref.alternateTitles ?? []), ...(ref.synonyms ?? [])];

  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of ordered) {
    const cleaned = cleanText(item);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}
