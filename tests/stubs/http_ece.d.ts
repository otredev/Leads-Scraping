// Librería de referencia del cifrado de Web Push (dependencia de web-push), sin tipos propios.
declare module "http_ece" {
  const ece: { decrypt(buffer: Buffer, params: Record<string, unknown>): Buffer };
  export default ece;
}
