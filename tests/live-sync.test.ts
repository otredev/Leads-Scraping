import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { liveVersion } from "@/server/live";
import { syncWeb } from "@/server/referrals";
import { getStore } from "@/server/registry";
import { account } from "./helpers";

/**
 * Formularios de tu web: la app los recoge del portal, crea los leads, avisa a la
 * pantalla abierta (contador de novedades) y le pide al portal que borre sus datos.
 */
describe("recogida de formularios en vivo", () => {
  const requests: { method?: string; path?: string; body?: Record<string, unknown> }[] = [];
  let items: Record<string, unknown>[] = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      requests.push({ method: req.method, path: req.url, body: raw ? JSON.parse(raw) : undefined });
      const json = (v: unknown) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(v));
      if (req.url?.startsWith("/api/web/ack")) return json({ ok: true, scrubbed: 1 });
      if (req.url?.startsWith("/api/web")) {
        const after = Number(new URL(req.url, "http://x").searchParams.get("after"));
        return json({ items: items.filter((i) => (i.seq as number) > after), visits: {} });
      }
      json({});
    });
  });
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    process.env.PORTAL_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    process.env.PORTAL_SECRET = "secreto-de-pruebas-123";
  });
  afterAll(() => {
    server.close();
    delete process.env.PORTAL_URL;
    delete process.env.PORTAL_SECRET;
  });

  it("crea el lead, sube el contador y pide al portal borrar lo recogido", async () => {
    const acc = await account("Vivo");
    await acc.run(async () => {
      const before = liveVersion("leads");
      // Sin novedades: ni contador ni borrado.
      expect(await syncWeb({ force: true })).toEqual({ leads: 0, applications: 0 });
      expect(liveVersion("leads")).toBe(before);
      expect(requests.some((r) => r.path?.startsWith("/api/web/ack"))).toBe(false);

      items = [{ seq: 7, id: "a1", kind: "contact", name: "Ana López", email: "ana@ejemplo.com", message: "Quiero una web", createdAt: new Date().toISOString() }];
      expect(await syncWeb({ force: true })).toEqual({ leads: 1, applications: 0 });
      expect(liveVersion("leads")).not.toBe(before);
      expect((await getStore().listSavedLeads()).map((l) => l.name)).toContain("Ana López");

      const ack = requests.find((r) => r.path === "/api/web/ack")!;
      expect(ack).toMatchObject({ method: "POST", body: { owner: acc.user.id, upto: 7 } });

      // Lo ya recogido no se vuelve a pedir (cursor), ni a sumar.
      const now = liveVersion("leads");
      await syncWeb({ force: true });
      expect(liveVersion("leads")).toBe(now);
      expect(requests.filter((r) => r.path?.startsWith("/api/web?")).at(-1)!.path).toContain("after=7");
    });
  });

  it("sin forzar, no consulta el portal más de una vez cada 10 segundos", async () => {
    const acc = await account("Vivo2");
    await acc.run(async () => {
      const count = () => requests.filter((r) => r.path?.startsWith("/api/web?")).length;
      await syncWeb({ force: true });
      const n = count();
      await syncWeb();
      expect(count()).toBe(n);
    });
  });
});
