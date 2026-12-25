"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { BadgeCheck, Check, Copy, ExternalLink, EyeOff, FolderKanban, Inbox, MessageSquareReply, Pencil, Pin, PinOff, Plus, Send, Star, Trash2 } from "lucide-react";
import { REVIEW_TEXT_MAX, averageRating, reviewRequest, reviewStatusLabel, type PortfolioItem, type Review, type ReviewStatus } from "@/core/reviews";
import { api, postJson } from "../data/DataProvider";
import { Dialog, Field } from "../clients/Dialog";
import { Card, EmptyState, Loading, Notice, PageHeader, RowsSkeleton, StatCard, StatCardSkeleton } from "../ui";

type ReviewView = Review & { client?: { id: string; name: string }; project?: { id: string; name: string }; showsIn?: string };
type ProjectOption = { id: string; name: string; client: string; portfolioId?: string };

interface Data {
  reviews: ReviewView[];
  projects: ProjectOption[];
  portfolio: PortfolioItem[];
  link?: string;
  linkEs?: string;
  main: boolean;
  portalConfigured: boolean;
  publishError?: string;
}

const dayFmt = new Intl.DateTimeFormat("es", { day: "numeric", month: "short", year: "numeric" });
const fmtDay = (d: string) => dayFmt.format(new Date(d.length === 10 ? `${d}T12:00:00` : d));
const todayStr = () => new Date().toLocaleDateString("sv");

const STATUS_CLS: Record<ReviewStatus, string> = {
  pending: "bg-warning-soft text-warning",
  published: "bg-success-soft text-success",
  hidden: "bg-surface-2 text-muted",
};

function Stars({ value }: { value: number }) {
  return (
    <span className="inline-flex gap-0.5" role="img" aria-label={`${value} de 5 estrellas`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={`size-3.5 ${n <= value ? "fill-current text-fg" : "text-line-strong"}`} aria-hidden />
      ))}
    </span>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-sm"
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />} {done ? "Copiado" : label}
    </button>
  );
}

/** Aviso fijo: se quita solo cuando se arregla lo que cuenta. */
function Banner({ warn, children }: { warn?: boolean; children: React.ReactNode }) {
  return (
    <p role="status" className={`rounded-lg px-4 py-3 text-sm ${warn ? "bg-warning-soft text-warning" : "bg-surface-2 text-fg-2"}`}>
      {children}
    </p>
  );
}

