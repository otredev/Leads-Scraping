/**
 * Reseñas de tu web: llegan pendientes desde el formulario público y solo se
 * publican las que apruebas. Código puro (lo usan la app, la pantalla y el portal).
 */

/** pending: por revisar · published: en tu web · hidden: guardada, pero no se publica. */
export type ReviewStatus = "pending" | "published" | "hidden";

export const REVIEW_STATUSES: { id: ReviewStatus; label: string }[] = [
  { id: "pending", label: "Pendiente" },
  { id: "published", label: "Publicada" },
  { id: "hidden", label: "Oculta" },
];
export const reviewStatusLabel = (s: string) => REVIEW_STATUSES.find((x) => x.id === s)?.label ?? s;

export const REVIEW_TEXT_MAX = 1500;

export interface Review {
  id: string;
  name: string;
  /** Negocio o cargo ("Rose Multi Services Group"). */
  company?: string;
  /** Solo para ti: nunca se publica. */
  email?: string;
  /** 1 a 5. */
  rating: number;
  text: string;
  /** Idioma de la web en la que la escribió. */
  lang?: string;
  status: ReviewStatus;
  /** "web": desde tu web · "portal": tu cliente, desde su portal · "manual": la añadiste tú (la dejó por otra vía). */
  source: "web" | "portal" | "manual";
  /** Cliente y proyecto a los que se refiere (automáticos si llega del portal). */
  clientId?: string;
  projectId?: string;
  /** Ficha de tu portafolio donde se muestra. Sin valor: la del proyecto; "" = en ninguna. */
  portfolioId?: string;
  /** A dónde lleva la tarjeta en tu web. Sin valor: a la ficha del proyecto. */
  link?: string;
  /** De dónde es una reseña manual: "Google", "WhatsApp"… */
  origin?: string;
  /** Va la primera en tu web. */
  pinned?: boolean;
  /** Tu respuesta pública. */
  reply?: string;
  /** Aceptación de la política de privacidad y del permiso para publicarla. */
  consent?: { version: string; at: string };
  /** Id del envío en el portal (para no duplicarla). */
  inboundId?: string;
  /** Fecha en que se escribió (la que se muestra). */
  date: string;
  publishedAt?: string;
  createdAt: string;
  updatedAt: string;
}

/** Lo que llega desde tu web a través del portal. */
export interface ReviewInbound {
  seq: number;
  id: string;
  name: string;
  email?: string;
  company?: string;
  /** Solo si la deja un cliente desde su portal. */
  clientId?: string;
  projectId?: string;
  rating: number;
  text: string;
  lang?: string;
  privacy?: string;
  createdAt: string;
}

/** Lo único que sale a tu web: sin email ni datos internos. */
export interface PublicReview {
  id: string;
  name: string;
  company?: string;
  rating: number;
  text: string;
  lang?: string;
  date: string;
  /** Ficha de tu portafolio a la que pertenece. */
  project?: string;
  /** URL que pusiste tú; si no hay, la tarjeta lleva a `project`. */
  link?: string;
  /** Es de un cliente tuyo: la dejó en su portal, su email coincide o la asociaste tú. */
  verified?: boolean;
  origin?: string;
  reply?: string;
}

/** Fijadas primero; después, las más recientes. */
export const sortReviews = <T extends Pick<Review, "pinned" | "date">>(list: T[]) =>
  [...list].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.date.localeCompare(a.date));

export function publicReview(r: Review, verified: boolean, project?: string): PublicReview {
  return {
    id: r.id,
    name: r.name,
    ...(r.company ? { company: r.company } : {}),
    rating: r.rating,
    text: r.text,
    ...(r.lang ? { lang: r.lang } : {}),
    date: r.date,
    ...(project ? { project } : {}),
    ...(r.link ? { link: r.link } : {}),
    ...(verified ? { verified } : {}),
    ...(r.source === "manual" && r.origin ? { origin: r.origin } : {}),
    ...(r.reply ? { reply: r.reply } : {}),
  };
}

/** Proyecto del portafolio de tu web (projects.json). */
export interface PortfolioItem {
  id: string;
  title: string;
}

const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** La ficha del portafolio cuyo título coincide con alguno de estos nombres (cliente, proyecto…), si es solo una. */
export function guessPortfolio(items: PortfolioItem[], names: (string | undefined)[]): string | undefined {
  const wanted = names.map((n) => plain(n ?? "")).filter((n) => n.length >= 4);
  const hits = items.filter((i) => {
    const title = plain(i.title);
    return title.length >= 4 && wanted.some((n) => ` ${n} `.includes(` ${title} `) || ` ${title} `.includes(` ${n} `));
  });
  return hits.length === 1 ? hits[0].id : undefined;
}

export function averageRating(list: Pick<Review, "rating">[]) {
  return list.length ? Math.round((list.reduce((n, r) => n + r.rating, 0) / list.length) * 10) / 10 : undefined;
}

/** Mensaje para pedir una reseña a un cliente. */
export function reviewRequest(link: string, lang: "es" | "en") {
  return lang === "es"
    ? `¡Hola! Gracias por confiar en mí para tu proyecto. ¿Me dejarías una reseña? Es un minuto y me ayuda mucho: ${link}`
    : `Hi! Thanks for trusting me with your project. Would you leave me a short review? It takes a minute and helps me a lot: ${link}`;
}
