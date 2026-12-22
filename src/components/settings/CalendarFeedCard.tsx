"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarPlus, Check, Copy, MoreHorizontal, RefreshCw, Upload } from "lucide-react";
import type { CalendarFeedStatus } from "@/core/calendar-feed";
import { api, postJson } from "../data/DataProvider";
import { MenuItem, Popover } from "../leads/Popover";
import { Card, Notice, Skeleton, nf, timeAgo } from "../ui";

/** Google Calendar abre su diálogo "Añadir calendario" con el enlace webcal:// del portal. */
const googleLink = (url: string) => `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(url.replace(/^https?:/, "webcal:"))}`;

/** Calendario suscrito: tus tareas con fecha y los hitos de tus proyectos en Google Calendar. */
export function CalendarFeedCard() {
  const [state, setState] = useState<CalendarFeedStatus>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [hideLastError, setHideLastError] = useState<string>();

  const load = useCallback(
    () =>
      api<CalendarFeedStatus>("/api/calendar-feed")
        .then(setState)
        .catch((e: Error) => setError(e.message)),
    [],
  );
  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  async function act(action: "enable" | "renew" | "publish" | "disable") {
    setBusy(action);
    setError(undefined);
    try {
      setState(
        action === "disable"
          ? await postJson<CalendarFeedStatus>("/api/calendar-feed", {}, "DELETE")
          : await postJson<CalendarFeedStatus>("/api/calendar-feed", { action }),
      );
    } catch (err) {
      setError((err as Error).message);
      await load();
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <Card
      title="Calendario en Google"
      description="Tus tareas con fecha y los hitos de tus proyectos, en tu Google Calendar"
      actions={
        state?.enabled && (
          <Popover buttonClassName="btn btn-ghost size-8 p-0" width="w-56" label={<MoreHorizontal className="size-4" aria-label="Opciones del calendario" />}>
            {(close) => (
              <>
                <MenuItem
                  onClick={() => {
                    close();
                    if (window.confirm("Se creará un enlace nuevo y el actual dejará de funcionar: tendrás que volver a añadirlo en Google Calendar. ¿Continuar?"))
                      void act("renew");
                  }}
                >
                  <RefreshCw className="size-4" aria-hidden /> Renovar enlace
                </MenuItem>
                <MenuItem
                  danger
                  onClick={() => {
                    close();
                    if (window.confirm("El enlace dejará de funcionar y Google Calendar dejará de mostrar tus tareas. ¿Desactivarlo?")) void act("disable");
                  }}
                >
                  Desactivar calendario
                </MenuItem>
              </>
            )}
          </Popover>
        )
      }
    >
      <div className="flex flex-col gap-3 text-[13.5px] text-fg-2">
        {error ? (
          <Notice tone="error" onClose={() => setError(undefined)}>
            {error}
          </Notice>
        ) : (
          state?.lastError &&
          hideLastError !== state.lastError && (
            <Notice tone="error" onClose={() => setHideLastError(state.lastError)}>
              No se pudo actualizar: {state.lastError}
            </Notice>
          )
        )}
        {!state ? (
          <Skeleton className="h-16" />
        ) : !state.portal ? (
          <p className="hint">
            El calendario se publica en tu portal, así que primero conéctalo: añade <code className="text-[12px]">PORTAL_URL</code> y{" "}
            <code className="text-[12px]">PORTAL_SECRET</code> a <code className="text-[12px]">.env.local</code>.
          </p>
        ) : !state.enabled ? (
          <>
            <p>
              Se crea un calendario con un enlace privado que añades una vez en Google Calendar. A partir de ahí, las tareas e hitos nuevos o cambiados
              aparecen solos, y los completados desaparecen.
            </p>
            <button className="btn btn-primary self-start" onClick={() => void act("enable")} disabled={Boolean(busy)}>
              <CalendarPlus className="size-4" aria-hidden />
              {busy ? "Activando…" : "Activar calendario"}
            </button>
          </>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <a className="btn btn-primary" href={googleLink(state.url!)} target="_blank" rel="noreferrer">
                <CalendarPlus className="size-4" aria-hidden /> Añadir a Google Calendar
              </a>
              <button className="btn" onClick={() => void act("publish")} disabled={Boolean(busy)} title="Se actualiza solo cada 5 minutos si algo cambia">
                <Upload className={`size-4 ${busy === "publish" ? "animate-pulse" : ""}`} aria-hidden /> Publicar ahora
              </button>
            </div>
            <div className="flex items-center gap-2 rounded-lg bg-surface-2 px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-fg-2" title={state.url}>
                {state.url}
              </span>
              <button
                className="btn btn-ghost size-7 shrink-0 p-0"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(state.url!);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  } catch {
                    /* sin portapapeles */
                  }
                }}
                aria-label="Copiar enlace del calendario"
                title="Copiar enlace"
              >
                {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
              </button>
            </div>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13px]">
              <dt className="text-muted">Publicado</dt>
              <dd>
                {state.publishedAt ? `${timeAgo(state.publishedAt)} · ${nf.format(state.events ?? 0)} ${state.events === 1 ? "evento" : "eventos"}` : "—"}
              </dd>
              <dt className="text-muted">Leído por tu calendario</dt>
              <dd>{state.lastFetchedAt ? timeAgo(state.lastFetchedAt) : "todavía no"}</dd>
            </dl>
            <p className="hint">
              Google vuelve a leerlo por su cuenta cada pocas horas (no se puede forzar), así que los cambios no aparecen al momento. Si el botón no
              funciona: en Google Calendar, <strong>Otros calendarios → + → Desde URL</strong> y pega el enlace. Es privado: quien lo tenga puede ver tus
              tareas.
            </p>
          </>
        )}
      </div>
    </Card>
  );
}
