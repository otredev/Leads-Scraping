/**
 * Portafolio de tu web: los proyectos que se ven en la portada y en /portfolio.
 * Código puro (lo usan la app, la pantalla y el portal). Los nombres de los campos son
 * los de PROJECTS en script.js de tu web.
 */

export type Bilingual = { en: string; es: string };

export const PORTFOLIO_KINDS = [
  { id: "client", label: "De un cliente" },
  { id: "personal", label: "Propio" },
  { id: "demo", label: "Demo" },
] as const;
export const PORTFOLIO_CATEGORIES = [
  { id: "client", label: "Webs de clientes" },
  { id: "app", label: "Apps y herramientas" },
  { id: "demo", label: "Demos" },
  { id: "other", label: "Juegos y más" },
] as const;
/** Dibujo que se muestra si no hay imagen (o mientras carga). */
export const PORTFOLIO_LAYOUTS = [
  { id: "site", label: "Sitio web" },
  { id: "crm", label: "Panel" },
  { id: "chat", label: "Chat" },
  { id: "links", label: "Teléfono" },
  { id: "chart", label: "Gráfico" },
  { id: "board", label: "Pizarra" },
  { id: "game", label: "Juego" },
  { id: "shortener", label: "Enlace corto" },
  { id: "sudoku", label: "Sudoku" },
  { id: "number", label: "Número" },
] as const;

export type PortfolioKind = (typeof PORTFOLIO_KINDS)[number]["id"];
export type PortfolioCategory = (typeof PORTFOLIO_CATEGORIES)[number]["id"];
export type PortfolioLayout = (typeof PORTFOLIO_LAYOUTS)[number]["id"];

/** Imagen guardada en la app (ver StoredFile). */
export interface PortfolioImage {
  id: string;
  type: string;
}

export interface PortfolioProject {
  /** Va en la dirección de la ficha (/portfolio#id): no cambia. */
  id: string;
  title: string;
  kind: PortfolioKind;
  category: PortfolioCategory;
  type: Bilingual;
  summary: Bilingual;
  challenge: Bilingual;
  solution: Bilingual;
  technologies: string[];
  url?: string;
  repo?: string;
  /** Imagen que ya estaba en tu web (ruta o dirección). */
  image?: string;
  /** Imagen subida desde la app: tiene prioridad. */
  upload?: PortfolioImage;
  layout: PortfolioLayout;
  colors: [string, string];
  /** Sale entre los primeros de la portada. */
  featured: boolean;
  /** Guardado, pero no se ve en tu web. */
  hidden?: boolean;
  /** Posición en el portafolio (menor, antes). */
  order: number;
  createdAt: string;
  updatedAt: string;
}

/** Lo que recibe tu web. */
export type PublicProject = Omit<PortfolioProject, "upload" | "hidden" | "order" | "createdAt" | "updatedAt">;

export const sortPortfolio = <T extends Pick<PortfolioProject, "order" | "title">>(list: T[]) => [...list].sort((a, b) => a.order - b.order || a.title.localeCompare(b.title, "es"));

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
export const imageFile = (i: PortfolioImage) => `${i.id}.${EXT[i.type] ?? "jpg"}`;

/** Campos públicos; `imageBase` es la dirección del portal, que sirve las imágenes subidas. */
export function publicProject(p: PortfolioProject, imageBase: string): PublicProject {
  const image = p.upload ? `${imageBase}/img/${imageFile(p.upload)}` : p.image;
  return {
    id: p.id,
    title: p.title,
    kind: p.kind,
    category: p.category,
    ...(image ? { image } : {}),
    layout: p.layout,
    colors: p.colors,
    featured: p.featured,
    type: p.type,
    summary: p.summary,
    challenge: p.challenge,
    solution: p.solution,
    technologies: p.technologies,
    ...(p.url ? { url: p.url } : {}),
    ...(p.repo ? { repo: p.repo } : {}),
  };
}

/** "Panadería El Sol" → "panaderia-el-sol" (sin repetir los que ya existen). */
export function portfolioSlug(title: string, taken: Iterable<string>) {
  const base =
    title
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "proyecto";
  const used = new Set(taken);
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  return id;
}
