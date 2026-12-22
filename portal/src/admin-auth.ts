/**
 * Contraseña y sesión del panel de avisos (/admin). La sesión es "<caducidad>.<firma>",
 * firmada (HMAC) con la contraseña: si la cambias, todas las sesiones dejan de valer.
 */

export const SESSION_DAYS = 180;
export const MIN_PASSWORD = 10;

const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
export const sha256 = async (text: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(text)));

/** Comparación en tiempo constante. */
export function sameText(a: string, b: string) {
  const x = enc.encode(a);
  const y = enc.encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export const passwordOf = (env: { ADMIN_PASSWORD?: string }) => {
  const p = env.ADMIN_PASSWORD?.trim();
  return p && p.length >= MIN_PASSWORD ? p : undefined;
};

// ── Sesión: "<caducidad>.<firma>" firmada con la contraseña ──

async function sign(password: string, data: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(`portal-admin:${password}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

export async function sessionToken(password: string, now = Date.now()) {
  const exp = String(Math.floor(now / 1000) + SESSION_DAYS * 86400);
  return `${exp}.${await sign(password, exp)}`;
}

export async function validSession(password: string | undefined, token: string | undefined, now = Date.now()) {
  if (!password || !token) return false;
  const [exp, sig] = token.split(".");
  if (!exp || !sig || !/^\d{9,12}$/.test(exp) || Number(exp) * 1000 < now) return false;
  return sameText(sig, await sign(password, exp));
}

