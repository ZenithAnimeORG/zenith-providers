import { defineBookmarkImporter, type BookmarkSource, type ImportContext } from "@zenith-anime/sdk/bookmark-importer";
import { defineProvider } from "@zenith-anime/sdk/provider";
import {
  parseIntSafe,
  parseYear,
  runProbe,
  runTest,
  type ImportInstructionStep,
  type ImportPreviewResult,
  type RawImportEntry,
  type UserMediaStatus,
} from "@zenith-anime/sdk";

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

export function parseRating(ratingStr?: string | null): number | null {
  if (!ratingStr || !ratingStr.trim() || /не оценено/i.test(ratingStr)) {
    return null;
  }
  const match = ratingStr.match(RATING_REGEX);
  if (match) {
    return parseIntSafe(match[1]);
  }
  return parseIntSafe(ratingStr.trim());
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

function pickField(normalized: Record<string, string>, keys: readonly string[]): string {
  for (const key of keys) {
    const val = normalized[key];
    if (val !== undefined) return val.trim();
  }
  return "";
}

export function parseAnixartRow(row: Record<string, string>): RawImportEntry | null {
  const normalized: Record<string, string> = {};
  for (const [k, v] of Object.entries(row)) {
    normalized[k.trim().toLowerCase()] = v ?? "";
  }

  const rawRussian = pickField(normalized, ["русское название", "russian_name", "russian", "название"]);
  const rawOriginal = pickField(normalized, ["оригинальное название", "original_name", "original"]);

  if (!rawRussian && !rawOriginal) return null;

  const title = rawRussian || rawOriginal;
  const originalTitle = rawRussian && rawOriginal ? rawOriginal : undefined;

  let rawStatus = pickField(normalized, ["статус просмотра", "status"]);
  if (!rawStatus) {
    const statusKey = Object.keys(normalized).find((k) => k.includes("статус"));
    if (statusKey) {
      rawStatus = normalized[statusKey].trim();
    }
  }

  const ratingRaw = pickField(normalized, ["моя оценка", "оценка", "rating", "score"]);
  const rating = parseRating(ratingRaw);
  const year = parseYear(title) ?? (originalTitle ? parseYear(originalTitle) : null);

  return {
    title,
    originalTitle,
    releaseYear: year ?? undefined,
    watchedEpisodes: 0,
    totalEpisodes: undefined,
    targetStatus: mapStatus(rawStatus),
    rating: rating ?? undefined,
  };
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
    for await (const row of source.readCsvRows()) {
      const entry = parseAnixartRow(row);
      if (entry) {
        yield context.bookmark(entry);
      }
    }
  },
});

defineProvider({
  async test() {
    return runTest(async () => "Anixart CSV import provider operational");
  },

  async probeStatus() {
    return runProbe(async () => ({
      ok: true,
      details: { format: "CSV" },
    }));
  },

  async executeAction(actionId) {
    if (actionId === "ping") {
      return "Anixart CSV import provider ready";
    }
    throw new Error(`Unsupported action: ${actionId}`);
  },
});

export default importer;
