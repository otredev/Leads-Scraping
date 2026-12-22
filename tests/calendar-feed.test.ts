import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildIcs, fold } from "../portal/src/ics";
import type { CalendarFeedSnapshot } from "@/core/calendar-feed";
import { buildFeedEvents, calendarFeedStatus, disableCalendarFeed, enableCalendarFeed, publishCalendarFeed } from "@/server/calendar-feed";
import { createClient, createProject, updateProject } from "@/server/clients";
import { importLeads } from "@/server/crm";
import { createTask, updateTask } from "@/server/tasks";
import { getStore } from "@/server/registry";
import { account } from "./helpers";

/**
 * Calendario suscrito para Google Calendar: qué se publica (tareas pendientes con
 * fecha e hitos pendientes) y que el .ics sea válido.
 */
describe("calendario suscrito", () => {
  let acc: Awaited<ReturnType<typeof account>>;
  const day = (offset: number, hour = 10) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    d.setHours(hour, 0, 0, 0);
    return d.toISOString();
  };

  beforeAll(async () => {
    acc = await account("Calendario");
    await acc.run(async () => {
      await importLeads([{ name: "Bar Pepe", phone: "+34 600 000 001", address: "Calle Mayor 1, Madrid" }]);
      const lead = (await getStore().listSavedLeads()).find((l) => l.name === "Bar Pepe")!;
      await createTask({ title: "Llamar", leadId: lead.id, dueAt: day(1) });
      await createTask({ title: "TAREA-HECHA", leadId: lead.id, dueAt: day(2) }).then((t) => updateTask(t.id, { done: true }));
      await createTask({ title: "TAREA-SIN-FECHA", leadId: lead.id });
      await createTask({ title: "TAREA-MUY-ANTIGUA", leadId: lead.id, dueAt: day(-90) });

      const client = (await createClient({ name: "Panadería Sol" })).client;
      const p = await createProject({ clientId: client.id, name: "Web nueva" });
      await updateProject(p.id, { addMilestone: { title: "Diseño aprobado", dueAt: day(5, 12) } });
      await updateProject(p.id, { addMilestone: { title: "HITO-SIN-FECHA" } });
      const done = await updateProject(p.id, { addMilestone: { title: "HITO-HECHO", dueAt: day(3, 12) } });
      const doneId = done.milestones.find((m) => m.title === "HITO-HECHO")!.id;
      await updateProject(p.id, { updateMilestone: { id: doneId, done: true } });
      await createTask({ title: "Enviar textos", projectId: p.id, dueAt: day(2, 9) });

      const cancelled = await createProject({ clientId: client.id, name: "Cancelado" });
      await updateProject(cancelled.id, { addMilestone: { title: "HITO-CANCELADO", dueAt: day(4, 12) } });
      await updateProject(cancelled.id, { status: "cancelled" });
    });
  });

  it("incluye solo tareas pendientes con fecha e hitos pendientes de proyectos abiertos", async () => {
    const events = await acc.run(() => buildFeedEvents());
    const titles = events.map((e) => e.title);
    expect(titles).toEqual(["Llamar · Bar Pepe", "Enviar textos · Panadería Sol", "Hito: Diseño aprobado · Web nueva"]);

    const call = events[0];
    expect(call).toMatchObject({ minutes: 30, alarmMinutes: 15, location: "Calle Mayor 1, Madrid" });
    expect(call.description).toMatch(/^Teléfono: \+34 600/);
    expect(events[1].description).toBe("Proyecto: Web nueva");

    const milestone = events[2];
    expect(milestone.allDay).toBe(true);
    expect(milestone.start).toBe(day(5, 12).slice(0, 10));
    expect(milestone.description).toBe("Cliente: Panadería Sol\nProyecto: Web nueva");
    expect(new Set(events.map((e) => e.uid)).size).toBe(events.length);
  });

  it("genera un .ics válido (UTC, todo el día, escapado y líneas de 75 bytes)", async () => {
    const events = await acc.run(() => buildFeedEvents());
    const snap: CalendarFeedSnapshot = {
      version: 1,
      name: "Estudio; Prueba, S.L. · Tareas e hitos",
      timeZone: "Europe/Madrid",
      publishedAt: "2026-12-21T10:00:00.000Z",
      events: [...events, { uid: "x@y", title: "Ñandú ".repeat(30), start: "2026-12-24T09:00:00.000Z", description: "a\nb" }],
    };
    const ics = buildIcs(snap);
    const lines = ics.split("\r\n");
    expect(lines[0]).toBe("BEGIN:VCALENDAR");
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(4);
    expect(ics).toContain("X-WR-CALNAME:Estudio\\; Prueba\\, S.L. · Tareas e hitos");
    for (const l of lines) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);

    const unfolded = ics.replace(/\r\n /g, "");
    const day5 = day(5, 12).slice(0, 10).replace(/-/g, "");
    expect(unfolded).toContain(`DTSTART;VALUE=DATE:${day5}`);
    expect(unfolded).toMatch(/DTSTART:\d{8}T\d{6}Z\r\nDTEND:\d{8}T\d{6}Z/);
    expect(unfolded).toContain(`SUMMARY:${"Ñandú ".repeat(30)}`);
    expect(unfolded).toContain("DESCRIPTION:a\\nb");
    expect(unfolded).toContain("TRIGGER:-PT15M");
    // Un carácter de varios bytes nunca se parte entre dos líneas.
    expect(fold("é".repeat(100)).split("\r\n ").join("")).toBe("é".repeat(100));
  });

  describe("publicación en el portal", () => {
    const got: { method?: string; path?: string; body: Record<string, unknown> }[] = [];
    const server = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        got.push({ method: req.method, path: req.url, body: raw ? JSON.parse(raw) : {} });
        if (req.method === "GET") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ lastFetchedAt: "2026-12-21T11:00:00.000Z" }));
        if (req.method === "DELETE") return res.writeHead(204).end();
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true }));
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

    it("publica al activarlo, solo vuelve a publicar si algo cambia y lo retira al desactivarlo", async () => {
      await acc.run(async () => {
        expect(await calendarFeedStatus()).toEqual({ portal: true, enabled: false });
        // Desactivado: no publica nada.
        await publishCalendarFeed();
        expect(got).toHaveLength(0);

        const status = await enableCalendarFeed();
        const token = status.url!.match(/\/cal\/([\w-]+)\.ics$/)![1];
        const put = got.find((r) => r.method === "PUT")!;
        expect(put.path).toBe(`/api/calendar/${acc.user.id}`);
        expect(put.body.tokenHash).toBe(createHash("sha256").update(token).digest("hex"));
        expect((put.body.snapshot as CalendarFeedSnapshot).events).toHaveLength(3);
        expect(status).toMatchObject({ enabled: true, events: 3, lastFetchedAt: "2026-12-21T11:00:00.000Z" });

        const puts = () => got.filter((r) => r.method === "PUT").length;
        await publishCalendarFeed();
        expect(puts()).toBe(1);

        await createTask({ title: "Nueva", leadId: (await getStore().listSavedLeads())[0].id, dueAt: day(7) });
        await publishCalendarFeed();
        expect(puts()).toBe(2);

        // Renovar cambia el enlace.
        const renewed = await enableCalendarFeed({ renew: true });
        expect(renewed.url).not.toBe(status.url);

        await disableCalendarFeed();
        expect(got.at(-1)).toMatchObject({ method: "DELETE", path: `/api/calendar/${acc.user.id}` });
        expect(await calendarFeedStatus()).toEqual({ portal: true, enabled: false });
      });
    });
  });
});
