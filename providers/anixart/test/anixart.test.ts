import { describe, it, expect, beforeEach, vi } from "vitest";
import importerExport, {
  parseCsvLine,
  parseRating,
  extractYear,
  mapStatus,
  parseAnixartCsv,
  ANIXART_INSTRUCTIONS,
} from "../src/index.js";
import { handleZenithDispatch } from "@zenith-anime/sdk/dispatcher";

const importer = importerExport.definition;

describe("Anixart Import Provider (TypeScript)", () => {
  beforeEach(() => {
    // Re-verify registration on globalThis
    expect(globalThis.__zenith_bookmark_importer).toBeDefined();
  });

  describe("CSV Parsing & Utility Functions", () => {
    it("parses CSV lines with quotes and commas", () => {
      const line = '1,"Re:Zero, Starting Life","Re:Zero",Completed';
      const parts = parseCsvLine(line, ",");
      expect(parts).toEqual(["1", "Re:Zero, Starting Life", "Re:Zero", "Completed"]);
    });

    it("parses CSV lines with semicolons", () => {
      const line = '1;Врата Штейна;"Steins;Gate";completed;10';
      const parts = parseCsvLine(line, ";");
      expect(parts).toEqual(["1", "Врата Штейна", "Steins;Gate", "completed", "10"]);
    });

    it("parses ratings with different formats", () => {
      expect(parseRating("5 из 5")).toBe(5);
      expect(parseRating("4 / 5")).toBe(4);
      expect(parseRating("10")).toBe(10);
      expect(parseRating("Не оценено")).toBeNull();
      expect(parseRating("")).toBeNull();
      expect(parseRating(null)).toBeNull();
    });

    it("extracts release years from titles", () => {
      expect(extractYear("Бродяга Кэнсин (2023)")).toBe(2023);
      expect(extractYear("Магическая битва 2020")).toBe(2020);
      expect(extractYear("Атака титанов")).toBeNull();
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
  });

  describe("Anixart CSV Batch Parser", () => {
    it("returns empty array for empty input", () => {
      expect(parseAnixartCsv("")).toEqual([]);
      expect(parseAnixartCsv("header,col2")).toEqual([]);
    });

    it("parses full Anixart CSV export fixture", () => {
      const csv = `#,Русское название,Оригинальное название,Альтернативные названия,Добавлено в избранное,Статус просмотра,Моя оценка
1,"Re:Zero. Жизнь с нуля в альтернативном мире","Re:Zero kara Hajimeru Isekai Seikatsu","С нуля",Не добавлено,В планах,Не оценено
2,"Адзуманга Дайо","Azumanga Daioh",Не указаны,Не добавлено,Брошено,Не оценено
3,"Восхождение Героя щита","Tate no Yuusha no Nariagari",Не указаны,Не добавлено,Просмотрено,5 из 5
4,"Восхождение героя щита 4","Tate no Yuusha no Nariagari Season 4",Не указаны,Не добавлено,Смотрю,4 / 5
5,"Госпожа Кагуя 2","Kaguya-sama 2",Не указаны,Не добавлено,Отложено,5
6,"Бродяга Кэнсин (2023)","Rurouni Kenshin (2023)",Не указаны,Не добавлено,В планах,Не оценено
7,"Самый известный диктор","Saikyou no Shienshoku",Не указаны,Не добавлено,В планах,Не оценено`;

      const entries = parseAnixartCsv(csv);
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

    it("parses CSV with BOM prefix and semicolon delimiter", () => {
      const csv = '\uFEFF"id";"russian_name";"original_name";"status";"rating"\n1;"Врата Штейна";"Steins;Gate";"completed";"10"';
      const entries = parseAnixartCsv(csv);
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
      const mockSource: any = {
        async readHeaderAndSample(max: number) {
          return ["header1,header2", "val1,val2"].slice(0, max);
        },
      };

      const preview = await importer.preview(mockSource, {} as any);
      expect(preview.format).toBe("csv");
      expect(preview.rows).toHaveLength(2);
    });

    it("reads bookmarks and yields items via async generator", async () => {
      const csv = `#,Русское название,Оригинальное название,Альтернативные названия,Добавлено в избранное,Статус просмотра,Моя оценка
1,"Хоримия","Horimiya",Не указаны,Не добавлено,Просмотрено,5 из 5`;

      const mockSource: any = {
        async readText() {
          return csv;
        },
      };

      const mockContext: any = {
        bookmark: (b: any) => b,
        logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      };

      const results = [];
      for await (const b of importer.readBookmarks(mockSource, mockContext) as AsyncIterable<any>) {
        results.push(b);
      }

      expect(results).toHaveLength(1);
      expect(results[0].title).toBe("Хоримия");
      expect(results[0].originalTitle).toBe("Horimiya");
      expect(results[0].targetStatus).toBe("COMPLETED");
      expect(results[0].rating).toBe(5);
    });

    it("handles ImportReadBatch via __zenith_dispatch", async () => {
      const req = JSON.stringify({
        type: "ImportReadBatch",
        providerId: "anixart",
        lines: [
          "#,Русское название,Оригинальное название,Альтернативные названия,Добавлено в избранное,Статус просмотра,Моя оценка",
          '1,"Атака титанов","Shingeki no Kyojin",Не указаны,Не добавлено,Просмотрено,5',
        ],
      });

      const raw = await handleZenithDispatch(req);
      const res = JSON.parse(raw);
      expect(res.type).toBe("Success");
      expect(res.value.type).toBe("ImportData");
      expect(res.value.result.entries).toHaveLength(1);
      expect(res.value.result.entries[0].title).toBe("Атака титанов");
    });
  });
});
