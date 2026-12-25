"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ExternalLink, Eye, EyeOff, ImagePlus, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { PORTFOLIO_CATEGORIES, PORTFOLIO_KINDS, PORTFOLIO_LAYOUTS, type Bilingual, type PortfolioProject } from "@/core/portfolio";
import { api, postJson } from "../data/DataProvider";
import { Dialog, Field } from "../clients/Dialog";
import { Card, EmptyState, Loading, Notice, PageHeader, RowsSkeleton } from "../ui";

interface Data {
  projects: PortfolioProject[];
  site?: string;
  main: boolean;
  portalConfigured: boolean;
  blocked?: string;
  publishError?: string;
}

const kindLabel = (id: string) => PORTFOLIO_KINDS.find((k) => k.id === id)?.label ?? id;
const categoryLabel = (id: string) => PORTFOLIO_CATEGORIES.find((k) => k.id === id)?.label ?? id;

function imageSrc(p: PortfolioProject, site?: string) {
  if (p.upload) return `/api/portfolio/image/${p.upload.id}`;
  if (!p.image) return undefined;
  return /^https?:\/\//.test(p.image) ? p.image : site && `${site}/${p.image}`;
}

function Banner({ warn, children }: { warn?: boolean; children: React.ReactNode }) {
  return (
    <p role="status" className={`mb-4 rounded-lg px-4 py-3 text-sm ${warn ? "bg-warning-soft text-warning" : "bg-surface-2 text-fg-2"}`}>
      {children}
    </p>
  );
}

function Thumb({ src, colors, className = "" }: { src?: string; colors: [string, string]; className?: string }) {
  const [failed, setFailed] = useState<string>();
  return (
    <span className={`block shrink-0 overflow-hidden rounded-md border border-line ${className}`} style={{ background: `linear-gradient(135deg, ${colors[0]}, ${colors[1]})` }} aria-hidden>
      {src && failed !== src && (
        // eslint-disable-next-line @next/next/no-img-element -- imagen propia o de la web, ya reducida
        <img src={src} alt="" className="size-full object-cover object-top" referrerPolicy="no-referrer" onError={() => setFailed(src)} />
      )}
    </span>
  );
}

