/**
 * Calendario .ics (RFC 5545) a partir de lo que publica tu app: tareas con hora
 * (en UTC, sin zonas horarias que declarar) e hitos de todo el día.
 */
import type { CalendarFeedSnapshot, FeedEvent } from "../../src/core/calendar-feed";

const enc = new TextEncoder();

/** Texto de un campo: escapa \ ; , y saltos de línea. */
export const escapeText = (s: string) =>
  s
    .replace(/\\/g, "\\\\")
    .replace(/[;,]/g, (m) => `\\${m}`)
    .replace(/\r?\n/g, "\\n");

/** Líneas de máximo 75 bytes; las siguientes empiezan por un espacio (sin partir caracteres UTF-8). */
export function fold(line: string) {
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let current = "";
  let bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    const limit = out.length ? 74 : 75;
    if (bytes + n > limit) {
      out.push(current);
      current = "";
      bytes = 0;
    }
    current += ch;
    bytes += n;
  }
  out.push(current);
  return out.join("\r\n ");
}

/** 2026-12-21T09:30:00.000Z → 20261221T093000Z */
const utc = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
/** "2026-12-21" → "20261221" */
const date = (ymd: string) => ymd.replace(/-/g, "");
function nextDay(ymd: string) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function event(e: FeedEvent, stamp: string): string[] {
  const lines = ["BEGIN:VEVENT", `UID:${e.uid}`, `DTSTAMP:${stamp}`];
  if (e.allDay) {
    const day = e.start.slice(0, 10);
    lines.push(`DTSTART;VALUE=DATE:${date(day)}`, `DTEND;VALUE=DATE:${date(nextDay(day))}`, "TRANSP:TRANSPARENT");
  } else {
    const start = new Date(e.start);
    lines.push(`DTSTART:${utc(start)}`, `DTEND:${utc(new Date(start.getTime() + (e.minutes ?? 30) * 60_000))}`);
  }
  lines.push(`SUMMARY:${escapeText(e.title)}`);
  if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
  if (e.location) lines.push(`LOCATION:${escapeText(e.location)}`);
  if (e.url && /^https?:\/\//.test(e.url)) lines.push(`URL:${e.url}`);
  if (e.alarmMinutes && !e.allDay)
    lines.push("BEGIN:VALARM", `TRIGGER:-PT${Math.round(e.alarmMinutes)}M`, "ACTION:DISPLAY", `DESCRIPTION:${escapeText(e.title)}`, "END:VALARM");
  lines.push("END:VEVENT");
  return lines;
}

const validEvent = (e: FeedEvent) =>
  typeof e?.uid === "string" &&
  /^[\w.@-]{1,200}$/.test(e.uid) &&
  typeof e.title === "string" &&
  typeof e.start === "string" &&
  (e.allDay ? /^\d{4}-\d{2}-\d{2}/.test(e.start) : !Number.isNaN(Date.parse(e.start)));

export function buildIcs(snap: CalendarFeedSnapshot) {
  const stamp = utc(new Date(snap.publishedAt));
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Leads Scraping//Calendario//ES",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(snap.name)}`,
    `X-WR-TIMEZONE:${snap.timeZone}`,
    "X-WR-CALDESC:Tareas e hitos de tus proyectos",
    // Cada cuánto volver a leerlo (Outlook y Apple lo respetan; Google decide por su cuenta).
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
    ...snap.events.filter(validEvent).flatMap((e) => event(e, stamp)),
    "END:VCALENDAR",
  ];
  return `${lines.map(fold).join("\r\n")}\r\n`;
}

/** ¿Es un snapshot que se puede publicar? */
export function validSnapshot(raw: unknown): raw is CalendarFeedSnapshot {
  const s = raw as Partial<CalendarFeedSnapshot> | undefined;
  return (
    !!s &&
    s.version === 1 &&
    typeof s.name === "string" &&
    typeof s.timeZone === "string" &&
    /^[\w/+-]{1,64}$/.test(s.timeZone) &&
    typeof s.publishedAt === "string" &&
    !Number.isNaN(Date.parse(s.publishedAt)) &&
    Array.isArray(s.events) &&
    s.events.length <= 2000
  );
}
