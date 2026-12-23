import { describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATES, withDefaults } from "@/core/crm";
import { whatsappLink } from "@/core/templates";
import { createClient } from "@/server/clients";
import { account } from "./helpers";

/** WhatsApp es solo para clientes. */
describe("WhatsApp", () => {
  it("abre el chat de un cliente con la plantilla rellenada", async () => {
    const { run } = await account("Wasap");
    const { client } = await run(() => createClient({ name: "Bar Pepe", phone: "+1 305 555 0100" }));
    const url = new URL(whatsappLink(client, DEFAULT_TEMPLATES.find((t) => t.channel === "whatsapp"))!);
    expect(url.origin + url.pathname).toBe("https://wa.me/13055550100");
    expect(url.searchParams.get("text")).toMatch(/^Hola, Bar Pepe\. Te escribo por tu proyecto/);
    expect(whatsappLink({ ...client, phone: undefined, phoneE164: undefined })).toBeUndefined();
  });

  it("cambia la antigua plantilla para presentarse a leads, salvo que la hayas editado", () => {
    const old = {
      id: "presentacion-whatsapp",
      name: "Presentación",
      channel: "whatsapp" as const,
      body: "Hola, ¿hablo con {nombre}? Vi vuestra ficha de {categoria} en Google Maps y quería comentaros una idea para conseguir más clientes. ¿Os viene bien que os lo cuente en 2 minutos?",
    };
    expect(withDefaults({ templates: [old] }).templates[0].id).toBe("seguimiento-whatsapp");
    expect(withDefaults({ templates: [{ ...old, body: "La mía" }] }).templates[0].body).toBe("La mía");
  });
});