/** Los proyectos que se ven en tu web: añadir, editar, ordenar, destacar, ocultar y borrar. */
export function Portfolio() {
  const [data, setData] = useState<Data>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<PortfolioProject | "new">();

  const load = useCallback(
    () =>
      api<Data>("/api/portfolio")
        .then(setData)
        .catch((e: Error) => setError(e.message)),
    [],
  );
  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      await load();
      setBusy(false);
    }
  }
  const patch = (p: PortfolioProject, body: object) => run(() => postJson(`/api/portfolio/${p.id}`, body, "PATCH"));

  function move(index: number, by: -1 | 1) {
    if (!data) return;
    const next = [...data.projects];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setData({ ...data, projects: next }); // se ve al momento; load() confirma
    void run(() => postJson("/api/portfolio/order", { ids: next.map((p) => p.id) }, "PUT"));
  }

  const projects = data?.projects ?? [];
  const visible = projects.filter((p) => !p.hidden).length;
  const canEdit = Boolean(data?.main && !data.blocked);

  return (
    <>
      <PageHeader
        title="Portafolio"
        description="Los proyectos que se ven en tu web, en este orden. Los destacados abren la galería de la portada."
        actions={
          <>
            {data?.site && (
              <a className="btn" href={`${data.site}/portfolio`} target="_blank" rel="noreferrer">
                <ExternalLink className="size-4" aria-hidden /> Ver en tu web
              </a>
            )}
            <button className="btn btn-primary" onClick={() => setEditing("new")} disabled={!canEdit}>
              <Plus className="size-4" aria-hidden /> Nuevo proyecto
            </button>
          </>
        }
      />
      {error && (
        <div className="mb-4">
          <Notice tone="error" onClose={() => setError(undefined)}>
            {error}
          </Notice>
        </div>
      )}
      {data && !data.main && <Banner>Tu web muestra el portafolio de la cuenta principal: entra con ella para editarlo.</Banner>}
      {data?.main && !data.portalConfigured && <Banner>Conecta el portal (PORTAL_URL y PORTAL_SECRET en .env.local): tu web lee de ahí los cambios.</Banner>}
      {data?.blocked && (
        <Banner warn>
          {data.blocked} Hasta traerlos no se puede editar, para no borrarlos de tu web.{" "}
          <button className="underline" onClick={() => void load()}>
            Reintentar
          </button>
        </Banner>
      )}
      {data?.publishError && <Banner warn>Los últimos cambios aún no están en tu web: {data.publishError} Se reintenta solo cada minuto.</Banner>}

      {!data ? (
        <Loading>
          <div className="card">
            <RowsSkeleton rows={6} cols={3} />
          </div>
        </Loading>
      ) : projects.length === 0 ? (
        !data.blocked && data.main && <EmptyState title="No hay proyectos">Añade el primero y aparecerá en tu web.</EmptyState>
      ) : (
        <Card title={`${visible} ${visible === 1 ? "visible" : "visibles"}${projects.length > visible ? ` · ${projects.length - visible} ${projects.length - visible === 1 ? "oculto" : "ocultos"}` : ""}`}>
          <ol className="flex flex-col divide-y divide-line">
            {projects.map((p, i) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3 first:pt-0 last:pb-0">
                <span className="flex flex-col">
                  <button className="btn btn-ghost btn-sm" onClick={() => move(i, -1)} disabled={busy || i === 0} aria-label={`Subir ${p.title}`}>
                    <ArrowUp className="size-3.5" aria-hidden />
                  </button>
                  <button className="btn btn-ghost btn-sm" onClick={() => move(i, 1)} disabled={busy || i === projects.length - 1} aria-label={`Bajar ${p.title}`}>
                    <ArrowDown className="size-3.5" aria-hidden />
                  </button>
                </span>
                <Thumb src={imageSrc(p, data.site)} colors={p.colors} className={`h-14 w-24 ${p.hidden ? "opacity-40" : ""}`} />
                <span className={`min-w-0 flex-1 basis-52 ${p.hidden ? "opacity-60" : ""}`}>
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{p.title}</span>
                    {p.featured && <span className="badge bg-surface-2 text-xs text-fg-2">Destacado</span>}
                    {p.hidden && <span className="badge bg-surface-2 text-xs text-muted">Oculto</span>}
                  </span>
                  <span className="block truncate text-xs text-muted">
                    {p.type.es} · {kindLabel(p.kind)} · {categoryLabel(p.category)}
                  </span>
                </span>
                <span className="flex flex-wrap gap-2">
                  <button className="btn btn-sm" onClick={() => void patch(p, { hidden: !p.hidden })} disabled={busy}>
                    {p.hidden ? <Eye className="size-3.5" aria-hidden /> : <EyeOff className="size-3.5" aria-hidden />} {p.hidden ? "Mostrar" : "Ocultar"}
                  </button>
                  <button className="btn btn-sm" onClick={() => void patch(p, { featured: !p.featured })} disabled={busy} aria-pressed={p.featured}>
                    <Star className={`size-3.5 ${p.featured ? "fill-current" : ""}`} aria-hidden /> {p.featured ? "No destacar" : "Destacar"}
                  </button>
                  <button className="btn btn-sm" onClick={() => setEditing(p)} disabled={busy}>
                    <Pencil className="size-3.5" aria-hidden /> Editar
                  </button>
                  <button
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    aria-label={`Borrar ${p.title}`}
                    onClick={() => {
                      if (window.confirm(`¿Borrar «${p.title}» del portafolio? No se puede deshacer. Si solo quieres quitarlo de la web, ocúltalo.`)) void run(() => api(`/api/portfolio/${p.id}`, { method: "DELETE" }));
                    }}
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                  </button>
                </span>
              </li>
            ))}
          </ol>
        </Card>
      )}

      {editing && (
        <ProjectDialog
          project={editing === "new" ? undefined : editing}
          site={data?.site}
          onClose={() => setEditing(undefined)}
          onSaved={async () => {
            setEditing(undefined);
            await load();
          }}
        />
      )}
    </>
  );
}

const IMAGE_WIDTH = 1400;

/** Reduce la imagen en el navegador (ancho máximo 1400 px, JPG) para que tu web cargue rápido. */
async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("No pude abrir la imagen: usa JPG, PNG o WebP");
  });
  const scale = Math.min(1, IMAGE_WIDTH / bitmap.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#121212"; // las transparencias, sobre el fondo de tu web
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  // Una captura muy alta puede pesar de más: se baja la calidad hasta que quepa (~900 KB).
  for (const quality of [0.84, 0.7, 0.55]) {
    const url = canvas.toDataURL("image/jpeg", quality);
    if (url.length < 1_200_000) return url;
  }
  throw new Error("La imagen es demasiado grande: recórtala e inténtalo de nuevo");
}

const EMPTY: Bilingual = { en: "", es: "" };

