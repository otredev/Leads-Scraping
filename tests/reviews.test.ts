import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createClient, createProject } from "@/server/clients";
import { guessPortfolio } from "@/core/reviews";
import { saveReferralSettings } from "@/server/referrals";
import { exportBackup, importBackup } from "@/server/backup";
import { createReview, deleteReview, listReviews, syncReviews, updateReview } from "@/server/reviews";
import { getStore } from "@/server/registry";
import type { PublicReview } from "@/core/reviews";
import { account } from "./helpers";

/** Reseñas: nada sale a la web sin aprobarlo y el email nunca se publica. */
describe("reseñas", () => {
  let run: <T>(fn: () => T) => T;
  let other: <T>(fn: () => T) => T;
  let items: unknown[] = [];
  let live: PublicReview[] | undefined;
  let down = false;
  const acks: number[] = [];
  const item = (over: object) => ({ seq: 1, id: "i1", name: "Rosa", email: "Rosa@Example.com", company: "Rose Services", rating: 5, text: "Muy buen trabajo, rápido.", lang: "es", privacy: "2026-12-24", createdAt: "2026-12-24T18:00:00.000Z", ...over });

  beforeAll(async () => {
    run = (await account("Principal")).run;
    other = (await account("Otra")).run;
    process.env.PORTAL_URL = "https://portal.test";
    process.env.PORTAL_SECRET = "secreto-de-pruebas-123456";
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      if (down) throw new Error("sin conexión");
      const u = new URL(String(url));
      if (u.pathname === "/projects.json") return Response.json([{ id: "lindav", title: "Linda V Beauty Salon", summary: { en: "x", es: "x" } }, { id: "dozen", title: "D Ozen", summary: { en: "x", es: "x" } }]);
      if (u.pathname === "/api/reviews" && init.method === "PUT") live = (JSON.parse(init.body as string) as { reviews: PublicReview[] }).reviews;
      else if (u.pathname === "/api/reviews/ack") acks.push((JSON.parse(init.body as string) as { upto: number }).upto);
      else if (u.pathname === "/api/reviews") return Response.json({ items: (items as { seq: number }[]).filter((i) => i.seq > Number(u.searchParams.get("after"))) });
      return Response.json({ ok: true, items: [], visits: {} });
    });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    delete process.env.PORTAL_URL;
    delete process.env.PORTAL_SECRET;
  });

  it("llega pendiente, sin publicarse ni duplicarse", () =>
    run(async () => {
      items = [item({}), item({ seq: 2, id: "i2", name: "Anónimo", email: "x@example.com", rating: 1, company: undefined })];
      expect(await syncReviews({ force: true })).toBe(2);
      expect(acks).toEqual([2]);
      expect(live).toBeUndefined();
      await getStore().setMeta("reviews:cursor", 0);
      expect(await syncReviews({ force: true })).toBe(0);
      const { reviews } = await listReviews();
      expect(reviews).toHaveLength(2);
      expect(reviews.every((r) => r.status === "pending")).toBe(true);
      expect(reviews.find((r) => r.name === "Rosa")?.consent).toEqual({ version: "2026-12-24", at: "2026-12-24T18:00:00.000Z" });
    }));

  it("publica solo las aprobadas, sin el email, y verifica al cliente", () =>
    run(async () => {
      await createClient({ name: "Rose Multi Services", email: "rosa@example.com" });
      const rosa = (await listReviews()).reviews.find((r) => r.name === "Rosa")!;
      expect(rosa.client?.name).toBe("Rose Multi Services");
      await updateReview(rosa.id, { status: "published", reply: "¡Gracias!" });
      expect(live).toEqual([{ id: rosa.id, name: "Rosa", company: "Rose Services", rating: 5, text: "Muy buen trabajo, rápido.", lang: "es", date: "2026-12-24", verified: true, reply: "¡Gracias!" }]);
      expect(JSON.stringify(live)).not.toContain("@");
      await expect(updateReview(rosa.id, { text: "Otra cosa" })).rejects.toThrow("no se pueden cambiar");
      await expect(updateReview(rosa.id, { rating: 4 })).rejects.toThrow("no se pueden cambiar");
    }));

  it("las destacadas van primero; al ocultar o borrar desaparecen de la web", () =>
    run(async () => {
      const old = await createReview({ name: "Luis", rating: 4, text: "Recomendado", origin: "Google", date: "2025-01-10", status: "published" });
      expect(live?.map((r) => r.name)).toEqual(["Rosa", "Luis"]);
      await updateReview(old.id, { pinned: true });
      expect(live?.map((r) => r.name)).toEqual(["Luis", "Rosa"]);
      expect(live?.[0].origin).toBe("Google");
      await updateReview(old.id, { status: "hidden" });
      expect(live?.map((r) => r.name)).toEqual(["Rosa"]);
      await deleteReview((await listReviews()).reviews.find((r) => r.name === "Rosa")!.id);
      expect(live).toEqual([]);
      await expect(createReview({ name: "X", rating: 6, text: "hola" })).rejects.toThrow("1 a 5");
    }));

  it("si el portal no responde, avisa y lo reintenta", () =>
    run(async () => {
      down = true;
      await createReview({ name: "Eva", rating: 5, text: "Genial", status: "published" });
      expect((await listReviews()).publishError).toBeTruthy();
      down = false;
      await syncReviews({ force: true });
      expect(live?.map((r) => r.name)).toEqual(["Eva"]);
      expect((await listReviews()).publishError).toBeUndefined();
    }));

  it("desde el portal llega con su cliente, su proyecto y la ficha de tu portafolio", () =>
    run(async () => {
      await saveReferralSettings({ siteUrl: "https://web.test" });
      const linda = (await createClient({ name: "Linda V Beauty Salon", contactName: "Linda", email: "linda@example.com" })).client;
      const p = await createProject({ clientId: linda.id, name: "Reservas online" });
      items = [item({ seq: 5, id: "p5", name: "Linda", company: "Linda V Beauty Salon", email: undefined, privacy: "abc123", clientId: linda.id, projectId: p.id })];
      expect(await syncReviews({ force: true })).toBe(1);
      const r = (await listReviews()).reviews.find((x) => x.name === "Linda")!;
      expect(r).toMatchObject({ source: "portal", status: "pending", client: { id: linda.id }, project: { id: p.id, name: "Reservas online" }, showsIn: "lindav" });
      await updateReview(r.id, { status: "published" });
      expect(live?.find((x) => x.name === "Linda")).toMatchObject({ project: "lindav", verified: true });
      await expect(updateReview(r.id, { text: "otra" })).rejects.toThrow("no se pueden cambiar");
    }));

  it("una de la web se asocia a mano, y el proyecto recuerda su ficha", () =>
    run(async () => {
      items = [item({ seq: 6, id: "w6", name: "Omar", email: "omar@example.com", company: undefined }), item({ seq: 7, id: "w7", name: "Omar", email: "omar@example.com", company: undefined })];
      await syncReviews({ force: true });
      const c = (await createClient({ name: "Finanzas Omar" })).client;
      const p = await createProject({ clientId: c.id, name: "Web" });
      const [a, b] = (await listReviews()).reviews.filter((x) => x.name === "Omar");
      expect(a.client).toBeUndefined();
      await updateReview(a.id, { projectId: p.id, portfolioId: "dozen", status: "published" });
      expect(live?.find((x) => x.id === a.id)).toMatchObject({ project: "dozen", verified: true });
      // La segunda del mismo proyecto va sola a la misma ficha; "" la saca de ella.
      await updateReview(b.id, { projectId: p.id, status: "published" });
      expect(live?.find((x) => x.id === b.id)?.project).toBe("dozen");
      await updateReview(b.id, { portfolioId: "" });
      expect(live?.find((x) => x.id === b.id)?.project).toBeUndefined();
      await updateReview(a.id, { projectId: null, portfolioId: "" });
      expect(live?.find((x) => x.id === a.id)).not.toHaveProperty("verified");
      await expect(updateReview(a.id, { projectId: "no-existe" })).rejects.toThrow("no existe");
      for (const x of [a, b]) await deleteReview(x.id);
      await deleteReview((await listReviews()).reviews.find((x) => x.name === "Linda")!.id);
    }));

  it("solo adivina la ficha si no hay dudas", () => {
    const items = [{ id: "a", title: "Food Truck" }, { id: "b", title: "Rose Multi Services Group" }, { id: "c", title: "Rose Garden" }];
    expect(guessPortfolio(items, ["ROSE Multi Services Group LLC"])).toBe("b");
    expect(guessPortfolio(items, ["Rose"])).toBeUndefined();
    expect(guessPortfolio(items, ["Otra cosa", undefined])).toBeUndefined();
  });

  it("otra cuenta no recibe ni toca las de tu web, y la copia de seguridad las incluye", async () => {
    await other(async () => {
      items = [item({ seq: 9, id: "i9" })];
      expect(await syncReviews({ force: true })).toBe(0);
      await createReview({ name: "Intruso", rating: 5, text: "Hola", status: "published" });
    });
    expect(live?.map((r) => r.name)).toEqual(["Eva"]);
    await run(async () => {
      const backup = await exportBackup();
      expect(backup.reviews?.some((r) => r.name === "Eva")).toBe(true);
      const id = backup.reviews!.find((r) => r.name === "Eva")!.id;
      await getStore().deleteReview(id);
      await importBackup(backup);
      expect((await getStore().getReview(id))?.name).toBe("Eva");
    });
  });

  it("el enlace se limpia, se publica y solo admite direcciones web", () =>
    run(async () => {
      const r = await createReview({ name: "Con enlace", rating: 5, text: "Bien", status: "published" });
      const shown = () => live?.find((x) => x.id === r.id);
      expect(shown()).not.toHaveProperty("link");
      expect((await updateReview(r.id, { link: " misitio.com/caso " })).link).toBe("https://misitio.com/caso");
      expect(shown()?.link).toBe("https://misitio.com/caso");
      for (const link of ["javascript:alert(1)", "data:text/html,x", "ftp://misitio.com", "https://u:p@misitio.com", "hola"]) await expect(updateReview(r.id, { link })).rejects.toThrow("enlace no es válido");
      expect((await updateReview(r.id, { reply: "Gracias" })).link).toBe("https://misitio.com/caso");
      await updateReview(r.id, { link: "" });
      expect(shown()).not.toHaveProperty("link");
      await deleteReview(r.id);
    }));
});
