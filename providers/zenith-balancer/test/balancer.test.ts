import { describe, it, expect } from "vitest";
import { createTestContext } from "@zenith-anime/sdk/testing";
import balancerExport from "../src/index.js";

describe("zenith-balancer", () => {
  const ctx = createTestContext();

  it("normalizes single studio, type, and svg logoPath", async () => {
    const res = await balancerExport.definition.resolveTranslations!(
      ["AniLibria (озвучка)", "Субтитры (SUB)", "Оригинал"],
      ctx,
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
      ctx,
    );

    expect(res["AniLibria & Studio Band"].studios.map((s) => s.id)).toEqual([
      "anilibria",
      "studio_band",
    ]);
  });

  it("classifies custom studio types using SDK translation rules", async () => {
    const res = await balancerExport.definition.resolveTranslations!(
      ["MyTeam (сабы)", "StudioX (dubbing)", "Raw Japanese"],
      ctx,
    );

    expect(res["MyTeam (сабы)"].studios[0].type).toBe("SUB");
    expect(res["StudioX (dubbing)"].studios[0].type).toBe("DUB");
    expect(res["Raw Japanese"].studios[0].type).toBe("ORIGINAL");
  });
});
