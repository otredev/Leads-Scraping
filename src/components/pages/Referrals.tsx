"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Check, Copy, ExternalLink, HandCoins, Inbox, Plus, Settings2, Trash2, UserPlus, Users, Wallet, X } from "lucide-react";
import { formatMoney } from "@/core/clients";
import { referrerStatusLabel, type Money, type Referrer, type ReferralSettings, type ReferrerStats } from "@/core/referrals";
import { api, postJson } from "../data/DataProvider";
import { Dialog, Field } from "../clients/Dialog";
import { Card, EmptyState, Loading, Notice, PageHeader, RowsSkeleton, StatCard, StatCardSkeleton, nf } from "../ui";

export interface ReferrerView extends Referrer {
  link: string;
  pageUrl?: string;
  stats: ReferrerStats;
  leads: number;
}

interface Data {
  referrers: ReferrerView[];
  settings: ReferralSettings & { defaultPercent: number };
  site?: string;
  portalConfigured: boolean;
  currency: string;
}

const plural = (n: number, one: string, many: string) => `${nf.format(n)} ${n === 1 ? one : many}`;

const dayFmt = new Intl.DateTimeFormat("es", { day: "numeric", month: "short", year: "numeric" });
const fmtDay = (d: string) => dayFmt.format(new Date(d.length === 10 ? `${d}T12:00:00` : d));
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** "120 € + 40 US$"; vacío → 0 en la moneda indicada. */
function moneyList(list: Money[], fallback: string) {
  const shown = list.filter((m) => m.amount > 0);
  return shown.length ? shown.map((m) => formatMoney(m.amount, m.currency)).join(" + ") : formatMoney(0, fallback);
}

function sum(lists: Money[][]): Money[] {
  const out: Money[] = [];
  for (const m of lists.flat()) {
    const x = out.find((o) => o.currency === m.currency);
    if (x) x.amount = Math.round((x.amount + m.amount) * 100) / 100;
    else out.push({ ...m });
  }
  return out;
}

const STATUS_CLS: Record<string, string> = {
  active: "bg-success-soft text-success",
  pending: "bg-warning-soft text-warning",
  paused: "bg-surface-2 text-muted",
  rejected: "bg-danger-soft text-danger",
};

function StatusPill({ status }: { status: string }) {
  return <span className={`badge text-xs font-medium ${STATUS_CLS[status] ?? ""}`}>{referrerStatusLabel(status)}</span>;
}

