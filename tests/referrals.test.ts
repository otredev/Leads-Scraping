import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { makeRefCode, referralLink, referrerStats, type Referrer } from "@/core/referrals";
import type { Client, Project } from "@/core/clients";
import { addPayout, createReferrer, deletePayout, listReferrers, publishReferrer, saveReferralSettings, syncWeb, updateReferrer } from "@/server/referrals";
import { createClient, createProject, updateProject } from "@/server/clients";
import { savePortalBrand } from "@/server/crm";
import { getStore } from "@/server/registry";
import { account } from "./helpers";

const ref = (over: Partial<Referrer> = {}): Referrer => ({
  id: "r1",
  code: "ANA123",
  name: "Ana",
  percent: 10,
  status: "active",
  source: "manual",
  payouts: [],
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  ...over,
});
const client = (over: Partial<Client>): Client => ({ id: "c1", name: "Cliente", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", ...over });
const project = (over: Partial<Project>): Project => ({
  id: "p1",
  clientId: "c1",
  name: "Web",
  status: "active",
  currency: "EUR",
  milestones: [],
  payments: [],
  time: [],
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  ...over,
});

describe("comisiones (código puro)", () => {
  it("cobra su % solo del primer proyecto de cada cliente, hasta su presupuesto, y resta lo pagado", () => {
    const r = ref({ payouts: [{ id: "x", date: "2026-02-01", amount: 30, currency: "EUR" }] });
    const clients = [client({ id: "c1", referrerId: "r1" }), client({ id: "c2", referrerId: "r1", referralPercent: 20 }), client({ id: "c3" })];
    const projects = [
      // Primer proyecto de c1: presupuesto 600; el pago de más (mantenimiento apuntado aquí) no cuenta.
      project({ id: "p1", clientId: "c1", budget: 600, createdAt: "2026-01-01T00:00:00Z", payments: [{ id: "a", amount: 500, date: "2026-01-10" }, { id: "b", amount: 250, date: "2026-02-10" }] }),
      // Segundo proyecto de c1 (mantenimiento): no cuenta.
      project({ id: "p1b", clientId: "c1", name: "Mantenimiento", createdAt: "2026-03-01T00:00:00Z", payments: [{ id: "m", amount: 80, date: "2026-03-10" }] }),
      project({ id: "p2", clientId: "c2", currency: "USD", payments: [{ id: "c", amount: 100, date: "2026-01-15" }] }),
      project({ id: "p3", clientId: "c3", payments: [{ id: "d", amount: 9999, date: "2026-01-15" }] }),
    ];
    const s = referrerStats(r, clients, projects);
    expect(s.clients).toHaveLength(2);
    expect(s.clients.find((c) => c.id === "c1")?.project?.id).toBe("p1");
    expect(s.earned).toEqual([
      { currency: "EUR", amount: 60 },
      { currency: "USD", amount: 20 },
    ]);
    expect(s.expected).toEqual([{ currency: "EUR", amount: 60 }]);
    expect(s.paidOut).toEqual([{ currency: "EUR", amount: 30 }]);
    expect(s.pending).toEqual([
      { currency: "EUR", amount: 30 },
      { currency: "USD", amount: 20 },
    ]);

    // Si eliges otro proyecto, cuenta ese y no el primero.
    const chosen = referrerStats(r, [client({ id: "c1", referrerId: "r1", referralProjectId: "p1b" })], projects);
    expect(chosen.earned).toEqual([{ currency: "EUR", amount: 8 }]);
  });

  it("genera códigos libres y enlaces", () => {
    expect(makeRefCode("María José", [], () => 0)).toBe("MARIAJAAA");
    expect(makeRefCode("María José", ["MARIAJAAA"], () => 0.99)).toMatch(/^MARIAJ[A-Z2-9]{3}$/);
    expect(referralLink("https://otredev.pages.dev/", "ANA123")).toBe("https://otredev.pages.dev/?ref=ANA123");
  });
});

describe("referidos en la app", () => {
  let run: <T>(fn: () => T) => T;
  const calls: { url: string; method: string; body?: string }[] = [];
  let webItems: unknown[] = [];

  beforeAll(async () => {
    run = (await account("Referidos")).run;
    process.env.PORTAL_URL = "https://portal.test";
    process.env.PORTAL_SECRET = "secreto-de-pruebas-123456";
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      calls.push({ url: String(url), method: init.method ?? "GET", body: init.body as string | undefined });
      if (String(url).includes("/api/web?")) return Response.json({ items: webItems, visits: { ANA2026: 7 } });
      if (String(url).includes("/api/health")) return Response.json({ ok: true, build: 5, missingTables: [] });
      return Response.json({ ok: true });
    });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    delete process.env.PORTAL_URL;
    delete process.env.PORTAL_SECRET;
  });

  it("enlaza clientes, fija su % y calcula lo generado y lo pagado", async () => {
    await run(async () => {
      await savePortalBrand({ brandName: "OtreDev", website: "https://otredev.pages.dev" });
      await saveReferralSettings({ terms: "Pago el día 5 de cada mes.", defaultPercent: 10 });
      expect((await getStore().getSettings()).referrals?.terms).toBe("Pago el día 5 de cada mes.");
      const r = await createReferrer({ name: "Ana", code: "ana2026", phone: "+57 300 1234567" });
      expect(r.code).toBe("ANA2026");
      expect(r.status).toBe("active");
      expect(r.percent).toBe(10);
      expect(r.link).toBe("https://otredev.pages.dev/?ref=ANA2026");
      expect(r.pageUrl).toMatch(/^https:\/\/portal\.test\/ref\/[A-Za-z0-9_-]{20,}$/);

      const c = (await createClient({ name: "Ferretería Pérez", referrerId: r.id })).client;
      expect(c.referrerId).toBe(r.id);
      expect(c.referralPercent).toBe(10);
      expect(c.channel).toBe("Referido");

      // Cambiar el % del referido solo afecta a clientes nuevos.
      await updateReferrer(r.id, { percent: 15 });
      expect((await getStore().getClient(c.id))?.referralPercent).toBe(10);

      const p = await createProject({ clientId: c.id, name: "Tienda online", currency: "EUR" });
      await updateProject(p.id, { addPayment: { amount: 1000, date: "2026-03-01", note: "PAGO-PRIVADO" } });
      await updateProject(p.id, { addPayment: { amount: 500, date: "2026-04-01" } });

      // Un proyecto posterior (mantenimiento) no genera comisión.
      const later = await createProject({ clientId: c.id, name: "Mantenimiento mensual", currency: "EUR" });
      await updateProject(later.id, { addPayment: { amount: 300, date: "2026-05-01" } });

      let view = (await listReferrers()).referrers.find((x) => x.id === r.id)!;
      expect(view.stats.earned).toEqual([{ currency: "EUR", amount: 150 }]);

      view = await addPayout(r.id, { amount: 100, date: "2026-04-05", note: "Marzo" });
      expect(view.stats.pending).toEqual([{ currency: "EUR", amount: 50 }]);
      const expense = (await getStore().listExpenses()).find((e) => e.id === view.payouts[0].expenseId);
      expect(expense).toMatchObject({ type: "acquisition", channel: "Referido", amount: 100 });

      // La página privada solo lleva nombres de clientes y comisiones.
      calls.length = 0;
      await publishReferrer(r.id, { force: true });
      const put = calls.find((x) => x.method === "PUT" && x.url.endsWith("/api/referrers/ANA2026"));
      expect(put).toBeDefined();
      expect(put!.body).toContain("Ferretería Pérez");
      expect(put!.body).toContain("Pago el día 5 de cada mes.");
      expect(put!.body).not.toContain("PAGO-PRIVADO");
      expect(put!.body).not.toContain("Tienda online");
      expect(put!.body).not.toContain("1000");

      view = await deletePayout(r.id, view.payouts[0].id);
      expect(view.payouts).toHaveLength(0);
      expect(await getStore().getExpense(expense!.id)).toBeUndefined();
    });
  });

  it("recoge contactos y solicitudes de la web sin duplicarlos", async () => {
    await run(async () => {
      const r = (await getStore().listReferrers()).find((x) => x.code === "ANA2026")!;
      webItems = [
        { seq: 1, id: "w1", kind: "contact", name: "Carlos", email: "Carlos@Example.com", company: "Panadería Sol", message: "Quiero una web", ref: "ANA2026", createdAt: "2026-05-01T10:00:00Z" },
        { seq: 2, id: "w2", kind: "referrer", name: "Luis Gómez", email: "luis@example.com", message: "Tengo muchos contactos", privacy: "2026-12-24", terms: "2026-12-20", createdAt: "2026-05-01T11:00:00Z" },
        { seq: 3, id: "w3", kind: "contact", name: "Marta", phone: "+57 301 7654321", message: "Sin referido", privacy: "2026-12-24", createdAt: "2026-05-02T09:00:00Z" },
      ];
      expect(await syncWeb({ force: true })).toEqual({ leads: 2, applications: 1 });
      expect(calls.some((c) => c.url.includes("/api/web?after=0"))).toBe(true);

      const leads = await getStore().listSavedLeads();
      const carlos = leads.find((l) => l.name === "Panadería Sol")!;
      expect(carlos.providerId).toBe("web");
      expect(carlos.emails).toEqual(["carlos@example.com"]);
      expect(carlos.referrerId).toBe(r.id);
      expect(carlos.color).toBe("green");
      expect(carlos.notes[0].text).toContain("Quiero una web");
      const settings = await getStore().getSettings();
      expect(carlos.tags.map((t) => settings.tags.find((x) => x.id === t)?.name).sort()).toEqual(["Referido", "Web"]);
      expect(leads.find((l) => l.name === "Marta")?.referrerId).toBeUndefined();

      // La aceptación de la política de privacidad queda en la ficha y en la nota.
      const marta = leads.find((l) => l.name === "Marta")!;
      expect(marta.extra.privacy).toEqual({ version: "2026-12-24", at: "2026-05-02T09:00:00Z" });
      expect(marta.phoneE164).toBe("+573017654321");
      expect(marta.notes[0].text).toContain("Aceptó la política de privacidad (versión 2026-12-24)");
      expect(carlos.extra.privacy).toBeUndefined();

      const pending = (await getStore().listReferrers()).find((x) => x.name === "Luis Gómez")!;
      expect(pending).toMatchObject({ status: "pending", source: "web", percent: 10 });
      expect(pending.token).toBeUndefined();
      expect(pending.application).toMatchObject({ at: "2026-05-01T11:00:00Z", privacy: "2026-12-24", terms: "2026-12-20" });
      expect((await getStore().getReferrer(r.id))?.visits).toBe(7);

      // El portal devuelve lo mismo (p. ej. el cursor no avanzó): no se duplica nada.
      await getStore().setMeta("web:cursor", 0);
      await syncWeb({ force: true });
      expect((await getStore().listReferrers()).filter((x) => x.name === "Luis Gómez")).toHaveLength(1);
      expect((await getStore().listSavedLeads()).filter((l) => l.name === "Panadería Sol")).toHaveLength(1);

      // Si vuelve a escribir sin la casilla (p. ej. una página antigua en caché), no se pierde la prueba.
      webItems = [{ seq: 4, id: "w4", kind: "contact", name: "Marta", phone: "+57 301 7654321", message: "Otra vez", createdAt: "2026-06-01T09:00:00Z" }];
      await syncWeb({ force: true });
      const again = (await getStore().listSavedLeads()).filter((l) => l.name === "Marta");
      expect(again).toHaveLength(1);
      expect(again[0].extra.privacy).toEqual({ version: "2026-12-24", at: "2026-05-02T09:00:00Z" });

      // Convertir el contacto en cliente lo deja enlazado al referido.
      const c = (await createClient({ fromLeadId: carlos.id })).client;
      expect(c).toMatchObject({ referrerId: r.id, channel: "Referido", contactName: "Carlos" });

      // Aprobar la solicitud crea su página privada.
      const approved = await updateReferrer(pending.id, { status: "active" });
      expect(approved.pageUrl).toBeDefined();
      expect(approved.application).toMatchObject({ privacy: "2026-12-24", terms: "2026-12-20" });
      webItems = [];
    });
  });
});