/** Reseñas de tu web: apruebas cuáles se publican, respondes y pides nuevas. */
export function Reviews() {
  const [data, setData] = useState<Data>();
  const [error, setError] = useState<string>();
  const [busyId, setBusyId] = useState<string>();
  const [filter, setFilter] = useState<"published" | "hidden">("published");
  const [asking, setAsking] = useState(false);
  const [editing, setEditing] = useState<ReviewView | "new">();
  const [replying, setReplying] = useState<ReviewView>();
  const [linking, setLinking] = useState<ReviewView>();

  const load = useCallback(
    () =>
      api<Data>("/api/reviews")
        .then(setData)
        .catch((e: Error) => setError(e.message)),
    [],
  );
  useEffect(() => {
    void Promise.resolve().then(load);
    // Llegó algo de tu web mientras la pantalla está abierta.
    window.addEventListener("live:leads", load);
    return () => window.removeEventListener("live:leads", load);
  }, [load]);

  async function run(r: ReviewView, fn: () => Promise<unknown>) {
    setBusyId(r.id);
    setError(undefined);
    try {
      await fn();
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(undefined);
    }
  }
  const patch = (r: ReviewView, body: object) => run(r, () => postJson(`/api/reviews/${r.id}`, body, "PATCH"));
  const remove = (r: ReviewView) => {
    if (window.confirm(`¿Borrar la reseña de ${r.name}? No se puede deshacer.`)) void run(r, () => api(`/api/reviews/${r.id}`, { method: "DELETE" }));
  };

  const groups = useMemo(() => {
    const by = (s: ReviewStatus) => (data?.reviews ?? []).filter((r) => r.status === s);
    return { pending: by("pending"), published: by("published"), hidden: by("hidden") };
  }, [data]);
  const average = averageRating(groups.published);
  const list = groups[filter];

  const card = (r: ReviewView) => (
    <li key={r.id} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium">{r.name}</span>
        {r.company && <span className="text-sm text-muted">{r.company}</span>}
        <Stars value={r.rating} />
        {r.pinned && <span className="badge bg-surface-2 text-xs text-fg-2">Destacada</span>}
        {r.status !== "published" && r.status !== "pending" && <span className={`badge text-xs font-medium ${STATUS_CLS[r.status]}`}>{reviewStatusLabel(r.status)}</span>}
      </div>
      <p className="text-sm whitespace-pre-wrap text-fg-2">{r.text}</p>
      {r.reply && (
        <p className="border-l-2 border-line-strong pl-3 text-sm whitespace-pre-wrap text-muted">
          <span className="font-medium text-fg-2">Tu respuesta:</span> {r.reply}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
        <span>{fmtDay(r.date)}</span>
        {r.source === "portal" && <span>· Desde su portal</span>}
        {r.client ? (
          <Link href={`/clientes/${r.client.id}`} className="inline-flex items-center gap-1 text-fg-2 hover:underline">
            <BadgeCheck className="size-3.5" aria-hidden /> Cliente tuyo: {r.client.name}
          </Link>
        ) : (
          <span>· {r.source === "manual" ? `Añadida por ti${r.origin ? ` (${r.origin})` : ""}` : "No coincide con ningún cliente"}</span>
        )}
        {r.email && <span>· {r.email}</span>}
        {r.consent && <span title={new Date(r.consent.at).toLocaleString("es")}>· Aceptó la política (versión {r.consent.version})</span>}
      </div>
      <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
        <FolderKanban className="size-3.5" aria-hidden />
        {r.project ? <span className="text-fg-2">{r.project.name}</span> : <span>Sin proyecto</span>}
        <span>· {r.showsIn ? `En tu web, en la ficha de ${data?.portfolio.find((p) => p.id === r.showsIn)?.title ?? r.showsIn}` : "No sale en ninguna ficha de tu portafolio"}</span>
        {r.link && (
          <a href={r.link} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1 text-fg-2 hover:underline">
            · <ExternalLink className="size-3.5 shrink-0" aria-hidden /> <span className="truncate">Lleva a {r.link.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}</span>
          </a>
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        {r.status !== "published" && (
          <button className="btn btn-primary btn-sm" onClick={() => void patch(r, { status: "published" })} disabled={busyId === r.id}>
            <Check className="size-3.5" aria-hidden /> Publicar
          </button>
        )}
        {r.status !== "hidden" && (
          <button className="btn btn-sm" onClick={() => void patch(r, { status: "hidden" })} disabled={busyId === r.id}>
            <EyeOff className="size-3.5" aria-hidden /> {r.status === "pending" ? "No publicar" : "Ocultar"}
          </button>
        )}
        {r.status === "published" && (
          <button className="btn btn-sm" onClick={() => void patch(r, { pinned: !r.pinned })} disabled={busyId === r.id}>
            {r.pinned ? <PinOff className="size-3.5" aria-hidden /> : <Pin className="size-3.5" aria-hidden />} {r.pinned ? "Quitar destacada" : "Destacar"}
          </button>
        )}
        <button className="btn btn-sm" onClick={() => setLinking(r)} disabled={busyId === r.id}>
          <FolderKanban className="size-3.5" aria-hidden /> Proyecto y enlace
        </button>
        <button className="btn btn-sm" onClick={() => setReplying(r)} disabled={busyId === r.id}>
          <MessageSquareReply className="size-3.5" aria-hidden /> {r.reply ? "Editar respuesta" : "Responder"}
        </button>
        <button className="btn btn-ghost btn-sm" onClick={() => setEditing(r)} disabled={busyId === r.id}>
          <Pencil className="size-3.5" aria-hidden /> Editar
        </button>
        <button className="btn btn-ghost btn-sm" onClick={() => remove(r)} disabled={busyId === r.id}>
          <Trash2 className="size-3.5" aria-hidden /> Borrar
        </button>
      </div>
    </li>
  );

  return (
    <>
      <PageHeader
        title="Reseñas"
        description="Lo que opinan de tu trabajo. Las que dejan en tu web llegan aquí y solo se publican las que apruebas."
        actions={
          <>
            <button className="btn" onClick={() => setEditing("new")} disabled={!data}>
              <Plus className="size-4" aria-hidden /> Añadir a mano
            </button>
            <button className="btn btn-primary" onClick={() => setAsking(true)} disabled={!data}>
              <Send className="size-4" aria-hidden /> Pedir reseña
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
      {data && !data.main && (
        <div className="mb-4">
          <Banner>Tu web publica las reseñas de la cuenta principal: las de esta cuenta solo se guardan aquí.</Banner>
        </div>
      )}
      {data?.main && !data.portalConfigured && (
        <div className="mb-4">
          <Banner>Conecta el portal (PORTAL_URL y PORTAL_SECRET en .env.local) para recibir reseñas de tu web y publicarlas.</Banner>
        </div>
      )}
      {data?.publishError && (
        <div className="mb-4">
          <Banner warn>Los últimos cambios aún no están en tu web: {data.publishError} Se reintenta solo cada minuto.</Banner>
        </div>
      )}

      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-3">
        {data ? (
          <>
            <StatCard label="Por revisar" value={groups.pending.length} detail="Aún no se ven en tu web" icon={<Inbox className="size-4" />} />
            <StatCard label="Publicadas" value={groups.published.length} detail={`${groups.hidden.length} ${groups.hidden.length === 1 ? "oculta" : "ocultas"}`} icon={<Check className="size-4" />} />
            <StatCard label="Media" value={average === undefined ? "—" : average.toLocaleString("es")} detail="De las publicadas, sobre 5" icon={<Star className="size-4" />} />
          </>
        ) : (
          Array.from({ length: 3 }, (_, i) => <StatCardSkeleton key={i} />)
        )}
      </div>

      {groups.pending.length > 0 && (
        <Card title={`Por revisar (${groups.pending.length})`} description="Comprueba que sean de personas reales antes de publicarlas." className="mb-5">
          <ul className="flex flex-col divide-y divide-line">{groups.pending.map(card)}</ul>
        </Card>
      )}

      {!data ? (
        <Loading>
          <div className="card">
            <RowsSkeleton rows={4} cols={3} />
          </div>
        </Loading>
      ) : data.reviews.length === 0 ? (
        <EmptyState
          title="Aún no tienes reseñas"
          action={
            <button className="btn btn-primary" onClick={() => setAsking(true)}>
              <Send className="size-4" aria-hidden /> Pedir la primera
            </button>
          }
        >
          Envía el enlace a los clientes que quedaron contentos. La sección aparece en tu web cuando publiques la primera.
        </EmptyState>
      ) : (
        <Card
          title={filter === "published" ? "En tu web" : "Ocultas"}
          actions={
            <div className="flex gap-1" role="group" aria-label="Mostrar">
              {(["published", "hidden"] as const).map((f) => (
                <button key={f} className={`btn btn-sm ${filter === f ? "btn-primary" : ""}`} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                  {f === "published" ? "Publicadas" : "Ocultas"} ({groups[f].length})
                </button>
              ))}
            </div>
          }
        >
          {list.length ? <ul className="flex flex-col divide-y divide-line">{list.map(card)}</ul> : <p className="hint">{filter === "published" ? "Ninguna publicada todavía." : "Ninguna oculta."}</p>}
        </Card>
      )}

      {asking && data && <AskDialog data={data} onClose={() => setAsking(false)} />}
      {replying && (
        <ReplyDialog
          review={replying}
          onClose={() => setReplying(undefined)}
          onSaved={async () => {
            setReplying(undefined);
            await load();
          }}
        />
      )}
      {linking && data && (
        <LinkDialog
          review={linking}
          data={data}
          onClose={() => setLinking(undefined)}
          onSaved={async () => {
            setLinking(undefined);
            await load();
          }}
        />
      )}
      {editing && (
        <EditDialog
          review={editing === "new" ? undefined : editing}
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

function AskDialog({ data, onClose }: { data: Data; onClose(): void }) {
  return (
    <Dialog title="Pedir reseña" description="El enlace abre tu web con el formulario ya listo. Envíalo a clientes con los que hayas trabajado." onClose={onClose}>
      {data.link && data.linkEs ? (
        <div className="flex flex-col gap-5">
          {([["Español", "es", data.linkEs], ["Inglés", "en", data.link]] as const).map(([label, lang, link]) => (
            <div key={lang} className="flex flex-col gap-2">
              <span className="label">{label}</span>
              <p className="rounded-md bg-surface-2 px-3 py-2 text-sm break-words text-fg-2">{reviewRequest(link, lang)}</p>
              <div className="flex flex-wrap gap-2">
                <CopyButton value={reviewRequest(link, lang)} label="Copiar mensaje" />
                <CopyButton value={link} label="Copiar solo el enlace" />
              </div>
            </div>
          ))}
          <p className="hint">Pídela a todos, no solo a quien esperas que ponga 5 estrellas, y si ofreces algo a cambio, que lo diga la reseña: en EE. UU. lo exige la FTC.</p>
        </div>
      ) : (
        <p className="text-sm text-fg-2">
          Falta la dirección de tu web: ponla en <Link href="/referidos" className="underline">Referidos → Ajustes → Web de los enlaces</Link>.
        </p>
      )}
    </Dialog>
  );
}

/** Formulario dentro de un diálogo: guarda, muestra el error y bloquea mientras tanto. */
function useSave(onSaved: () => Promise<unknown>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function save(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return { busy, error, save };
}

function FormError({ children }: { children?: string }) {
  if (!children) return null;
  return (
    <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
      {children}
    </p>
  );
}

function Actions({ form, busy, onClose, label = "Guardar" }: { form: string; busy: boolean; onClose(): void; label?: string }) {
  return (
    <>
      <button className="btn" onClick={onClose} disabled={busy}>
        Cancelar
      </button>
      <button className="btn btn-primary" form={form} disabled={busy}>
        {label}
      </button>
    </>
  );
}

function ReplyDialog({ review, onClose, onSaved }: { review: ReviewView; onClose(): void; onSaved(): Promise<unknown> }) {
  const [reply, setReply] = useState(review.reply ?? "");
  const { busy, error, save } = useSave(onSaved);
  return (
    <Dialog title={`Responder a ${review.name}`} description="Tu respuesta es pública: se ve debajo de la reseña." onClose={onClose} busy={busy} footer={<Actions form="review-reply" busy={busy} onClose={onClose} />}>
      <form
        id="review-reply"
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save(() => postJson(`/api/reviews/${review.id}`, { reply }, "PATCH"));
        }}
      >
        <FormError>{error}</FormError>
        <p className="text-sm whitespace-pre-wrap text-muted">{review.text}</p>
        <Field label="Respuesta" hint="Vacía: se quita">
          <textarea className="input min-h-28 resize-y" value={reply} onChange={(e) => setReply(e.target.value)} maxLength={1000} autoFocus />
        </Field>
      </form>
    </Dialog>
  );
}

/** A qué proyecto se refiere, en qué ficha de tu portafolio se muestra y a dónde lleva su tarjeta. */
function LinkDialog({ review, data, onClose, onSaved }: { review: ReviewView; data: Data; onClose(): void; onSaved(): Promise<unknown> }) {
  const [projectId, setProjectId] = useState(review.projectId ?? "");
  const [portfolioId, setPortfolioId] = useState(review.showsIn ?? "");
  const [link, setLink] = useState(review.link ?? "");
  const { busy, error, save } = useSave(onSaved);
  // Los del cliente que la escribió, primero.
  const mine = data.projects.filter((p) => review.client && p.client === review.client.name);
  const rest = data.projects.filter((p) => !mine.includes(p));
  const option = (p: ProjectOption) => (
    <option key={p.id} value={p.id}>
      {p.client} · {p.name}
    </option>
  );
  return (
    <Dialog title={`Proyecto y enlace de la reseña de ${review.name}`} onClose={onClose} busy={busy} footer={<Actions form="review-project" busy={busy} onClose={onClose} />}>
      <form
        id="review-project"
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save(() => postJson(`/api/reviews/${review.id}`, { projectId: projectId || null, portfolioId, link }, "PATCH"));
        }}
      >
        <FormError>{error}</FormError>
        <Field label="Proyecto" hint="Al asociarla, la reseña sale en tu web como de un cliente verificado.">
          <select
            className="input"
            value={projectId}
            onChange={(e) => {
              setProjectId(e.target.value);
              const suggested = data.projects.find((p) => p.id === e.target.value)?.portfolioId;
              if (suggested) setPortfolioId(suggested);
            }}
          >
            <option value="">Sin proyecto</option>
            {mine.length > 0 && <optgroup label="De este cliente">{mine.map(option)}</optgroup>}
            {rest.length > 0 && (mine.length > 0 ? <optgroup label="Otros">{rest.map(option)}</optgroup> : rest.map(option))}
          </select>
        </Field>
        {data.portfolio.length > 0 ? (
          <Field label="Ficha de tu portafolio" hint="Se ve al abrir ese proyecto en tu web. Se recuerda para las próximas reseñas del mismo proyecto.">
            <select className="input" value={portfolioId} onChange={(e) => setPortfolioId(e.target.value)}>
              <option value="">En ninguna</option>
              {data.portfolio.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <p className="hint">
            Aún no hay proyectos en tu{" "}
            <Link href="/portafolio" className="underline">
              portafolio
            </Link>
            .
          </p>
        )}
        <Field
          label="Enlace (URL)"
          hint={
            link.trim()
              ? "Al pulsar la tarjeta en tu web se abre esta dirección en otra pestaña."
              : portfolioId
                ? "Vacío: al pulsar la tarjeta se abre la ficha del portafolio que elegiste arriba."
                : "Vacío y sin ficha: la tarjeta no lleva a ningún sitio."
          }
        >
          <input className="input" inputMode="url" value={link} onChange={(e) => setLink(e.target.value)} maxLength={500} placeholder="https://" />
        </Field>
      </form>
    </Dialog>
  );
}

function EditDialog({ review, onClose, onSaved }: { review?: ReviewView; onClose(): void; onSaved(): Promise<unknown> }) {
  const own = !review || review.source === "manual";
  const [d, setD] = useState({
    name: review?.name ?? "",
    company: review?.company ?? "",
    email: review?.email ?? "",
    rating: String(review?.rating ?? 5),
    text: review?.text ?? "",
    origin: review?.origin ?? "",
    date: review?.date ?? todayStr(),
  });
  const [publish, setPublish] = useState(true);
  const { busy, error, save } = useSave(onSaved);
  const set = (k: keyof typeof d) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setD((x) => ({ ...x, [k]: e.target.value }));
  return (
    <Dialog
      title={review ? "Editar reseña" : "Añadir reseña"}
      description={review ? undefined : "Solo reseñas reales que te dejaron por otra vía, tal como las escribieron y con su permiso."}
      onClose={onClose}
      busy={busy}
      footer={<Actions form="review-edit" busy={busy} onClose={onClose} />}
    >
      <form
        id="review-edit"
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const who = { name: d.name, company: d.company, email: d.email };
          const body = own ? { ...who, rating: Number(d.rating), text: d.text, origin: d.origin, date: d.date } : who;
          void save(() => (review ? postJson(`/api/reviews/${review.id}`, body, "PATCH") : postJson("/api/reviews", { ...body, ...(publish ? { status: "published" } : {}) })));
        }}
      >
        <FormError>{error}</FormError>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nombre">
            <input className="input" value={d.name} onChange={set("name")} maxLength={120} required />
          </Field>
          <Field label="Negocio o cargo">
            <input className="input" value={d.company} onChange={set("company")} maxLength={120} />
          </Field>
        </div>
        <Field label="Email" hint="Solo lo ves tú. Si coincide con un cliente, sale como cliente verificado.">
          <input className="input" type="email" value={d.email} onChange={set("email")} maxLength={200} />
        </Field>
        {own ? (
          <>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Estrellas">
                <select className="input" value={d.rating} onChange={set("rating")}>
                  {[5, 4, 3, 2, 1].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Dónde la dejó">
                <input className="input" value={d.origin} onChange={set("origin")} maxLength={40} placeholder="Google" />
              </Field>
              <Field label="Fecha">
                <input className="input" type="date" value={d.date} onChange={set("date")} max={todayStr()} />
              </Field>
            </div>
            <Field label="Texto">
              <textarea className="input min-h-28 resize-y" value={d.text} onChange={set("text")} maxLength={REVIEW_TEXT_MAX} required />
            </Field>
          </>
        ) : (
          <p className="hint">El texto y las estrellas no se pueden cambiar: son de quien la escribió. Si algo no te cuadra, respóndele o no la publiques.</p>
        )}
        {!review && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={publish} onChange={(e) => setPublish(e.target.checked)} /> Publicarla ya en tu web
          </label>
        )}
      </form>
    </Dialog>
  );
}
