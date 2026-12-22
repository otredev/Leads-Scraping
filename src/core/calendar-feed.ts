/**
 * Calendario suscrito: tus tareas con fecha y los hitos de tus proyectos, publicados
 * en el portal como un calendario .ics que puedes añadir a Google Calendar (u Outlook,
 * Apple Calendar…) con "Desde URL". La app lo envía al portal cuando algo cambia; el
 * calendario de Google lo vuelve a leer por su cuenta cada pocas horas.
 */

/** Un evento del calendario. */
export interface FeedEvent {
  /** Identificador estable (el mismo evento al actualizarse). */
  uid: string;
  title: string;
  /** Con hora: ISO completo. Todo el día: "YYYY-MM-DD". */
  start: string;
  allDay?: boolean;
  /** Duración de los eventos con hora. */
  minutes?: number;
  description?: string;
  location?: string;
  /** Enlace a la app (si APP_URL está configurada). */
  url?: string;
  /** Aviso antes del evento (lo respetan Apple Calendar y Outlook; Google usa los suyos). */
  alarmMinutes?: number;
}

/** Lo que la app publica en el portal. */
export interface CalendarFeedSnapshot {
  version: 1;
  /** Nombre del calendario en Google. */
  name: string;
  timeZone: string;
  publishedAt: string;
  events: FeedEvent[];
}

/** Estado para Ajustes. */
export interface CalendarFeedStatus {
  /** ¿Hay portal conectado? */
  portal: boolean;
  enabled: boolean;
  /** Dirección para "Desde URL" en Google Calendar. */
  url?: string;
  events?: number;
  publishedAt?: string;
  /** Última vez que tu calendario (Google…) lo leyó. */
  lastFetchedAt?: string;
  lastError?: string;
}

export const TASK_MINUTES = 30;
/** Tareas e hitos pendientes que se siguen mostrando aunque ya hayan pasado. */
export const PAST_DAYS = 60;
export const MAX_EVENTS = 1500;
