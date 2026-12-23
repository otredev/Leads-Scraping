import { isSpain } from "./portal";

/**
 * Régimen de los documentos según el país de tus datos legales.
 * - "es": España. NIF obligatorio, IVA e IRPF, y QR tributario de la AEAT.
 * - "intl": cualquier otro. Sin QR, identificación fiscal opcional y nombres generales.
 * Al enviar o emitir un documento queda fijado en él (Document.region).
 * Código puro: lo usan la app y el portal.
 */
export type TaxRegion = "es" | "intl";

export const taxRegion = (country?: string): TaxRegion => (isSpain(country) ? "es" : "intl");

export const TAX_LABELS: Record<TaxRegion, { tax: string; withholding: string; taxId: string; base: string }> = {
  es: { tax: "IVA", withholding: "Retención IRPF", taxId: "NIF", base: "Base imponible" },
  intl: { tax: "Impuesto", withholding: "Retención", taxId: "ID fiscal", base: "Subtotal" },
};

/** Impuesto de las líneas nuevas si no lo cambiaste en Ajustes. */
export const defaultTax = (region: TaxRegion, saved?: number) => saved ?? (region === "es" ? 21 : 0);

/** Fuera de España, si ninguna línea lleva impuesto, no se muestran su columna ni su total. */
export const showsTax = (region: TaxRegion, lines: { vat: number }[]) => region === "es" || lines.some((l) => l.vat !== 0);

/** "Forma de pago: …" de las facturas. */
export const paymentText = (region: TaxRegion) => (region === "es" ? "Forma de pago: transferencia a " : "Forma de pago: ");
