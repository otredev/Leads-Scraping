import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { exportBackup, importBackup } from "@/server/backup";
import { createPortfolioItem, deletePortfolioItem, listPortfolio, portfolioImage, publishPortfolio, reorderPortfolio, updatePortfolioItem } from "@/server/portfolio";
import { saveReferralSettings } from "@/server/referrals";
import { getStore } from "@/server/registry";
import { portfolioSlug, type PublicProject } from "@/core/portfolio";
import { account } from "./helpers";

const jpg = (extra: string) => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(extra)]).toString("base64")}`;

/** Portafolio: manda la app, pero nunca se pierden los proyectos que ya tenía la web. */
describe("portafolio", () => {
  let run: <T>(fn: () => T) => T;
  let other: <T>(fn: () => T) => T;
  let site: unknown;
  let live: PublicProject[] | undefined;
  let down = false;
  const images = new Map<string, string>();
  const old = (id: string, title: string, over = {}) => ({ id, title, kind: "client", category: "client", image: `img/projects/${id}.jpg`, layout: "site", colors: ["#111111", "#222222"], featured: true, type: { en: "Website", es: "Sitio web" }, summary: { en: "Sum", es: "Res" }, challenge: { en: "C", es: "R" }, solution: { en: "S", es: "S" }, technologies: ["React"], url: "https://a.test/", ...over });

  beforeAll(async () => {
    run = (await account("Principal")).run;
    other = (await account("Otra")).run;
    process.env.PORTAL_URL = "https://portal.test";
    process.env.PORTAL_SECRET = "secreto-de-pruebas-123456";
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      const u = new URL(String(url));
      if (u.pathname === "/projects.json") return site ? Response.json(site) : new Response("", { status: 404 });
      if (down) throw new Error("sin conexión");
      if (u.pathname === "/api/portfolio/images") return Response.json({ ids: [...images.keys()] });
      if (u.pathname.startsWith("/api/portfolio/images/")) images.set(u.pathname.split("/").at(-1)!, (JSON.parse(init.body as string) as { data: string }).data);
      if (u.pathname === "/api/portfolio" && init.method === "PUT") {
        const body = JSON.parse(init.body as string) as { projects: PublicProject[]; images: string[] };
        live = body.projects;
        for (const id of [...images.keys()]) if (!body.images.includes(id)) images.delete(id);
      }
      return Response.json({ ok: true, items: [], visits: {} });
    });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    delete process.env.PORTAL_URL;
    delete process.env.PORTAL_SECRET;
  });

  it("no deja editar hasta traer los de la web", () =>
    run(async () => {
      expect((await listPortfolio()).blocked).toContain("dirección de tu web");
      await saveReferralSettings({ siteUrl: "https://web.test" });
      site = [{ id: "a", title: "Solo nombre" }]; // versión anterior de projects.json
      expect((await listPortfolio()).blocked).toBeTruthy();
      await expect(createPortfolioItem({ title: "Nuevo", summary: "x" })).rejects.toThrow("no se puede editar");
      await publishPortfolio({ force: true });
      expect(live).toBeUndefined();
    }));

  it("los trae una vez, en su orden y sin publicar nada", () =>
    run(async () => {
      site = [old("rose", "Rose"), old("jump", "Jump", { kind: "personal", category: "other", featured: false, url: undefined })];
      const d = await listPortfolio();
      expect(d.blocked).toBeUndefined();
      expect(d.projects.map((p) => p.id)).toEqual(["rose", "jump"]);
      expect(d.projects[0]).toMatchObject({ image: "img/projects/rose.jpg", kind: "client", type: { es: "Sitio web" } });
      expect(live).toBeUndefined();
      site = [old("otro", "Otro")];
      expect((await listPortfolio()).projects).toHaveLength(2);
    }));

  it("añade, oculta, ordena y borra; la web recibe solo lo visible", () =>
    run(async () => {
      const p = await createPortfolioItem({ title: "Panadería El Sol", summary: { es: "Web de una panadería" }, technologies: ["Astro", " Astro ", ""], url: "elsol.com", imageData: jpg("uno") });
      expect(p.id).toBe("panaderia-el-sol");
      expect(live?.map((x) => x.id)).toEqual(["panaderia-el-sol", "rose", "jump"]);
      expect(live?.[0]).toMatchObject({ summary: { en: "Web de una panadería" }, technologies: ["Astro"], url: "https://elsol.com/", image: `https://portal.test/img/${p.upload!.id}.jpg` });
      expect(live?.[0]).not.toHaveProperty("order");
      expect(live?.[1].image).toBe("img/projects/rose.jpg");
      await updatePortfolioItem("rose", { hidden: true });
      expect(live?.map((x) => x.id)).toEqual(["panaderia-el-sol", "jump"]);
      await reorderPortfolio({ ids: ["jump", "rose", "panaderia-el-sol"] });
      expect(live?.map((x) => x.id)).toEqual(["jump", "panaderia-el-sol"]);
      await expect(reorderPortfolio({ ids: ["jump"] })).rejects.toThrow("recarga");
      await updatePortfolioItem("rose", { hidden: false });
      expect(live?.map((x) => x.id)).toEqual(["jump", "rose", "panaderia-el-sol"]);
      await deletePortfolioItem("jump");
      expect(live?.map((x) => x.id)).toEqual(["rose", "panaderia-el-sol"]);
    }));

  it("cambia y limpia las imágenes que ya no se usan", () =>
    run(async () => {
      const before = (await getStore().getPortfolioItem("panaderia-el-sol"))!.upload!;
      const after = (await updatePortfolioItem("panaderia-el-sol", { imageData: jpg("dos") })).upload!;
      expect([...images.keys()]).toEqual([after.id]);
      await expect(portfolioImage(before.id)).rejects.toThrow("no encontrada");
      expect((await portfolioImage(after.id)).type).toBe("image/jpeg");
      await updatePortfolioItem("panaderia-el-sol", { imageData: null });
      expect(images.size).toBe(0);
      expect(live?.at(-1)).not.toHaveProperty("image");
      await expect(updatePortfolioItem("rose", { imageData: `data:image/png;base64,${Buffer.from("<svg onload=alert(1)>").toString("base64")}` })).rejects.toThrow("JPG, PNG o WebP");
      await expect(updatePortfolioItem("rose", { url: "javascript:alert(1)" })).rejects.toThrow("dirección web válida");
    }));

  it("si el portal no responde, lo reintenta", () =>
    run(async () => {
      down = true;
      await updatePortfolioItem("rose", { title: "Rose Group" });
      expect((await listPortfolio()).publishError).toBeTruthy();
      down = false;
      expect(await publishPortfolio()).toBe(true);
      expect(live?.[0].title).toBe("Rose Group");
      expect((await listPortfolio()).publishError).toBeUndefined();
      expect(await publishPortfolio()).toBe(false);
    }));

  it("otra cuenta no puede tocarlo, y la copia de seguridad incluye las imágenes", async () => {
    await other(async () => {
      expect(await listPortfolio()).toMatchObject({ main: false, projects: [] });
      await expect(createPortfolioItem({ title: "Intruso", summary: "x" })).rejects.toThrow("cuenta principal");
    });
    await run(async () => {
      const { upload } = await updatePortfolioItem("rose", { imageData: jpg("tres") });
      const backup = await exportBackup();
      await getStore().deleteFile(upload!.id);
      await getStore().deletePortfolioItem("rose");
      await importBackup(backup);
      expect((await getStore().getPortfolioItem("rose"))?.title).toBe("Rose Group");
      expect((await portfolioImage(upload!.id)).bytes.toString("latin1")).toContain("tres");
    });
  });

  it("genera direcciones sin repetir", () => {
    expect(portfolioSlug("Ñandú & Cía.", [])).toBe("nandu-cia");
    expect(portfolioSlug("Jump", ["jump", "jump-2"])).toBe("jump-3");
    expect(portfolioSlug("¡¿?!", [])).toBe("proyecto");
  });
});
