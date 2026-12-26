import { describe, it, expect, beforeEach } from "vitest";
import importerExport, {
  ANIXART_INSTRUCTIONS,
  mapStatus,
  parseAnixartRow,
  parseRating,
} from "../src/index.js";
import type { RawImportEntry } from "@zenith-anime/sdk";
import {
  createMockBookmarkSource,
  createMockImportContext,
  dispatchOperation,
} from "@zenith-anime/sdk/testing";

const importer = importerExport.definition;

async function readAllBookmarks(csv: string): Promise<RawImportEntry[]> {
  const source = createMockBookmarkSource(csv);
  const ctx = createMockImportContext("anixart");
  const entries: RawImportEntry[] = [];
  for await (const entry of importer.readBookmarks(source, ctx) as AsyncIterable<RawImportEntry>) {
    entries.push(entry);
  }
  return entries;
}

describe("Anixart Import Provider", () => {
  beforeEach(() => {
    expect(globalThis.__zenith_bookmark_importer).toBeDefined();
  });

  describe("Utility Functions", () => {
    it("parses ratings with different formats", () => {
      expect(parseRating("5 из 5")).toBe(5);
      expect(parseRating("4 / 5")).toBe(4);
      expect(parseRating("10")).toBe(10);
      expect(parseRating("Не оценено")).toBeNull();
      expect(parseRating("")).toBeNull();
      expect(parseRating(null)).toBeNull();
    });

    it("maps russian and english statuses accurately", () => {
      expect(mapStatus("Просмотрено")).toBe("COMPLETED");
      expect(mapStatus("completed")).toBe("COMPLETED");
      expect(mapStatus("В планах")).toBe("PLANNED");
      expect(mapStatus("plan to watch")).toBe("PLANNED");
      expect(mapStatus("Смотрю")).toBe("WATCHING");
      expect(mapStatus("watching")).toBe("WATCHING");
      expect(mapStatus("Брошено")).toBe("DROPPED");
      expect(mapStatus("dropped")).toBe("DROPPED");
      expect(mapStatus("Отложено")).toBe("ON_HOLD");
      expect(mapStatus("on hold")).toBe("ON_HOLD");
    });

    it("resolves fallback status header containing 'статус'", () => {
      const entry = parseAnixartRow({
        "Русское название": "Бродяга Кэнсин (2023)",
        "Оригинальное название": "Rurouni Kenshin (2023)",
        "Статус списка": "Просмотрено",
        "Оценка": "5 из 5",
      });
      expect(entry).not.toBeNull();
      expect(entry?.targetStatus).toBe("COMPLETED");
      expect(entry?.releaseYear).toBe(2023);
      expect(entry?.rating).toBe(5);
    });
  });

  describe("CSV Streaming & Parsing", () => {
    it("returns empty array for empty or header-only input", async () => {
      expect(await readAllBookmarks("")).toEqual([]);
      expect(await readAllBookmarks("header,col2")).toEqual([]);
    });

    it("parses full Anixart CSV export fixture", async () => {
      const csv = `#,Русское название,Оригинальное название,Альтернативные названия,Добавлено в избранное,Статус просмотра,Моя оценка
1,"Re:Zero. Жизнь с нуля в альтернативном мире","Re:Zero kara Hajimeru Isekai Seikatsu","С нуля",Не добавлено,В планах,Не оценено
2,"Адзуманга Дайо","Azumanga Daioh",Не указаны,Не добавлено,Брошено,Не оценено
3,"Восхождение Героя щита","Tate no Yuusha no Nariagari",Не указаны,Не добавлено,Просмотрено,5 из 5
4,"Восхождение героя щита 4","Tate no Yuusha no Nariagari Season 4",Не указаны,Не добавлено,Смотрю,4 / 5
5,"Госпожа Кагуя 2","Kaguya-sama 2",Не указаны,Не добавлено,Отложено,5
6,"Бродяга Кэнсин (2023)","Rurouni Kenshin (2023)",Не указаны,Не добавлено,В планах,Не оценено
7,"Самый известный диктор","Saikyou no Shienshoku",Не указаны,Не добавлено,В планах,Не оценено`;

      const entries = await readAllBookmarks(csv);
      expect(entries).toHaveLength(7);

      expect(entries[0].title).toBe("Re:Zero. Жизнь с нуля в альтернативном мире");
      expect(entries[0].originalTitle).toBe("Re:Zero kara Hajimeru Isekai Seikatsu");
      expect(entries[0].targetStatus).toBe("PLANNED");
      expect(entries[0].rating).toBeUndefined();

      expect(entries[1].title).toBe("Адзуманга Дайо");
      expect(entries[1].targetStatus).toBe("DROPPED");

      expect(entries[2].title).toBe("Восхождение Героя щита");
      expect(entries[2].targetStatus).toBe("COMPLETED");
      expect(entries[2].rating).toBe(5);

      expect(entries[3].targetStatus).toBe("WATCHING");
      expect(entries[3].rating).toBe(4);

      expect(entries[4].targetStatus).toBe("ON_HOLD");
      expect(entries[4].rating).toBe(5);

      expect(entries[5].releaseYear).toBe(2023);
      expect(entries[6].title).toBe("Самый известный диктор");
    });

    it("parses CSV with BOM prefix and semicolon delimiter", async () => {
      const csv =
        '\uFEFF"id";"russian_name";"original_name";"status";"rating"\n1;"Врата Штейна";"Steins;Gate";"completed";"10"';
      const entries = await readAllBookmarks(csv);
      expect(entries).toHaveLength(1);
      expect(entries[0].title).toBe("Врата Штейна");
      expect(entries[0].originalTitle).toBe("Steins;Gate");
      expect(entries[0].targetStatus).toBe("COMPLETED");
      expect(entries[0].rating).toBe(10);
    });
  });

  describe("Bookmark Importer Operations & Dispatcher", () => {
    it("provides instructions and supported extensions", () => {
      expect(importer.instructions).toEqual(ANIXART_INSTRUCTIONS);
      expect(importer.supportedExtensions).toContain("csv");
    });

    it("generates preview from source sample", async () => {
      const source = createMockBookmarkSource(["header1,header2", "val1,val2"]);
      const preview = await importer.preview(source, createMockImportContext("anixart"));
      expect(preview.format).toBe("csv");
      expect(preview.rows).toHaveLength(2);
    });

    it("handles ImportReadBatch via dispatchOperation", async () => {
      const res = await dispatchOperation({
        kind: "ImportReadBatch",
        providerId: "anixart",
        lines: [
          "#,Русское название,Оригинальное название,Альтернативные названия,Добавлено в избранное,Статус просмотра,Моя оценка",
          '1,"Атака титанов","Shingeki no Kyojin",Не указаны,Не добавлено,Просмотрено,5',
        ],
      });
      expect(res.kind).toBe("Success");
      if (res.kind === "Success") {
        const value = res.value as { kind: string; result: { entries: RawImportEntry[] } };
        expect(value.kind).toBe("ImportData");
        expect(value.result.entries).toHaveLength(1);
        expect(value.result.entries[0].title).toBe("Атака титанов");
      }
    });
  });
});
