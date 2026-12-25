import type { PortalProject, PortalSnapshot } from "../../src/core/portal";

/** Reseña de un proyecto desde el portal del cliente. Funciona sin JavaScript. */

export type ReviewState = "open" | "sent";

const ERRORS: Record<string, string> = {
  estrellas: "Elige de 1 a 5 estrellas.",
  texto: "Cuéntame un poco más (mínimo 10 caracteres).",
  permiso: "Marca la casilla para poder publicarla.",
};

const Star = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="m12 2.6 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9z" />
  </svg>
);

export function ReviewCard({ snap, project, token, state, error }: { snap: PortalSnapshot; project: PortalProject; token: string; state: ReviewState; error?: string }) {
  if (state === "sent")
    return (
      <section class="card" id="resena">
        <h2>Tu reseña</h2>
        <p class="callout ok" role="status">
          ¡Gracias! Ya recibí tu reseña de este proyecto.
        </p>
        <p class="muted small">Si quieres cambiarla o quitarla, escríbeme por Mensajes.</p>
      </section>
    );
  const who = [snap.client.contactName, snap.client.name].filter((v, i, a) => v && a.indexOf(v) === i).join(" · ");
  return (
    <section class="card" id="resena">
      <h2>¿Cómo fue trabajar en este proyecto?</h2>
      <p class="muted">Deja una reseña: me ayuda a mejorar y a que otros negocios me conozcan.</p>
      {error && ERRORS[error] && (
        <p class="callout err" role="alert">
          {ERRORS[error]}
        </p>
      )}
      <form method="post" action={`/p/${token}/${project.id}/resena`} class="accept">
        <fieldset class="stars">
          <legend>Tu valoración</legend>
          {/* De 5 a 1 (y en pantalla al revés): así el CSS puede iluminar las anteriores a la elegida. */}
          <div>
            {[5, 4, 3, 2, 1].map((n) => (
              <>
                <input type="radio" name="rating" id={`star-${n}`} value={String(n)} aria-label={`${n} de 5 estrellas`} required />
                <label for={`star-${n}`}>
                  <Star />
                </label>
              </>
            ))}
          </div>
        </fieldset>
        <label>
          <span>Tu reseña</span>
          <textarea name="text" minlength={10} maxlength={1500} required placeholder="Qué construimos, cómo fue el proceso, qué cambió en tu negocio…" />
        </label>
        <label class="check">
          <input type="checkbox" name="agree" value="1" required />
          <span>Acepto que {snap.brand.name} publique esta reseña en su web con mi nombre y mi negocio ({who}) y el proyecto.</span>
        </label>
        <button class="btn primary" type="submit">
          Enviar reseña
        </button>
      </form>
      <p class="muted small">La leeré antes de publicarla. Puedes pedirme que la quite cuando quieras.</p>
    </section>
  );
}
