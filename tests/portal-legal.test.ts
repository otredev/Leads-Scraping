import { describe, expect, it } from "vitest";
import { isSpain } from "@/core/portal";
import { savePortalBrand } from "@/server/crm";
import { buildSite } from "@/server/portal";
import { account } from "./helpers";

/** Datos legales que se publican en el portal según el país. */
describe("datos legales del portal", () => {
  it("reconoce España escrita de varias formas", () => {
    for (const c of ["España", " espana ", "Spain", "ES"]) expect(isSpain(c)).toBe(true);
    for (const c of ["Estados Unidos", "Colombia", "", undefined]) expect(isSpain(c)).toBe(false);
  });

  it("solo publica la identificación fiscal en España", async () => {
    const acc = await account("Legal");
    await acc.run(async () => {
      const data = { brandName: "Estudio", legalName: "Ana Pérez", taxId: "123-45-6789", legalAddress: "1 Main St" };
      await savePortalBrand({ ...data, country: "Estados Unidos" });
      expect((await buildSite()).legal).toEqual({ country: "Estados Unidos", holder: "Ana Pérez", address: "1 Main St" });
      await savePortalBrand(data);
      expect((await buildSite()).legal.taxId).toBeUndefined();
      await savePortalBrand({ ...data, country: "España" });
      expect((await buildSite()).legal.taxId).toBe("123-45-6789");
    });
  });
});
