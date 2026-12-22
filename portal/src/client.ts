/**
 * JavaScript del portal (opcional: sin él todo funciona con formularios normales).
 * - Mensajes en vivo: comprueba si hay mensajes nuevos cada pocos segundos mientras
 *   la página está visible, y al instante cuando llega un aviso push.
 * - Notificaciones push: invitación en el inicio y botón para activarlas o desactivarlas en Mensajes.
 * - Panel de avisos (/admin): activar los push del panel y recargar la lista al llegar uno nuevo.
 * Se sirve en /portal.js; el service worker, en /sw.js.
 */
export const CLIENT_JS = `"use strict";
(() => {
  const match = location.pathname.match(/^\\/p\\/([A-Za-z0-9_-]{20,100})(?:\\/|$)/);
  if (!match) return;
  const base = "/p/" + match[1];

  // Cabecera fija: más compacta y con sombra en cuanto se baja.
  const top = document.querySelector(".top");
  if (top) {
    const mark = () => top.classList.toggle("scrolled", scrollY > 8);
    addEventListener("scroll", mark, { passive: true });
    mark();
  }
  const sameOrigin = { credentials: "same-origin", headers: { "content-type": "application/json" } };

  // ── Mensajes en vivo ──
  const thread = document.querySelector("[data-live-thread]");
  const scroller = document.querySelector("[data-chat-scroll]");
  let after = thread ? Number(thread.getAttribute("data-after") || 0) : 0;

  function bubble(m) {
    const li = document.createElement("li");
    li.className = "msg " + (m.author === "client" ? "mine" : "theirs") + " msg-new";
    const meta = document.createElement("p");
    meta.className = "msg-meta";
    meta.textContent = m.meta;
    const body = document.createElement("p");
    body.className = "msg-body";
    body.textContent = m.body;
    li.append(meta, body);
    return li;
  }

  let current = null;
  // Si ya hay una consulta en marcha, se espera a que acabe y se hace otra.
  async function poll() {
    if (!thread) return;
    while (current) await current;
    current = fetchNew();
    try { await current; } finally { current = null; }
  }
  async function fetchNew() {
    try {
      const res = await fetch(base + "/mensajes.json?after=" + after, { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (!data.messages || !data.messages.length) return;
      for (const m of data.messages) {
        thread.append(bubble(m));
        after = Math.max(after, m.seq);
      }
      thread.hidden = false;
      document.querySelectorAll("[data-thread-empty]").forEach((el) => el.remove());
      const limit = Number(thread.getAttribute("data-limit") || 0);
      while (limit && thread.children.length > limit) thread.firstElementChild.remove();
      const last = data.messages[data.messages.length - 1];
      const badge = document.querySelector("[data-new-reply]");
      if (badge) badge.hidden = last.author !== "admin";
      const dot = document.querySelector("[data-fab-dot]");
      if (dot) dot.hidden = last.author !== "admin";
      // Lo que escribe el propio cliente: bajar hasta el final de la conversación.
      if (scroller && last.author === "client") scroller.scrollTop = 0;
    } catch (e) {
      /* sin conexión: se reintenta en la próxima vuelta */
    }
  }

  if (thread) {
    setInterval(() => {
      if (document.visibilityState === "visible") poll();
    }, 8000);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") poll();
    });
    addEventListener("focus", poll);
  }

  // ── Mensajes anteriores: se cargan de 50 en 50 al llegar arriba ──
  // El historial usa column-reverse: scrollTop es 0 abajo y negativo al subir,
  // así que añadir mensajes arriba no mueve lo que se está leyendo.
  const more = document.querySelector("[data-load-older]");
  let loadingOlder = false;
  async function loadOlder() {
    if (!more || !more.isConnected || loadingOlder || !thread) return;
    loadingOlder = true;
    more.classList.add("loading");
    try {
      const res = await fetch(base + "/mensajes.json?before=" + more.getAttribute("data-before"), { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const items = data.messages || [];
      const frag = document.createDocumentFragment();
      for (const m of items) {
        const b = bubble(m);
        b.classList.remove("msg-new");
        frag.append(b);
      }
      thread.prepend(frag);
      if (items.length) more.setAttribute("data-before", String(items[0].seq));
      if (!data.hasMore) more.remove();
    } catch (e) {
      /* se reintenta al volver a subir */
    } finally {
      more.classList.remove("loading");
      loadingOlder = false;
    }
  }
  if (more && scroller) {
    const link = more.querySelector("a");
    if (link) link.addEventListener("click", (e) => { e.preventDefault(); loadOlder(); });
    scroller.addEventListener("scroll", () => {
      if (scroller.scrollHeight - scroller.clientHeight - Math.abs(scroller.scrollTop) < 150) loadOlder();
    }, { passive: true });
  }

  // ── Escribir: el cuadro crece con el texto; se envía sin recargar la página ──
  const composer = document.querySelector("[data-composer]");
  if (composer && thread) {
    const area = composer.querySelector("textarea");
    const send = composer.querySelector("button[type=submit]");
    const grow = () => {
      area.style.height = "auto";
      area.style.height = Math.min(area.scrollHeight + 2, 180) + "px";
    };
    area.addEventListener("input", grow);
    // Con teclado físico, Enter envía y Mayús + Enter hace un salto de línea.
    const desktop = matchMedia("(pointer: fine)").matches;
    if (desktop) area.setAttribute("title", "Enter para enviar · Mayús + Enter para otra línea");
    area.addEventListener("keydown", (e) => {
      if (desktop && e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        composer.requestSubmit();
      }
    });
    const note = (text, tone) => {
      composer.querySelectorAll("[data-composer-note]").forEach((el) => el.remove());
      if (!text) return;
      const p = document.createElement("p");
      p.className = "callout composer-note " + tone;
      p.setAttribute("data-composer-note", "");
      p.setAttribute("role", tone === "err" ? "alert" : "status");
      p.textContent = text;
      composer.prepend(p);
    };
    const ERRORS = {
      vacio: "Escribe el mensaje.",
      largo: "El mensaje es demasiado largo.",
      limite: "Has enviado muchos mensajes seguidos. Espera un poco y vuelve a intentarlo.",
    };
    composer.addEventListener("submit", async (e) => {
      if (!area.value.trim()) { e.preventDefault(); return; }
      e.preventDefault();
      send.disabled = true;
      try {
        const res = await fetch(composer.action, { method: "POST", body: new FormData(composer), credentials: "same-origin" });
        const err = new URL(res.url).searchParams.get("error");
        if (!res.ok || err) throw new Error(err || "red");
        area.value = "";
        grow();
        note();
        await poll();
      } catch (x) {
        note(ERRORS[x.message] || "No se ha podido enviar. Revisa tu conexión e inténtalo de nuevo.", "err");
      } finally {
        send.disabled = false;
        area.focus();
      }
    });
    // Tras enviar sin JavaScript (?ok=1), dejar la dirección limpia.
    if (/[?&](ok|error)=/.test(location.search)) history.replaceState(null, "", location.pathname);
  }

  // ── Notificaciones push ──
  // "prompt" (inicio): se ofrece hasta que el cliente las activa, las rechaza o pulsa "Ahora no".
  // "manage" (Mensajes): siempre visible para activarlas o desactivarlas.
  const card = document.querySelector("[data-push]");
  const key = card && card.getAttribute("data-key");
  if (!card || !key) return;
  const prompt = card.getAttribute("data-mode") === "prompt";
  const status = card.querySelector("[data-push-status]");
  const button = card.querySelector("[data-push-toggle]");
  const dismiss = card.querySelector("[data-push-dismiss]");
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const DISMISSED = "portal-push-dismissed:" + match[1];
  const dismissed = () => { try { return localStorage.getItem(DISMISSED) === "1"; } catch (e) { return false; } };

  function show(text, label, offerDismiss) {
    card.hidden = false;
    status.textContent = text;
    button.hidden = !label;
    if (label) button.textContent = label;
    if (dismiss) dismiss.hidden = !offerDismiss;
  }
  const hide = () => { card.hidden = true; };

  if (dismiss)
    dismiss.addEventListener("click", () => {
      try { localStorage.setItem(DISMISSED, "1"); } catch (e) { /* sin almacenamiento: solo se oculta ahora */ }
      hide();
    });

  if (prompt && dismissed()) return;
  if (!supported) {
    if (ios && !standalone)
      show("Para recibirlas en iPhone o iPad, añade este portal a tu pantalla de inicio (Compartir → «Añadir a pantalla de inicio») y ábrelo desde allí.", "", prompt);
    return;
  }

  const keyBytes = (() => {
    const b64 = (key + "===".slice((key.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/");
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  })();
  const sameKey = (sub) => {
    const k = sub.options && sub.options.applicationServerKey;
    if (!k) return true;
    const a = new Uint8Array(k);
    return a.length === keyBytes.length && a.every((v, i) => v === keyBytes[i]);
  };
  const save = (sub) => fetch(base + "/push", { ...sameOrigin, method: "POST", body: JSON.stringify(sub.toJSON()) });
  const forget = (endpoint) => fetch(base + "/push", { ...sameOrigin, method: "POST", body: JSON.stringify({ endpoint, remove: true }) });

  let reg;
  async function refresh() {
    let sub = await reg.pushManager.getSubscription();
    // Si cambió tu clave, se renueva la suscripción sin preguntar otra vez.
    if (sub && !sameKey(sub)) {
      await sub.unsubscribe();
      sub = Notification.permission === "granted" ? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes }) : null;
    }
    if (sub) save(sub).catch(() => {});
    if (prompt) {
      // Ya decidió (activadas o bloqueadas): no se vuelve a ofrecer.
      if (sub || Notification.permission === "denied") hide();
      else show("Actívalas y te avisaremos en este dispositivo cuando te respondamos o te enviemos un documento.", "Activar", true);
    } else if (sub) {
      show("Activadas en este dispositivo: te avisaremos cuando te respondamos o te enviemos un documento.", "Desactivar");
    } else if (Notification.permission === "denied") {
      show("Las has bloqueado en este navegador. Para recibirlas, permítelas en los ajustes del sitio.");
    } else {
      show("Actívalas y te avisaremos en este dispositivo cuando te respondamos o te enviemos un documento.", "Activar notificaciones");
    }
    return sub;
  }

  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await forget(sub.endpoint).catch(() => {});
        await sub.unsubscribe();
        await refresh();
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission === "granted") {
        const fresh = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes });
        const res = await save(fresh);
        if (!res.ok) throw new Error("save");
        if (prompt) {
          show("¡Listo! Te avisaremos aquí cuando te respondamos o te enviemos un documento.", "", false);
          setTimeout(hide, 4000);
          return;
        }
      }
      await refresh();
    } catch (e) {
      show("No se han podido activar en este navegador. Inténtalo de nuevo más tarde.", "Reintentar", prompt);
    } finally {
      button.disabled = false;
    }
  });

  // Ámbito "/p/<token>" (sin barra final) para que cubra también la página principal.
  const active = (r) =>
    r.active
      ? Promise.resolve()
      : new Promise((resolve) => {
          const w = r.installing || r.waiting;
          if (!w) return resolve();
          w.addEventListener("statechange", () => w.state === "activated" && resolve());
        });
  navigator.serviceWorker
    .register("/sw.js", { scope: base })
    .then(async (r) => {
      reg = r;
      await active(r);
      await refresh();
    })
    .catch(() => {});
  // Un aviso recibido con la página abierta: traer los mensajes nuevos ya.
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data && e.data.type === "portal:refresh") poll();
  });
})();
(() => {
  // ── Panel de avisos (/admin): notificaciones push y lista que se actualiza sola ──
  if (!/^\\/admin(\\/|$)/.test(location.pathname)) return;
  const top = document.querySelector(".top");
  if (top) {
    const mark = () => top.classList.toggle("scrolled", scrollY > 8);
    addEventListener("scroll", mark, { passive: true });
    mark();
  }
  if ("clearAppBadge" in navigator) navigator.clearAppBadge().catch(() => {});

  // Si llega un aviso nuevo con la lista abierta, se recarga.
  const list = document.querySelector("[data-admin-list]");
  const latest = list ? Number(list.getAttribute("data-latest") || 0) : -1;
  let checking = false;
  async function check() {
    if (!list || checking || document.visibilityState !== "visible") return;
    checking = true;
    try {
      const res = await fetch("/admin/estado.json", { credentials: "same-origin", cache: "no-store" });
      if (res.status === 401) return location.assign("/admin/entrar");
      const data = res.ok ? await res.json() : null;
      if (data && data.latest > latest && scrollY < 200) location.reload();
    } catch (e) {
      /* sin conexión: se reintenta */
    } finally {
      checking = false;
    }
  }
  if (list) {
    setInterval(check, 30000);
    document.addEventListener("visibilitychange", check);
  }

  const card = document.querySelector("[data-admin-push]");
  const key = card && card.getAttribute("data-key");
  if (!card || !key) return;
  const status = card.querySelector("[data-push-status]");
  const button = card.querySelector("[data-push-toggle]");
  const test = card.querySelector("[data-push-test]");
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const show = (text, label, testable) => {
    card.hidden = false;
    status.textContent = text;
    button.hidden = !label;
    if (label) button.textContent = label;
    if (test) test.hidden = !testable;
  };
  if (!supported) {
    show(ios && !standalone
      ? "En iPhone o iPad, añade esta página a tu pantalla de inicio (Compartir → «Añadir a pantalla de inicio») y ábrela desde allí para activarlas."
      : "Este navegador no admite notificaciones push.");
    return;
  }
  const keyBytes = (() => {
    const b64 = (key + "===".slice((key.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/");
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  })();
  const sameKey = (sub) => {
    const k = sub.options && sub.options.applicationServerKey;
    if (!k) return true;
    const a = new Uint8Array(k);
    return a.length === keyBytes.length && a.every((v, i) => v === keyBytes[i]);
  };
  const post = (body) => fetch("/admin/push", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  let reg;
  async function refresh() {
    let sub = await reg.pushManager.getSubscription();
    if (sub && !sameKey(sub)) {
      await sub.unsubscribe();
      sub = Notification.permission === "granted" ? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes }) : null;
    }
    if (sub) post(sub.toJSON()).catch(() => {});
    if (sub) show("Activadas en este dispositivo: te avisaremos de cada novedad aunque tu app esté apagada.", "Desactivar", true);
    else if (Notification.permission === "denied") show("Las has bloqueado en este navegador. Para recibirlas, permítelas en los ajustes del sitio.");
    else show("Actívalas para recibir aquí los mensajes, formularios y demás avisos al momento.", "Activar notificaciones");
  }
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await post({ endpoint: sub.endpoint, remove: true }).catch(() => {});
        await sub.unsubscribe();
      } else if ((await Notification.requestPermission()) === "granted") {
        const fresh = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes });
        const res = await post(fresh.toJSON());
        if (!res.ok) throw new Error("save");
      }
      await refresh();
    } catch (e) {
      show("No se han podido activar en este navegador. Inténtalo de nuevo más tarde.", "Reintentar");
    } finally {
      button.disabled = false;
    }
  });
  const active = (r) =>
    r.active
      ? Promise.resolve()
      : new Promise((resolve) => {
          const w = r.installing || r.waiting;
          if (!w) return resolve();
          w.addEventListener("statechange", () => w.state === "activated" && resolve());
        });
  navigator.serviceWorker
    .register("/sw.js", { scope: "/admin" })
    .then(async (r) => {
      reg = r;
      await active(r);
      await refresh();
    })
    .catch(() => show("No se han podido preparar las notificaciones en este navegador."));
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data && e.data.type === "portal:refresh") check();
  });
})();
(() => {
  // Página del referido: botón "Copiar enlace" (sin JavaScript, el enlace se puede seleccionar a mano).
  document.querySelectorAll("[data-copy]").forEach((btn) => {
    btn.hidden = false;
    btn.addEventListener("click", async () => {
      const value = btn.getAttribute("data-copy") || "";
      try {
        await navigator.clipboard.writeText(value);
      } catch {
        const input = document.querySelector("[data-copy-src]");
        if (input) { input.select(); document.execCommand("copy"); }
      }
      const label = btn.textContent;
      btn.textContent = "¡Copiado!";
      setTimeout(() => { btn.textContent = label; }, 1600);
    });
  });
  document.querySelectorAll("[data-copy-src]").forEach((input) => input.addEventListener("focus", () => input.select()));
})();
`;

/** Service worker: muestra los avisos push y abre el portal al pulsarlos. No guarda nada en caché. */
export const SERVICE_WORKER_JS = `"use strict";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { body: event.data ? event.data.text() : "" };
  }
  const path = typeof data.path === "string" && !/^[a-z]+:|^\\/\\//i.test(data.path) ? data.path.replace(/^\\/+/, "") : "";
  const scope = self.registration.scope.endsWith("/") ? self.registration.scope : self.registration.scope + "/";
  const url = new URL(path, scope).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of windows) w.postMessage({ type: "portal:refresh" });
      await self.registration.showNotification(data.title || "Portal de clientes", {
        body: data.body || "",
        tag: data.tag,
        renotify: Boolean(data.tag),
        data: { url },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || self.registration.scope;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((w) => w.url.startsWith(self.registration.scope));
      if (open) {
        await open.focus();
        if ("navigate" in open) await open.navigate(url);
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
`;

const fnv = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
};
export const CLIENT_JS_VERSION = fnv(CLIENT_JS);
