import { describe, it, expect } from "vitest";
import balancerExport from "../src/index.js";

describe("zenith-balancer", () => {
  const ctx = {} as any;

  it("normalizes single studio, type, and svg logoPath", async () => {
    const res = await balancerExport.definition.resolveTranslations!(
      ["AniLibria (озвучка)", "Субтитры (SUB)", "Оригинал"],
      ctx
    );

    expect(res["AniLibria (озвучка)"].studios[0]).toMatchObject({
      id: "anilibria",
      displayName: "AniLibria",
      shortName: "AL",
      type: "VO",
      logoPath: "assets/anilibria.svg",
    });

    expect(res["Субтитры (SUB)"].studios[0]).toMatchObject({
      id: "subtitles",
      displayName: "Субтитры",
      type: "SUB",
    });

    expect(res["Оригинал"].studios[0]).toMatchObject({
      id: "original",
      displayName: "Оригинал",
      type: "ORIGINAL",
    });
  });

  it("splits collaborations into multiple studios", async () => {
    const res = await balancerExport.definition.resolveTranslations!(
      ["AniLibria & Studio Band"],
      ctx
    );

    expect(res["AniLibria & Studio Band"].studios.map((s) => s.id)).toEqual([
      "anilibria",
      "studio_band",
    ]);
  });
});
