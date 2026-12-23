import type { Child } from "hono/jsx";
import { isSpain, type PortalSite } from "../../src/core/portal";
import { Brand, fmt, Layout, LegalLinks } from "./pages";

/**
 * Páginas legales del portal: aviso legal, privacidad y cookies. Se generan con los
 * datos que rellenas en Ajustes → Portal del cliente.
 *
 * - País España: cita la LSSI (art. 10), el RGPD (arts. 13 y 14) y la AEPD.
 * - Cualquier otro (o sin país): texto general, sin leyes concretas ni campos vacíos.
 *
 * Son plantillas orientativas pensadas para lo que hace este portal (sin cookies
 * propias, sin analítica, alojado en Cloudflare). No son asesoramiento legal.
 */

/** Súbelo cuando cambien los textos: los clientes tendrán que volver a aceptarlos. */
const TEXTS_VERSION = 2;
const spain = (site?: PortalSite) => isSpain(site?.legal.country);

export const LEGAL_PAGES = {
  "aviso-legal": "Aviso legal",
  privacidad: "Política de privacidad",
  cookies: "Política de cookies",
} as const;
export type LegalSlug = keyof typeof LEGAL_PAGES;

function Section({ title, children }: { title: string; children: Child }) {
  return (
    <>
      <h2>{title}</h2>
      {children}
    </>
  );
}

