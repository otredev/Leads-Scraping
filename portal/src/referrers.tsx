import type { Money, ReferrerSnapshot } from "../../src/core/referrals";
import { Brand, Layout, LegalLinks, day, fmt, money } from "./pages";

/** "120 €" o "120 € + 40 US$"; sin importes, "0" en la moneda indicada. */
function moneyList(list: Money[], fallback = "EUR") {
  const shown = list.filter((m) => m.amount > 0);
  if (!shown.length) return money(0, list[0]?.currency ?? fallback);
  return shown.map((m) => money(m.amount, m.currency)).join(" + ");
}

const nf = new Intl.NumberFormat("es");

/** Página privada del referido: su enlace, visitas, clientes, comisiones y pagos. */
export function ReferrerPage({ snap, visits }: { snap: ReferrerSnapshot; visits: number }) {
  const tz = snap.timeZone;
  const currency = snap.earned[0]?.currency ?? snap.payouts[0]?.currency ?? "EUR";
  const share = `${snap.link}`;
  const whatsappText = `Te recomiendo a ${snap.brand.name}: ${share}`;
  const updated = fmt(tz, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(snap.publishedAt));
  return (
    <Layout title="Tu panel de referido" brand={snap.brand.name}>
      <header class="top">
        <Brand name={snap.brand.name} />
      </header>
      <main>
        <section class="hero">
          <h1>Hola, {snap.name}</h1>
          <p class="muted">
            Ganas el {nf.format(snap.percent)}% del primer proyecto de cada cliente que llegue con tu enlace: el proyecto por el que nos contacta. Tu comisión se
            va generando a medida que el cliente lo paga.
          </p>
        </section>

        {snap.status === "paused" && <p class="callout">Tu enlace está en pausa: las visitas siguen contando, pero escríbenos antes de recomendar a alguien nuevo.</p>}

        <section class="card" aria-labelledby="enlace">
          <h2 id="enlace">Tu enlace</h2>
          <p class="muted">Compártelo con quien necesite una web, una app o un sistema a medida. Quien llegue por él quedará a tu nombre.</p>
          <input class="linkbox" type="text" value={snap.link} readonly aria-label="Tu enlace de referido" data-copy-src />
          <div class="actions">
            <a class="btn primary" href={`https://wa.me/?text=${encodeURIComponent(whatsappText)}`} rel="noopener">
              Compartir por WhatsApp
            </a>
            <button class="btn" type="button" data-copy={snap.link} hidden>
              Copiar enlace
            </button>
          </div>
          <p class="muted small">Código: {snap.code}</p>
        </section>

        <section class="card" aria-labelledby="resumen">
          <h2 id="resumen">Resumen</h2>
          <dl class="money">
            <div>
              <dt>Visitas</dt>
              <dd>{nf.format(visits)}</dd>
            </div>
            <div>
              <dt>Contactos</dt>
              <dd>{nf.format(snap.leads)}</dd>
            </div>
            <div>
              <dt>Clientes</dt>
              <dd>{nf.format(snap.clients.length)}</dd>
            </div>
          </dl>
          <dl class="money">
            <div>
              <dt>Generado</dt>
              <dd>{moneyList(snap.earned, currency)}</dd>
            </div>
            <div>
              <dt>Pagado</dt>
              <dd>{moneyList(snap.paidOut, currency)}</dd>
            </div>
            <div>
              <dt>Por cobrar</dt>
              <dd>{moneyList(snap.pending, currency)}</dd>
            </div>
          </dl>
        </section>

        <section class="card" aria-labelledby="clientes">
          <h2 id="clientes">Tus clientes</h2>
          {snap.clients.length === 0 ? (
            <p class="muted">Aún no hay clientes con tu enlace. Cuando alguien que recomendaste empiece un proyecto, aparecerá aquí con tu comisión.</p>
          ) : (
            <ul class="refs">
              {snap.clients.map((c) => (
                <li>
                  <span>
                    <span>{c.name}</span>
                    <span class="muted small">
                      Desde el {day(c.since, tz)} · {nf.format(c.percent)}%
                      {c.hasProject === false ? " · proyecto aún sin empezar" : c.expected?.length ? ` · de ${moneyList(c.expected, currency)} en total` : ""}
                    </span>
                  </span>
                  <strong>{moneyList(c.commission, currency)}</strong>
                </li>
              ))}
            </ul>
          )}
        </section>

        {snap.payouts.length > 0 && (
          <section class="card" aria-labelledby="pagos">
            <h2 id="pagos">Pagos recibidos</h2>
            <ul class="payments">
              {snap.payouts.map((p) => (
                <li>
                  <span class="muted">{day(p.date, tz)}</span>
                  <span>{p.note ?? "Comisión"}</span>
                  <strong>{money(p.amount, p.currency)}</strong>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section class="card" aria-labelledby="como">
          <h2 id="como">Cómo se calcula</h2>
          <ul class="refs">
            <li>
              <span>Cuenta el primer proyecto de cada cliente que traigas (el que nos contrata al llegar con tu enlace), hasta su precio acordado.</span>
            </li>
            <li>
              <span>No cuentan proyectos posteriores, mantenimientos, suscripciones, hosting ni impuestos.</span>
            </li>
            <li>
              <span>El cliente debe contactarnos dentro de los 30 días siguientes a hacer clic en tu enlace; si no, la recompensa se anula.</span>
            </li>
            <li>
              <span>La comisión se genera a medida que el cliente paga ese proyecto y se te paga solo después de que el cliente pague. Si no lo paga o se devuelve, no se genera.</span>
            </li>
            <li>
              <span>Todo el proceso se ve aquí: visitas, contactos, clientes, comisión generada, lo pendiente y cada pago que recibes.</span>
            </li>
          </ul>
        </section>

        {snap.terms && (
          <section class="card" aria-labelledby="condiciones">
            <h2 id="condiciones">Condiciones</h2>
            <p class="desc">{snap.terms}</p>
          </section>
        )}

        {(snap.brand.whatsapp || snap.brand.email) && (
          <section class="card">
            <h2>¿Dudas?</h2>
            <div class="actions">
              {snap.brand.whatsapp && (
                <a class="btn" href={`https://wa.me/${snap.brand.whatsapp}?text=${encodeURIComponent(`Hola, soy ${snap.name} (referido ${snap.code}). `)}`} rel="noopener">
                  WhatsApp
                </a>
              )}
              {snap.brand.email && (
                <a class="btn" href={`mailto:${snap.brand.email}`}>
                  {snap.brand.email}
                </a>
              )}
            </div>
          </section>
        )}
      </main>
      <footer class="foot">
        <p>Actualizado el {updated}. Las visitas se cuentan al momento; las comisiones, cuando se registra cada pago del cliente.</p>
        <LegalLinks />
      </footer>
    </Layout>
  );
}