function CopyButton({ value, label = "Copiar" }: { value: string; label?: string }) {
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

/** Referidos: quién te recomienda, cuánto ha generado y cuánto le debes. */
export function Referrals() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [data, setData] = useState<Data>();
  const [error, setError] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [busyId, setBusyId] = useState<string>();
  const [q, setQ] = useState("");
  const [showRejected, setShowRejected] = useState(false);
  const [hidePortalHint, setHidePortalHint] = useState(false);
  const openId = params.get("id") ?? undefined;

  const load = useCallback(
    () =>
      api<Data>("/api/referrals")
        .then(setData)
        .catch((e: Error) => setError(e.message)),
    [],
  );
  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  const open = (id?: string) => router.replace(id ? `${pathname}?id=${id}` : pathname, { scroll: false });

  const pending = data?.referrers.filter((r) => r.status === "pending") ?? [];
  const rejected = data?.referrers.filter((r) => r.status === "rejected") ?? [];
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data?.referrers ?? [])
      .filter((r) => r.status === "active" || r.status === "paused" || (showRejected && r.status === "rejected"))
      .filter((r) => !s || [r.name, r.code, r.email, r.phone].some((v) => v?.toLowerCase().includes(s)));
  }, [data, q, showRejected]);
  const current = data?.referrers.find((r) => r.id === openId);

  async function setStatus(r: ReferrerView, status: Referrer["status"]) {
    setBusyId(r.id);
    try {
      await postJson(`/api/referrals/${r.id}`, { status }, "PATCH");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(undefined);
    }
  }

  const totals = useMemo(() => {
    const live = (data?.referrers ?? []).filter((r) => r.status !== "rejected");
    return {
      active: live.filter((r) => r.status === "active").length,
      clients: live.reduce((n, r) => n + r.stats.clients.length, 0),
      leads: live.reduce((n, r) => n + r.leads, 0),
      visits: live.reduce((n, r) => n + (r.visits ?? 0), 0),
      earned: sum(live.map((r) => r.stats.earned)),
      expected: sum(live.map((r) => r.stats.expected)),
      pending: sum(live.map((r) => r.stats.pending)),
    };
  }, [data]);

  return (
    <>
      <PageHeader
        title="Referidos"
        description="Personas que te recomiendan. Ganan un porcentaje del primer proyecto de cada cliente que traen (el proyecto por el que te contactó), a medida que lo paga."
        actions={
          <div className="flex gap-2">
            <button className="btn" onClick={() => setSettingsOpen(true)} disabled={!data}>
              <Settings2 className="size-4" aria-hidden /> Ajustes
            </button>
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              <Plus className="size-4" aria-hidden /> Nuevo referido
            </button>
          </div>
        }
      />
      {error && (
        <div className="mb-4">
          <Notice tone="error" onClose={() => setError(undefined)}>
            {error}
          </Notice>
        </div>
      )}
      {data && !data.portalConfigured && !hidePortalHint && (
        <div className="mb-4">
          <Notice onClose={() => setHidePortalHint(true)}>
            Conecta el portal (PORTAL_URL y PORTAL_SECRET en .env.local) para activar las páginas privadas de los referidos y recibir los formularios de tu web.
          </Notice>
        </div>
      )}

      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {data ? (
          <>
            <StatCard label="Referidos activos" value={totals.active} detail={`${plural(totals.visits, "visita", "visitas")} · ${plural(totals.leads, "contacto", "contactos")}`} icon={<Users className="size-4" />} />
            <StatCard label="Clientes referidos" value={totals.clients} detail="Llegaron por un referido" icon={<UserPlus className="size-4" />} />
            <StatCard label="Comisión generada" value={moneyList(totals.earned, data.currency)} detail={totals.expected.length ? `De ${moneyList(totals.expected, data.currency)} si se pagan enteros` : "Su % del primer proyecto"} icon={<HandCoins className="size-4" />} />
            <StatCard label="Por pagar" value={moneyList(totals.pending, data.currency)} detail="Generada menos pagada" icon={<Wallet className="size-4" />} />
          </>
        ) : (
          Array.from({ length: 4 }, (_, i) => <StatCardSkeleton key={i} />)
        )}
      </div>

      {pending.length > 0 && (
        <Card title={`Solicitudes (${pending.length})`} description="Personas que pidieron ser referidas desde tu web. Al aprobarlas se activa su enlace y su página privada." className="mb-5">
          <ul className="flex flex-col divide-y divide-line">
            {pending.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start gap-3 py-3 first:pt-0 last:pb-0">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{r.name}</span>
                  <span className="block text-xs text-muted">
                    {[r.email, r.phone, r.application?.at && fmtDay(r.application.at)].filter(Boolean).join(" · ")}
                  </span>
                  {r.application?.message && <span className="mt-1 block text-sm whitespace-pre-wrap text-fg-2">{r.application.message}</span>}
                </span>
                <span className="flex gap-2">
                  <button className="btn btn-sm" onClick={() => open(r.id)}>
                    Ver
                  </button>
                  <button className="btn btn-sm" onClick={() => void setStatus(r, "rejected")} disabled={busyId === r.id}>
                    <X className="size-3.5" aria-hidden /> Rechazar
                  </button>
                  <button className="btn btn-primary btn-sm" onClick={() => void setStatus(r, "active")} disabled={busyId === r.id}>
                    <Check className="size-3.5" aria-hidden /> Aprobar
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card bodyClassName="p-0">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3 sm:px-5">
          <input className="input min-w-0 flex-1 sm:max-w-sm" placeholder="Buscar por nombre, código, email…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar referidos" />
          {rejected.length > 0 && (
            <label className="flex items-center gap-2 text-sm text-fg-2">
              <input type="checkbox" className="size-4 accent-primary" checked={showRejected} onChange={(e) => setShowRejected(e.target.checked)} />
              Rechazados ({rejected.length})
            </label>
          )}
        </div>
        {!data ? (
          <Loading label="Cargando referidos…">
            <div className="p-5">
              <RowsSkeleton rows={4} cols={4} />
            </div>
          </Loading>
        ) : data.referrers.filter((r) => r.status !== "pending").length === 0 ? (
          <div className="p-5">
            <EmptyState
              title="Aún no tienes referidos"
              action={
                <button className="btn btn-primary" onClick={() => setCreating(true)}>
                  <Plus className="size-4" aria-hidden /> Nuevo referido
                </button>
              }
            >
              Crea uno para un cliente o amigo que te recomiende: tendrá su enlace (tuweb.com/?ref=CÓDIGO) y una página privada con sus visitas, clientes y
              comisiones. También pueden pedirlo desde el formulario de tu web.
            </EmptyState>
          </div>
        ) : list.length === 0 ? (
          <p className="hint p-5">Ningún referido coincide con la búsqueda.</p>
        ) : (
          <ul className="divide-y divide-line">
            {list.map((r) => (
              <li key={r.id}>
                <button
                  className="grid w-full grid-cols-1 gap-2 px-4 py-3 text-left hover:bg-surface-2 sm:px-5 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-center md:gap-4"
                  onClick={() => open(r.id)}
                >
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <span className="truncate font-medium">{r.name}</span>
                      {r.status !== "active" && <StatusPill status={r.status} />}
                    </span>
                    <span className="block truncate text-xs text-muted">
                      {r.code} · {r.percent}%{r.lastError ? " · error al publicar" : ""}
                    </span>
                  </span>
                  <span className="text-[13px] text-fg-2">
                    {plural(r.visits ?? 0, "visita", "visitas")} · {plural(r.leads, "contacto", "contactos")} · {plural(r.stats.clients.length, "cliente", "clientes")}
                  </span>
                  <span className="text-[13px] tabular-nums text-fg-2">Generado {moneyList(r.stats.earned, data.currency)}</span>
                  <span className="text-[13px] tabular-nums md:text-right">
                    {r.stats.pending.some((m) => m.amount > 0) ? <span title="Por pagar">{moneyList(r.stats.pending, data.currency)}</span> : <span className="text-muted">Al día</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {creating && (
        <ReferrerForm
          defaultPercent={data?.settings.defaultPercent ?? 10}
          onClose={() => setCreating(false)}
          onSaved={(r) => {
            setCreating(false);
            void load().then(() => open(r.id));
          }}
        />
      )}
      {settingsOpen && data && (
        <SettingsDialog
          settings={data.settings}
          site={data.site}
          onClose={() => setSettingsOpen(false)}
          onSaved={() => {
            setSettingsOpen(false);
            void load();
          }}
        />
      )}
      {current && data && <ReferrerDialog referrer={current} currency={data.currency} portalConfigured={data.portalConfigured} onClose={() => open()} onChanged={load} />}
    </>
  );
}

// ── Crear ──

function ReferrerForm({ defaultPercent, onClose, onSaved }: { defaultPercent: number; onClose(): void; onSaved(r: ReferrerView): void }) {
  const [d, setD] = useState({ name: "", email: "", phone: "", percent: String(defaultPercent), code: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const set = (k: keyof typeof d) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setD((x) => ({ ...x, [k]: e.target.value }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      onSaved(await postJson<ReferrerView>("/api/referrals", { ...d, code: d.code.trim() || undefined }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Nuevo referido"
      description="Tendrá su enlace y una página privada con sus visitas, clientes y comisiones."
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button className="btn btn-primary" form="referrer-form" disabled={busy || !d.name.trim()}>
            Crear referido
          </button>
        </>
      }
    >
      <form id="referrer-form" className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={save}>
        {error && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger sm:col-span-2">
            {error}
          </p>
        )}
        <Field label="Nombre *" className="sm:col-span-2">
          <input className="input" value={d.name} onChange={set("name")} maxLength={120} required autoFocus />
        </Field>
        <Field label="Email">
          <input className="input" type="email" value={d.email} onChange={set("email")} />
        </Field>
        <Field label="Teléfono / WhatsApp">
          <input className="input" type="tel" value={d.phone} onChange={set("phone")} />
        </Field>
        <Field label="Comisión (%)" hint="Del primer proyecto de cada cliente que traiga">
          <input className="input" type="number" min={0} max={100} step="0.5" value={d.percent} onChange={set("percent")} />
        </Field>
        <Field label="Código" hint="Vacío: se genera a partir del nombre">
          <input className="input uppercase" value={d.code} onChange={set("code")} maxLength={16} placeholder="MARIA7K2" autoComplete="off" />
        </Field>
        <Field label="Notas" className="sm:col-span-2">
          <textarea className="input min-h-16 resize-y" value={d.notes} onChange={set("notes")} />
        </Field>
      </form>
    </Dialog>
  );
}

// ── Ajustes ──

function SettingsDialog({ settings, site, onClose, onSaved }: { settings: Data["settings"]; site?: string; onClose(): void; onSaved(): void }) {
  const [d, setD] = useState({ defaultPercent: String(settings.defaultPercent), siteUrl: settings.siteUrl ?? "", terms: settings.terms ?? "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await postJson("/api/referrals/settings", d, "PUT");
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Ajustes de referidos"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button className="btn" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          <button className="btn btn-primary" form="ref-settings" disabled={busy}>
            Guardar
          </button>
        </>
      }
    >
      <form id="ref-settings" className="flex flex-col gap-4" onSubmit={save}>
        {error && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
        <Field label="Comisión por defecto (%)" hint="Para los referidos nuevos y las solicitudes de tu web">
          <input className="input" type="number" min={0} max={100} step="0.5" value={d.defaultPercent} onChange={(e) => setD({ ...d, defaultPercent: e.target.value })} />
        </Field>
        <Field label="Web de los enlaces" hint={`Los enlaces serán ${(d.siteUrl || site || "https://tuweb.com").replace(/\/+$/, "")}/?ref=CÓDIGO. Vacío: la web de Ajustes → Portal.`}>
          <input className="input" value={d.siteUrl} onChange={(e) => setD({ ...d, siteUrl: e.target.value })} placeholder={site ?? "https://tuweb.com"} />
        </Field>
        <Field label="Condiciones" hint="Las ve el referido en su página: cuándo y cómo pagas, requisitos…">
          <textarea
            className="input min-h-28 resize-y"
            value={d.terms}
            onChange={(e) => setD({ ...d, terms: e.target.value })}
            maxLength={3000}
            placeholder="Pago las comisiones los primeros 5 días de cada mes por transferencia o Nequi."
          />
        </Field>
      </form>
    </Dialog>
  );
}

// ── Ficha ──

function ReferrerDialog({
  referrer: r,
  currency,
  portalConfigured,
  onClose,
  onChanged,
}: {
  referrer: ReferrerView;
  currency: string;
  portalConfigured: boolean;
  onClose(): void;
  onChanged(): Promise<unknown>;
}) {
  const [d, setD] = useState({ name: r.name, email: r.email ?? "", phone: r.phone ?? "", percent: String(r.percent), code: r.code, notes: r.notes ?? "" });
  // Moneda del pago: la de lo que tiene por cobrar (si no, la de Finanzas).
  const currencies = [...new Set([...r.stats.earned.map((m) => m.currency), currency])];
  const owed = r.stats.pending.find((m) => m.amount > 0);
  const [pay, setPay] = useState({ amount: owed ? String(owed.amount) : "", currency: owed?.currency ?? currency, date: todayStr(), note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const set = (k: keyof typeof d) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setD((x) => ({ ...x, [k]: e.target.value }));
  const dirty = d.name !== r.name || d.email !== (r.email ?? "") || d.phone !== (r.phone ?? "") || d.percent !== String(r.percent) || d.code !== r.code || d.notes !== (r.notes ?? "");

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      await onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const patch = (body: unknown) => run(() => postJson(`/api/referrals/${r.id}`, body, "PATCH"));

  const waDigits = r.phoneE164?.replace(/\D/g, "");
  const welcome = [
    `Hola ${r.name.split(" ")[0]}, ya tienes tu enlace de referido:`,
    r.link,
    "",
    `Ganas el ${r.percent}% del primer proyecto de cada cliente que llegue con él (el proyecto por el que me contacte; no cuentan mantenimientos ni suscripciones). Se va generando a medida que el cliente paga.`,
    ...(r.pageUrl ? ["", "Aquí puedes ver tus visitas, clientes y comisiones (es privado, no lo compartas):", r.pageUrl] : []),
  ].join("\n");

  return (
    <Dialog title={r.name} description={`${r.code} · ${referrerStatusLabel(r.status)}`} onClose={onClose} busy={busy} width="max-w-2xl">
      <div className="flex flex-col gap-5">
        {error && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
        {r.lastError && <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">No se pudo publicar su página: {r.lastError}</p>}

        {r.application && (r.application.privacy || r.application.terms) && (
          <p className="text-xs text-muted">
            Aceptó{" "}
            {[r.application.privacy && `la política de privacidad (versión ${r.application.privacy})`, r.application.terms && `los términos del programa (versión ${r.application.terms})`]
              .filter(Boolean)
              .join(" y ")}{" "}
            el {new Date(r.application.at).toLocaleString("es", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
          </p>
        )}

        {r.status === "pending" ? (
          <section className="flex flex-col gap-3 rounded-lg border border-line p-4">
            <p className="text-sm">
              Pidió ser referido desde tu web{r.application?.at ? ` el ${fmtDay(r.application.at)}` : ""}. Al aprobarlo se activa su enlace con el {r.percent}%.
            </p>
            {r.application?.message && <p className="text-sm whitespace-pre-wrap text-fg-2">{r.application.message}</p>}
            <div className="flex gap-2">
              <button className="btn btn-primary btn-sm" onClick={() => void patch({ status: "active" })} disabled={busy}>
                <Check className="size-3.5" aria-hidden /> Aprobar
              </button>
              <button className="btn btn-sm" onClick={() => void patch({ status: "rejected" })} disabled={busy}>
                <X className="size-3.5" aria-hidden /> Rechazar
              </button>
            </div>
          </section>
        ) : r.status === "rejected" ? (
          <section className="flex items-center justify-between gap-3 rounded-lg border border-line p-4 text-sm">
            <span>Rechazado: su enlace no está activo.</span>
            <button className="btn btn-sm" onClick={() => void patch({ status: "active" })} disabled={busy}>
              Aprobar
            </button>
          </section>
        ) : (
          <section className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <span className="label">Su enlace</span>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-md bg-surface-2 px-2.5 py-1.5 text-[13px]">{r.link}</code>
                <CopyButton value={r.link} />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="label">Su página privada</span>
              {r.pageUrl ? (
                <div className="flex flex-wrap items-center gap-2">
                  <code className="min-w-0 flex-1 truncate rounded-md bg-surface-2 px-2.5 py-1.5 text-[13px]">{r.pageUrl}</code>
                  <CopyButton value={r.pageUrl} />
                  <a className="btn btn-sm" href={r.pageUrl} target="_blank" rel="noreferrer">
                    <ExternalLink className="size-3.5" aria-hidden /> Abrir
                  </a>
                </div>
              ) : (
                <p className="hint">{portalConfigured ? "Se activa al publicar." : "Conecta el portal para activarla."}</p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {waDigits && (
                <a className="btn btn-primary btn-sm" href={`https://wa.me/${waDigits}?text=${encodeURIComponent(welcome)}`} target="_blank" rel="noreferrer">
                  Enviar por WhatsApp
                </a>
              )}
              <CopyButton value={welcome} label="Copiar mensaje de bienvenida" />
              {r.status === "active" ? (
                <button className="btn btn-sm" onClick={() => void patch({ status: "paused" })} disabled={busy}>
                  Pausar
                </button>
              ) : (
                <button className="btn btn-sm" onClick={() => void patch({ status: "active" })} disabled={busy}>
                  Reactivar
                </button>
              )}
              {r.pageUrl && (
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    if (window.confirm("Se creará un enlace nuevo a su página privada y el actual dejará de funcionar. ¿Continuar?")) void patch({ regenerateToken: true });
                  }}
                  disabled={busy}
                >
                  Renovar enlace de su página
                </button>
              )}
            </div>
          </section>
        )}

        <dl className="grid grid-cols-3 gap-2 text-center">
          {(
            [
              ["Visitas", nf.format(r.visits ?? 0)],
              ["Contactos", nf.format(r.leads)],
              ["Clientes", nf.format(r.stats.clients.length)],
              ["Generado", moneyList(r.stats.earned, currency)],
              ["Pagado", moneyList(r.stats.paidOut, currency)],
              ["Por pagar", moneyList(r.stats.pending, currency)],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="rounded-lg border border-line bg-surface-2 px-2 py-2">
              <dt className="text-xs text-muted">{k}</dt>
              <dd className="text-[15px] font-semibold tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>

        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Clientes</h3>
          {r.stats.clients.length === 0 ? (
            <p className="hint">Ninguno todavía. Enlaza un cliente desde su ficha (Editar → Referido por) o convierte un contacto que llegó con su enlace.</p>
          ) : (
            <>
              <ul className="divide-y divide-line rounded-lg border border-line">
                {r.stats.clients.map((c) => (
                  <li key={c.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                    <Link href={`/clientes/${c.id}`} className="min-w-0 shrink-0 truncate font-medium hover:underline">
                      {c.name}
                    </Link>
                    <span className="min-w-0 flex-1 truncate text-xs text-muted">
                      {c.project
                        ? `${c.project.name}${c.project.chosen ? "" : " (primer proyecto)"} · ${c.percent}% · cuenta ${moneyList(c.paid, currency)}${c.project.budget !== undefined ? ` de ${formatMoney(c.project.budget, c.project.currency)}` : ""}`
                        : `${c.percent}% · aún sin proyecto`}
                    </span>
                    <span className="tabular-nums">
                      {moneyList(c.commission, currency)}
                      {c.expected.length > 0 && <span className="text-xs text-muted"> / {moneyList(c.expected, currency)}</span>}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="hint">
                Cuenta solo el primer proyecto de cada cliente (o el que elijas en su ficha → Editar), hasta su presupuesto: no cuentan otros proyectos, mantenimientos ni
                suscripciones.
              </p>
            </>
          )}
        </section>

        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Comisiones pagadas</h3>
          {r.payouts.length > 0 && (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {r.payouts.map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span className="w-28 text-muted">{fmtDay(p.date)}</span>
                  <span className="min-w-0 flex-1 truncate">{p.note ?? "Comisión"}</span>
                  <span className="tabular-nums">{formatMoney(p.amount, p.currency)}</span>
                  <button
                    className="btn btn-ghost btn-sm"
                    aria-label="Borrar pago"
                    onClick={() => {
                      if (window.confirm("¿Borrar este pago? También se borra su gasto en Finanzas.")) void run(() => postJson(`/api/referrals/${r.id}/payouts/${p.id}`, {}, "DELETE"));
                    }}
                    disabled={busy}
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await postJson(`/api/referrals/${r.id}/payouts`, { amount: pay.amount, date: pay.date, note: pay.note || undefined, currency: pay.currency });
                setPay({ amount: "", currency: pay.currency, date: todayStr(), note: "" });
              });
            }}
          >
            <Field label={currencies.length > 1 ? "Importe" : `Importe (${pay.currency})`} className="w-32">
              <input className="input" type="number" min={0} step="0.01" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} required />
            </Field>
            {currencies.length > 1 && (
              <Field label="Moneda" className="w-24">
                <select className="input" value={pay.currency} onChange={(e) => setPay({ ...pay, currency: e.target.value })}>
                  {currencies.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="Fecha" className="w-40">
              <input className="input" type="date" value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} />
            </Field>
            <Field label="Nota" className="min-w-32 flex-1">
              <input className="input" value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} placeholder="Noviembre, Nequi…" maxLength={300} />
            </Field>
            <button className="btn btn-primary" disabled={busy || !pay.amount}>
              Registrar pago
            </button>
          </form>
          <p className="hint">
            {pay.currency === currency
              ? "Se guarda también como gasto de captación (canal \u201cReferido\u201d) en Finanzas."
              : `En ${pay.currency} no se suma a Finanzas (lleva ${currency}); añádelo allí convertido si quieres verlo como gasto.`}
          </p>
        </section>

        <section className="flex flex-col gap-3 border-t border-line pt-4">
          <h3 className="text-sm font-semibold">Datos</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Nombre">
              <input className="input" value={d.name} onChange={set("name")} maxLength={120} />
            </Field>
            <Field label="Código" hint="Si lo cambias, el enlace anterior deja de funcionar">
              <input className="input uppercase" value={d.code} onChange={set("code")} maxLength={16} />
            </Field>
            <Field label="Email">
              <input className="input" type="email" value={d.email} onChange={set("email")} />
            </Field>
            <Field label="Teléfono / WhatsApp">
              <input className="input" type="tel" value={d.phone} onChange={set("phone")} />
            </Field>
            <Field label="Comisión (%)" hint="Para sus clientes nuevos; los ya enlazados conservan el suyo">
              <input className="input" type="number" min={0} max={100} step="0.5" value={d.percent} onChange={set("percent")} />
            </Field>
            <Field label="Notas">
              <input className="input" value={d.notes} onChange={set("notes")} />
            </Field>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <button
              className="btn btn-sm text-danger"
              onClick={() => {
                if (window.confirm(`¿Borrar a ${r.name}? Sus clientes dejan de estar enlazados y su página deja de funcionar.`))
                  void run(async () => {
                    await postJson(`/api/referrals/${r.id}`, {}, "DELETE");
                    onClose();
                  });
              }}
              disabled={busy}
            >
              <Trash2 className="size-3.5" aria-hidden /> Borrar referido
            </button>
            <button className="btn btn-primary btn-sm" onClick={() => void patch({ ...d, code: d.code.toUpperCase() })} disabled={busy || !dirty}>
              Guardar cambios
            </button>
          </div>
        </section>
        <p className="hint flex items-center gap-1.5">
          <Inbox className="size-3.5" aria-hidden /> {r.source === "web" ? "Lo pidió desde tu web" : "Creado a mano"} el {fmtDay(r.createdAt)}
          {r.publishedAt ? ` · página actualizada el ${fmtDay(r.publishedAt)}` : ""}
        </p>
      </div>
    </Dialog>
  );
}