/** Datos del titular. En España los obligatorios salen como pendientes; en el resto, lo vacío se omite. */
function Identity({ site }: { site?: PortalSite }) {
  const l = site?.legal ?? {};
  const b = site?.brand;
  const es = spain(site);
  const brand = b && b.name !== "Portal de clientes" ? b.name : undefined;
  const holder = l.holder ?? (es ? undefined : brand);
  const rows: [string, Child, boolean?][] = [
    ["Titular", holder, es],
    ["Nombre comercial", brand !== holder ? brand : undefined],
    ["NIF / CIF", es ? l.taxId : undefined, es],
    ["Domicilio", l.address, es],
    ["País", es ? undefined : l.country],
    ["Email", b?.email && <a href={`mailto:${b.email}`}>{b.email}</a>, es],
    ["Teléfono", b?.phone],
    ["Datos registrales", l.registry],
    [
      "Web",
      b?.website && (
        <a href={b.website} rel="noopener">
          {b.website.replace(/^https?:\/\//, "").replace(/\/$/, "")}
        </a>
      ),
    ],
  ];
  const shown = rows.filter(([, value, required]) => value || required);
  if (!shown.length) return <p>Puedes pedirnos nuestros datos por el medio con el que trabajas con nosotros.</p>;
  return (
    <dl>
      {shown.map(([label, value]) => (
        <>
          <dt>{label}</dt>
          <dd>{value || <span class="pending">pendiente de completar</span>}</dd>
        </>
      ))}
    </dl>
  );
}

function contactLine(site?: PortalSite) {
  return site?.brand.email ? (
    <>
      escribiendo a <a href={`mailto:${site.brand.email}`}>{site.brand.email}</a>
    </>
  ) : (
    "por el medio con el que trabajas con nosotros"
  );
}

function AvisoLegal({ site }: { site?: PortalSite }) {
  const holder = site?.legal.holder ?? "el titular";
  const country = site?.legal.country;
  return (
    <>
      <Section title="Datos identificativos">
        {spain(site) && (
          <p>En cumplimiento del artículo 10 de la Ley 34/2002, de servicios de la sociedad de la información y de comercio electrónico (LSSI), se informa de:</p>
        )}
        <Identity site={site} />
      </Section>
      <Section title="Objeto">
        <p>
          Este portal permite a los clientes de {holder} consultar el avance de los proyectos contratados: estado, cronograma, tareas y, cuando se indica, presupuesto y
          pagos. Cada cliente accede con un enlace personal.
        </p>
      </Section>
      <Section title="Uso del portal">
        <p>
          El enlace de acceso es personal: no lo compartas con terceros. Si crees que alguien más lo tiene, pide uno nuevo; el anterior dejará de funcionar. Queda
          prohibido usar el portal con fines ilícitos o que puedan dañar su funcionamiento.
        </p>
      </Section>
      <Section title="Contenido y responsabilidad">
        <p>
          La información del portal es orientativa y refleja el estado del proyecto en el momento de su última actualización. Las fechas previstas pueden cambiar; lo
          acordado en el contrato o presupuesto prevalece sobre lo mostrado aquí. El titular no se hace responsable de interrupciones del servicio ajenas a su control.
        </p>
      </Section>
      <Section title="Propiedad intelectual">
        <p>
          Los contenidos, el diseño y los materiales de los proyectos mostrados pertenecen a su titular o se usan con autorización. Su uso fuera de este portal se rige
          por lo acordado entre las partes.
        </p>
      </Section>
      {country && (
        <Section title="Legislación aplicable">
          <p>
            {spain(site)
              ? "Este aviso legal se rige por la legislación española."
              : `Este aviso legal se rige por las leyes de ${country}, sin perjuicio de los derechos que te reconozca la ley de tu país.`}
          </p>
        </Section>
      )}
    </>
  );
}

function Privacidad({ site }: { site?: PortalSite }) {
  const es = spain(site);
  return (
    <>
      <Section title="Responsable de tus datos">
        <Identity site={site} />
      </Section>
      <Section title="Qué datos tratamos">
        <ul>
          <li>Tus datos de cliente: nombre o razón social y persona de contacto.</li>
          <li>La información de tus proyectos: estado, hitos, tareas y, si se muestran, presupuesto y pagos.</li>
          <li>Tus propuestas, contratos y facturas, con los datos fiscales y de contacto que figuran en ellos.</li>
          <li>Los mensajes que nos envías desde el portal y nuestras respuestas.</li>
          <li>
            El registro de tu aceptación de estas condiciones y de las propuestas o contratos que aceptes: el nombre, la fecha y hora, la dirección IP y el navegador.
          </li>
          <li>Del uso del portal: la fecha de tu última visita, el número de visitas y cuándo leíste los mensajes.</li>
          <li>Si activas las notificaciones: el identificador que tu navegador crea para recibirlas y el tipo de navegador.</li>
          <li>Si nos escribes desde nuestra web o pides ser referido: los datos que pongas en el formulario.</li>
          <li>Datos técnicos de la conexión (dirección IP, navegador), que trata el proveedor de alojamiento para servir la web y protegerla.</li>
        </ul>
        <p>Los datos los facilitas tú o se generan durante el proyecto.</p>
      </Section>
      {es ? (
        <Section title="Para qué y con qué base legal">
          <ul>
            <li>Informarte del avance del proyecto contratado: ejecución del contrato (art. 6.1.b del RGPD).</li>
            <li>Atender tus mensajes y consultas: ejecución del contrato o medidas previas a él (art. 6.1.b del RGPD).</li>
            <li>Enviarte notificaciones, si las activas: tu consentimiento (art. 6.1.a del RGPD), que puedes retirar desactivándolas.</li>
            <li>Poder demostrar que aceptaste estas condiciones o un documento: interés legítimo del responsable (art. 6.1.f del RGPD).</li>
            <li>Mantener el portal seguro y evitar abusos: interés legítimo del responsable (art. 6.1.f del RGPD).</li>
          </ul>
          <p>No se toman decisiones automatizadas ni se elaboran perfiles con estos datos.</p>
        </Section>
      ) : (
        <Section title="Para qué los usamos">
          <ul>
            <li>Informarte del avance de tu proyecto y gestionar tus documentos y pagos.</li>
            <li>Responder a tus mensajes y consultas.</li>
            <li>Enviarte notificaciones, solo si las activas.</li>
            <li>Conservar la prueba de que aceptaste estas condiciones o un documento.</li>
            <li>Mantener el portal seguro y evitar abusos.</li>
          </ul>
          <p>Los tratamos para prestarte el servicio y con la autorización que nos das al aceptar esta política. No se toman decisiones automatizadas ni se elaboran perfiles.</p>
        </Section>
      )}
      <Section title="Quién más accede a los datos">
        <p>
          El portal está alojado en Cloudflare, Inc., que trata los datos por cuenta nuestra.{" "}
          {es
            ? "Algunos datos pueden tratarse fuera del Espacio Económico Europeo; esas transferencias se amparan en el Marco de Privacidad de Datos UE-EE. UU. y en las cláusulas contractuales tipo de la Comisión Europea."
            : "Los datos pueden guardarse o tratarse en Estados Unidos y en otros países donde opera."}
        </p>
        <p>
          Si activas las notificaciones, se entregan cifradas a través del servicio de tu navegador (por ejemplo, Google, Apple o Mozilla). No vendemos tus datos ni los
          compartimos con fines publicitarios, y solo los comunicamos a otros si la ley nos obliga.
        </p>
      </Section>
      <Section title="Seguimiento">
        <p>
          El portal no te sigue por otras webs ni permite que terceros lo hagan con fines publicitarios. Por eso funciona igual tanto si tu navegador envía la señal
          «Do Not Track» como si no.
        </p>
      </Section>
      <Section title="Cuánto tiempo">
        <p>
          Mientras dure la relación con el cliente. Al desactivar tu portal se borra la información que contiene; los datos que debamos conservar por obligación legal
          (por ejemplo, fiscal) se guardan el tiempo exigido. Los avisos internos que nos llegan cuando escribes o aceptas un documento se borran a los 30 días.
        </p>
      </Section>
      <Section title="Tus derechos">
        {es ? (
          <p>
            Puedes pedir el acceso, la rectificación o la supresión de tus datos, la limitación u oposición a su tratamiento y su portabilidad {contactLine(site)}. Si
            consideras que no se han atendido correctamente, puedes reclamar ante la Agencia Española de Protección de Datos (
            <a href="https://www.aepd.es" rel="noopener">
              aepd.es
            </a>
            ).
          </p>
        ) : (
          <p>
            Puedes pedirnos ver tus datos, corregirlos, actualizarlos o eliminarlos, oponerte a su uso y retirar tu autorización {contactLine(site)}. Si no quedas
            conforme con la respuesta, puedes acudir a la autoridad de protección de datos o de consumo de tu país o estado.
          </p>
        )}
      </Section>
      <Section title="Cambios en esta política">
        <p>Si cambia de forma importante, te lo mostraremos al entrar en el portal y te pediremos que la aceptes de nuevo.</p>
      </Section>
    </>
  );
}

function Cookies({ site }: { site?: PortalSite }) {
  return (
    <>
      <Section title="Este portal no usa cookies propias">
        <p>El portal no te instala cookies propias ni de terceros con fines analíticos, publicitarios o de personalización.</p>
      </Section>
      <Section title="Qué se guarda en tu navegador">
        <p>
          Si en el aviso de las notificaciones pulsas «Ahora no», tu navegador lo recuerda para no volver a mostrártelo. Si las activas, guarda lo necesario para
          recibirlas. No se usa para nada más y puedes borrarlo desde la configuración del navegador.
        </p>
      </Section>
      <Section title="Cookies técnicas del alojamiento">
        <p>
          El proveedor de alojamiento, Cloudflare, puede instalar cookies técnicas estrictamente necesarias para la seguridad del servicio, como <code>__cf_bm</code>,
          que distingue el tráfico de personas del de bots y dura unos 30 minutos.{spain(site) && " Estas cookies están exentas de consentimiento (art. 22.2 de la LSSI)."}
        </p>
      </Section>
      <Section title="Cómo gestionarlas">
        <p>Puedes borrar o bloquear las cookies desde la configuración de tu navegador; si bloqueas las de seguridad, es posible que el portal no cargue bien.</p>
        <p>Si tienes dudas, puedes contactarnos {contactLine(site)}.</p>
      </Section>
    </>
  );
}

/**
 * Versión de los textos legales: cambia con TEXTS_VERSION o si cambian tus datos legales o los de contacto,
 * y entonces se vuelve a pedir la aceptación a los clientes.
 */
export async function policyVersion(site?: PortalSite) {
  const text = JSON.stringify({ texts: TEXTS_VERSION, legal: site?.legal ?? {}, name: site?.brand.name ?? "", email: site?.brand.email ?? "" });
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)]
    .slice(0, 6)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function LegalPage({ page, site, token }: { page: LegalSlug; site?: PortalSite; token?: string }) {
  const title = LEGAL_PAGES[page];
  const brand = site?.brand.name;
  const updated = site ? fmt(site.timeZone, { day: "numeric", month: "long", year: "numeric" }).format(new Date(site.updatedAt)) : undefined;
  // Solo en España, donde esos datos son obligatorios en el aviso legal.
  const incomplete = spain(site) && (!site?.legal.holder || !site.legal.taxId || !site.legal.address || !site.brand.email);
  return (
    <Layout title={title} brand={brand}>
      {(brand || token) && (
        <header class="top">
          {brand ? <Brand name={brand} token={token} /> : <span />}
          {token && (
            <a class="back" href={`/p/${token}`}>
              ← Volver al portal
            </a>
          )}
        </header>
      )}
      <main>
        <article class="card legal">
          <h1>{title}</h1>
          {updated && <p class="muted small">Última actualización: {updated}</p>}
          {incomplete && <p class="callout">El titular aún no ha completado todos sus datos legales. Si los necesitas, pídeselos directamente.</p>}
          {page === "aviso-legal" ? <AvisoLegal site={site} /> : page === "privacidad" ? <Privacidad site={site} /> : <Cookies site={site} />}
        </article>
      </main>
      <footer class="foot">
        <LegalLinks token={token} current={page} />
      </footer>
    </Layout>
  );
}
