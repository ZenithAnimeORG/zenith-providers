import { defineBookmarkImporter } from "@zenith-anime/sdk/bookmark-importer";
import { defineProvider } from "@zenith-anime/sdk/provider";
import type {
  ImportInstructionStep,
  ImportPreviewResult,
  RawImportEntry,
  UserMediaStatus,
} from "@zenith-anime/sdk";
import { BookmarkSource, ImportContext } from "@zenith-anime/sdk/bookmark-importer";
import "@zenith-anime/sdk/dispatcher";

export const ANIXART_INSTRUCTIONS: ImportInstructionStep[] = [
  {
    stepNumber: 1,
    title: "Откройте приложение Anixart",
    description: "Перейдите на вкладку «Профиль» и нажмите на иконку настроек в правом верхнем углу.",
  },
  {
    stepNumber: 2,
    title: "Экспортируйте списки",
    description: "Перейдите в раздел «Резервное копирование» и выберите «Экспорт списков в CSV».",
    note: "Убедитесь, что выбраны все нужные категории (Смотрю, В планах, Просмотрено и др.).",
  },
  {
    stepNumber: 3,
    title: "Загрузите файл для импорта",
    description: "Нажмите «Выбрать файл» ниже и укажите сохраненный CSV-файл для начала сопоставления.",
  },
];

const RATING_REGEX = /(\d+)\s*(?:из|\/)\s*(\d+)/i;
const YEAR_REGEX = /\b(19\d\d|20\d\d)\b/;

export function parseRating(ratingStr?: string | null): number | null {
  if (!ratingStr || !ratingStr.trim() || /не оценено/i.test(ratingStr)) {
    return null;
  }
  const match = ratingStr.match(RATING_REGEX);
  if (match) {
    const val = parseInt(match[1], 10);
    return isNaN(val) ? null : val;
  }
  const num = parseInt(ratingStr.trim(), 10);
  return isNaN(num) ? null : num;
}

export function extractYear(title: string): number | null {
  const match = title.match(YEAR_REGEX);
  if (match) {
    const val = parseInt(match[1], 10);
    return isNaN(val) ? null : val;
  }
  return null;
}

export function mapStatus(statusStr: string): UserMediaStatus {
  const s = statusStr.toLowerCase();
  if (s.includes("просмотр") || s.includes("complet")) return "COMPLETED";
  if (s.includes("план") || s.includes("plan")) return "PLANNED";
  if (s.includes("смотр") || s.includes("watch")) return "WATCHING";
  if (s.includes("брош") || s.includes("drop")) return "DROPPED";
  if (s.includes("отлож") || s.includes("hold")) return "ON_HOLD";
  return "WATCHING";
}

export function parseCsvLine(line: string, delimiter: string = ","): string[] {
  const result: string[] = [];
  let sb = "";
  let inQuotes = false;
  let i = 0;
  while (i < line.length) {
    const c = line[i];
    if (c === '"') {
      if (inQuotes) {
        if (i + 1 === line.length || line[i + 1] === delimiter) {
          inQuotes = false;
        } else if (i + 1 < line.length && line[i + 1] === '"') {
          sb += '"';
          i++;
        } else {
          sb += '"';
        }
      } else {
        if (sb.length === 0) {
          inQuotes = true;
        } else {
          sb += '"';
        }
      }
    } else if (c === delimiter && !inQuotes) {
      result.push(sb.trim());
      sb = "";
    } else {
      sb += c;
    }
    i++;
  }
  result.push(sb.trim());
  return result;
}

export function parseAnixartCsv(csvContent: string): RawImportEntry[] {
  if (!csvContent || !csvContent.trim()) return [];

  const text = csvContent.replace(/^\uFEFF/, "");
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length <= 1) return [];

  const headerLine = lines[0];
  const semiCount = (headerLine.match(/;/g) || []).length;
  const commaCount = (headerLine.match(/,/g) || []).length;
  const delimiter = semiCount > commaCount ? ";" : ",";

  const headerParts = parseCsvLine(headerLine, delimiter).map((h) =>
    h.trim().replace(/^"|"$/g, "").toLowerCase()
  );

  const colMap: Record<string, number> = {};
  headerParts.forEach((name, idx) => {
    colMap[name] = idx;
  });

  const rusIdx =
    colMap["русское название"] ??
    colMap["russian_name"] ??
    colMap["russian"] ??
    colMap["название"] ??
    1;
  const origIdx =
    colMap["оригинальное название"] ??
    colMap["original_name"] ??
    colMap["original"] ??
    2;
  const statusIdx =
    colMap["статус просмотра"] ??
    colMap["status"] ??
    undefined;
  const ratingIdx =
    colMap["моя оценка"] ??
    colMap["оценка"] ??
    colMap["rating"] ??
    colMap["score"] ??
    6;

  for (const k of Object.keys(colMap)) {
    if (statusIdx === undefined && k.includes("статус")) {
      // fallback
    }
  }

  const entries: RawImportEntry[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const parts = parseCsvLine(line, delimiter);
    if (parts.length < 2) continue;

    const rawRussian = parts[rusIdx] ? parts[rusIdx].replace(/^"|"$/g, "").trim() : "";
    const rawOriginal = parts[origIdx] ? parts[origIdx].replace(/^"|"$/g, "").trim() : "";

    if (!rawRussian && !rawOriginal) continue;

    const title = rawRussian || rawOriginal;
    const originalTitle = rawRussian && rawOriginal ? rawOriginal : undefined;

    const rawStatus =
      statusIdx !== undefined
        ? parts[statusIdx]
        : parts.length >= 6
          ? parts[5]
          : parts[parts.length - 1];
    const targetStatus = mapStatus(rawStatus ? rawStatus.replace(/^"|"$/g, "").trim() : "");

    const ratingRaw = parts[ratingIdx] ? parts[ratingIdx].replace(/^"|"$/g, "").trim() : null;
    const rating = parseRating(ratingRaw);

    const year = extractYear(title) ?? (originalTitle ? extractYear(originalTitle) : null);

    entries.push({
      title,
      originalTitle: originalTitle ?? undefined,
      releaseYear: year ?? undefined,
      watchedEpisodes: 0,
      totalEpisodes: undefined,
      targetStatus,
      rating: rating ?? undefined,
    });
  }

  return entries;
}

export const importer = defineBookmarkImporter({
  supportedExtensions: ["csv", ".csv"],
  instructions: ANIXART_INSTRUCTIONS,

  async preview(source: BookmarkSource): Promise<ImportPreviewResult> {
    const sample = await source.readHeaderAndSample(10);
    return {
      format: "csv",
      rows: sample,
      totalDetectedCount: undefined,
    };
  },

  async *readBookmarks(source: BookmarkSource, context: ImportContext) {
    const text = await source.readText();
    const entries = parseAnixartCsv(text);
    for (const entry of entries) {
      yield context.bookmark(entry);
    }
  },
});

defineProvider({
  async test() {
    return {
      success: true,
      message: "Anixart CSV import provider operational",
      latencyMs: 0,
    };
  },

  async probeStatus() {
    return {
      status: "OK",
      isOperational: true,
      details: { format: "CSV" },
      latencyMs: 0,
    };
  },

  async executeAction(actionId) {
    if (actionId === "ping") {
      return "Anixart CSV import provider ready";
    }
    throw new Error(`Unsupported action: ${actionId}`);
  },
});

export default importer;
