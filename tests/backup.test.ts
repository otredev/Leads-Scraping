import { readdir, readFile, writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { autoBackup, autoBackupStatus, exportBackup, importBackup } from "@/server/backup";
import { createClient } from "@/server/clients";
import { savePortalBrand } from "@/server/crm";
import { createDocument, documentAction, listEvents, updateDocument, verifyChain } from "@/server/documents";
import { getStore } from "@/server/registry";
import { account } from "./helpers";

/** Restaurar una copia no debe repetir números de factura, y la copia diaria se hace sola. */
describe("copia de seguridad", () => {
  const year = new Date().getFullYear();

  async function invoice(clientId: string) {
    const d = await createDocument({ type: "invoice", clientId });
    await updateDocument(d.id, { lines: [{ description: "x", quantity: 1, unitPrice: 10, vat: 21 }] });
    return documentAction(d.id, { action: "issue" });
  }

  for (const [name, withMeta] of [["con numeración", true], ["antigua, sin numeración", false]] as const) {
    it(`restaurar en una cuenta vacía sigue la numeración y la cadena (${name})`, async () => {
      const from = await account(`Origen${withMeta}`);
      const { backup, clientId } = await from.run(async () => {
        await savePortalBrand({ legalName: "Estudio SL", taxId: "B12345678", legalAddress: "Calle 1", country: "España" });
        const id = (await createClient({ name: "Cliente", taxId: "A87654321", address: "Calle 2" })).client.id;
        await invoice(id);
        await invoice(id);
        await createDocument({ type: "proposal", clientId: id });
        const b = JSON.parse(JSON.stringify(await exportBackup()));
        if (!withMeta) delete b.meta;
        return { backup: b, clientId: id };
      });

      const to = await account(`Destino${withMeta}`);
      await to.run(async () => {
        await savePortalBrand({ brandName: "El de ahora" });
        await importBackup(backup);
        // Los datos del negocio también vuelven, sin pisar los que ya tenga la cuenta.
        expect((await getStore().getSettings()).portal).toMatchObject({ legalName: "Estudio SL", brandName: "El de ahora" });
        await importBackup(backup); // repetirlo no cambia nada
        expect(await verifyChain()).toMatchObject({ ok: true, invoices: 2 });
        expect((await invoice(clientId)).number).toBe(`F${year}-0003`);
        expect(await verifyChain()).toMatchObject({ ok: true, invoices: 3 });
        expect((await createDocument({ type: "proposal", clientId })).number).toBe(`PRO-${year}-002`);
        if (withMeta) expect((await listEvents()).filter((e) => e.type === "issue")).toHaveLength(3);
      });
    });
  }

  it("guarda una copia al día por cuenta y borra las que sobran", async () => {
    const acc = await account("Diaria");
    process.env.BACKUP_KEEP = "3";
    await acc.run(async () => {
      await createClient({ name: "Uno" });
      for (let d = 1; d <= 5; d++) await autoBackup({ now: new Date(2026, 0, d, 12) });
      const s = await autoBackupStatus();
      expect(s).toMatchObject({ enabled: true, count: 3, keep: 3 });
      expect(s.dir).toContain(acc.user.dataKey);
      expect((await readdir(s.dir)).sort()).toEqual([3, 4, 5].map((d) => `leads-scraping-copia-2026-01-0${d}.json`));
      const file = `${s.dir}/leads-scraping-copia-2026-01-05.json`;
      expect(JSON.parse(await readFile(file, "utf8")).clients).toHaveLength(1);

      // La de hoy no se rehace sola, salvo que se pida.
      await writeFile(file, "marca");
      await autoBackup({ now: new Date(2026, 0, 5, 18) });
      expect(await readFile(file, "utf8")).toBe("marca");
      await autoBackup({ now: new Date(2026, 0, 5, 18), force: true });
      expect(JSON.parse(await readFile(file, "utf8")).app).toBe("leads-scraping");
    });
    delete process.env.BACKUP_KEEP;
  });
});