function ProjectDialog({ project: p, site, onClose, onSaved }: { project?: PortfolioProject; site?: string; onClose(): void; onSaved(): Promise<unknown> }) {
  const [d, setD] = useState({
    title: p?.title ?? "",
    kind: p?.kind ?? "client",
    category: p?.category ?? "client",
    type: p?.type ?? EMPTY,
    summary: p?.summary ?? EMPTY,
    challenge: p?.challenge ?? EMPTY,
    solution: p?.solution ?? EMPTY,
    technologies: p?.technologies.join(", ") ?? "",
    url: p?.url ?? "",
    repo: p?.repo ?? "",
    layout: p?.layout ?? "site",
    colors: p?.colors ?? (["#8b7bff", "#22d3ee"] as [string, string]),
    featured: p?.featured ?? false,
    hidden: p?.hidden ?? false,
  });
  // undefined: la que tenía · null: quitarla · data:…: nueva
  const [image, setImage] = useState<string | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const file = useRef<HTMLInputElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: "nearest" });
  }, [error]);

  const src = image === undefined ? p && imageSrc(p, site) : (image ?? undefined);
  const set = (k: "title" | "technologies" | "url" | "repo" | "kind" | "category" | "layout") => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setD((x) => ({ ...x, [k]: e.target.value }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const body = { ...d, technologies: d.technologies.split(","), ...(image === undefined ? {} : { imageData: image }) };
      await (p ? postJson(`/api/portfolio/${p.id}`, body, "PATCH") : postJson("/api/portfolio", body));
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const both = (k: "type" | "summary" | "challenge" | "solution", label: string, rows?: number, placeholder?: Bilingual) => (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="label mb-1.5">{label}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {(["es", "en"] as const).map((l) => {
          const props = {
            className: `input ${rows ? "resize-y" : ""}`,
            value: d[k][l],
            "aria-label": `${label} (${l === "es" ? "español" : "inglés"})`,
            placeholder: placeholder?.[l] ?? (l === "es" ? "Español" : "Inglés"),
            onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setD((x) => ({ ...x, [k]: { ...x[k], [l]: e.target.value } })),
          };
          return rows ? <textarea key={l} rows={rows} {...props} /> : <input key={l} {...props} />;
        })}
      </div>
    </fieldset>
  );

  return (
    <Dialog
      title={p ? `Editar ${p.title}` : "Nuevo proyecto"}
      description="Si dejas vacío un idioma, se usa el texto del otro."
      onClose={onClose}
      busy={busy}
      width="max-w-3xl"
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button className="btn btn-primary" form="portfolio-form" disabled={busy}>
            {busy ? "Guardando…" : d.hidden ? "Guardar oculto" : p ? "Guardar" : "Publicar"}
          </button>
        </>
      }
    >
      <form id="portfolio-form" className="flex flex-col gap-5" onSubmit={save}>
        {error && (
          <p ref={alert} role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Nombre">
            <input className="input" value={d.title} onChange={set("title")} maxLength={120} required />
          </Field>
          <Field label="Es">
            <select className="input" value={d.kind} onChange={set("kind")}>
              {PORTFOLIO_KINDS.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Filtro del portafolio">
            <select className="input" value={d.category} onChange={set("category")}>
              {PORTFOLIO_CATEGORIES.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="label">Imagen</span>
          <div className="flex flex-wrap items-center gap-4">
            <Thumb src={src} colors={d.colors} className="h-28 w-48" />
            <div className="flex flex-col items-start gap-2">
              <input
                ref={file}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                aria-label="Elegir imagen"
                tabIndex={-1}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  setError(undefined);
                  try {
                    setImage(await shrink(f));
                  } catch (err) {
                    setError((err as Error).message);
                  }
                }}
              />
              <span className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-sm" onClick={() => file.current?.click()}>
                  <ImagePlus className="size-3.5" aria-hidden /> {src ? "Cambiar" : "Subir imagen"}
                </button>
                {src && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setImage(null)}>
                    Quitar
                  </button>
                )}
              </span>
              <span className="hint">Captura horizontal; se ve la parte de arriba. Se reduce sola.</span>
            </div>
          </div>
          {!src && (
            <div className="mt-2 flex flex-wrap items-end gap-4">
              <Field label="Dibujo sin imagen">
                <select className="input" value={d.layout} onChange={set("layout")}>
                  {PORTFOLIO_LAYOUTS.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </Field>
              {([0, 1] as const).map((i) => (
                <Field key={i} label={`Color ${i + 1}`}>
                  <input
                    type="color"
                    className="h-9 w-14 cursor-pointer rounded-md border border-line bg-surface"
                    value={d.colors[i]}
                    onChange={(e) => setD((x) => ({ ...x, colors: i === 0 ? [e.target.value, x.colors[1]] : [x.colors[0], e.target.value] }))}
                  />
                </Field>
              ))}
            </div>
          )}
        </div>

        {both("type", "Tipo", undefined, { es: "Sitio web · Restaurante", en: "Website · Restaurant" })}
        {both("summary", "Resumen", 3)}
        {both("challenge", "El reto", 4)}
        {both("solution", "La solución", 6)}
        <Field label="Tecnologías" hint="Separadas por comas">
          <input className="input" value={d.technologies} onChange={set("technologies")} placeholder="React, TypeScript, Cloudflare Workers" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Sitio en vivo">
            <input className="input" value={d.url} onChange={set("url")} placeholder="https://" inputMode="url" />
          </Field>
          <Field label="Código">
            <input className="input" value={d.repo} onChange={set("repo")} placeholder="https://github.com/…" inputMode="url" />
          </Field>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={d.featured} onChange={(e) => setD((x) => ({ ...x, featured: e.target.checked }))} /> Destacado en la portada
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={d.hidden} onChange={(e) => setD((x) => ({ ...x, hidden: e.target.checked }))} /> Oculto en la web
          </label>
        </div>
      </form>
    </Dialog>
  );
}
