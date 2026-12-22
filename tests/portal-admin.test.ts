import { createECDH, createPublicKey, randomBytes, verify } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, describe, expect, it } from "vitest";
// Librería de referencia de web-push para el cifrado "aes128gcm" (RFC 8188/8291).
import ece from "http_ece";
import { b64url, encryptPayload, fromB64url, generateVapidKeys, vapidAuthorization } from "../portal/src/webpush";
import { passwordOf, sessionToken, validSession } from "../portal/src/admin-auth";
import { hasSubscribers, notifyAll } from "@/server/notifications";
import { account } from "./helpers";

/**
 * Panel de avisos del portal (/admin): el portal envía él mismo los push a tu móvil
 * (sin librerías, con WebCrypto), así que el cifrado y la firma tienen que ser exactos.
 */
describe("push del portal", () => {
  it("cifra el aviso de forma que el navegador lo puede leer", async () => {
    // Lo que tendría el navegador: su par de claves y el secreto de autenticación.
    const browser = createECDH("prime256v1");
    browser.generateKeys();
    const auth = randomBytes(16);
    const message = JSON.stringify({ title: "Mensaje de Cliente Ñandú", body: "¿Cuándo empezamos? 🚀", path: "" });

    const body = await encryptPayload(new TextEncoder().encode(message), b64url(browser.getPublicKey()), b64url(auth));
    const plain = ece.decrypt(Buffer.from(body), { version: "aes128gcm", privateKey: browser, authSecret: auth.toString("base64url") });
    expect(plain.toString("utf8")).toBe(message);
  });

  it("rechaza suscripciones con claves mal formadas", async () => {
    await expect(encryptPayload(new Uint8Array([1]), b64url(randomBytes(10)), b64url(randomBytes(16)))).rejects.toThrow();
  });

  it("firma VAPID válida para el servicio push del endpoint", async () => {
    const keys = await generateVapidKeys();
    expect(fromB64url(keys.publicKey)).toHaveLength(65);
    const now = Date.UTC(2026, 11, 21, 12);
    const header = await vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc123", keys, "https://portal.example.workers.dev", now);
    const m = header.match(/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/);
    expect(m).not.toBeNull();
    const [, h, c, sig, k] = m!;
    expect(k).toBe(keys.publicKey);
    const claims = JSON.parse(Buffer.from(c, "base64url").toString());
    expect(claims).toEqual({ aud: "https://fcm.googleapis.com", exp: now / 1000 + 12 * 3600, sub: "https://portal.example.workers.dev" });
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ typ: "JWT", alg: "ES256" });

    const pub = fromB64url(keys.publicKey);
    const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33)) }, format: "jwk" });
    const ok = verify("sha256", Buffer.from(`${h}.${c}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url"));
    expect(ok).toBe(true);
  });
});

describe("sesión del panel /admin", () => {
  const password = "una-clave-larga-123";

  it("exige una contraseña de al menos 10 caracteres", () => {
    expect(passwordOf({})).toBeUndefined();
    expect(passwordOf({ ADMIN_PASSWORD: "corta" })).toBeUndefined();
    expect(passwordOf({ ADMIN_PASSWORD: `  ${password} ` })).toBe(password);
  });

  it("acepta su sesión y rechaza las manipuladas, caducadas o de otra contraseña", async () => {
    const now = Date.UTC(2026, 11, 21);
    const token = await sessionToken(password, now);
    expect(await validSession(password, token, now)).toBe(true);
    // Cambiar la contraseña cierra todas las sesiones.
    expect(await validSession("otra-clave-larga-456", token, now)).toBe(false);
    // Alargar la caducidad a mano invalida la firma.
    const [exp, sig] = token.split(".");
    expect(await validSession(password, `${Number(exp) + 86400}.${sig}`, now)).toBe(false);
    // 181 días después ya no vale.
    expect(await validSession(password, token, now + 181 * 86400_000)).toBe(false);
    expect(await validSession(password, undefined, now)).toBe(false);
    expect(await validSession(password, "basura", now)).toBe(false);
  });
});

describe("avisos de la app al panel del portal", () => {
  const got: { path?: string; auth?: string; body: Record<string, unknown> }[] = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      got.push({ path: req.url, auth: req.headers.authorization, body: JSON.parse(raw || "{}") });
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, sent: 1 }));
    });
  });
  afterAll(() => {
    server.close();
    delete process.env.PORTAL_URL;
    delete process.env.PORTAL_SECRET;
  });

  it("reenvía sus avisos (recordatorios…) pero no los que ya vienen del portal", async () => {
    const acc = await account("Avisos");
    await acc.run(async () => {
      expect(await hasSubscribers()).toBe(false);
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      process.env.PORTAL_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      process.env.PORTAL_SECRET = "secreto-de-pruebas-123";
      // Con el portal conectado, su panel siempre cuenta como destinatario (para los recordatorios).
      expect(await hasSubscribers()).toBe(true);

      expect(await notifyAll({ title: "Llamar a Bar Pepe", body: "Bar Pepe · 10:00", url: "/tareas", tag: "task-1" })).toBe(1);
      await notifyAll({ title: "Mensaje de Panadería Sol", body: "Hola", tag: "msg-1", source: "portal" });

      expect(got).toHaveLength(1);
      expect(got[0]).toEqual({
        path: "/api/admin/notify",
        auth: "Bearer secreto-de-pruebas-123",
        body: { kind: "app", title: "Llamar a Bar Pepe", body: "Bar Pepe · 10:00", tag: "task-1" },
      });
    });
  });
});
