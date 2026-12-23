import "server-only";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Backup, LeadStore } from "@/core/storage";
import { mergeNumbering } from "./documents";
import { getStore } from "./registry";
import { currentTenant, tenantKey } from "./tenant";

/**
 * Copia de seguridad: descarga manual, restauración y copia diaria automática en una
 * carpeta de este equipo (BACKUP_DIR, por defecto ./backups). Se guardan las últimas
 * BACKUP_KEEP (30). La hace el proceso de segundo plano mientras la app está encendida.
 */

/** Datos internos que hacen falta para seguir trabajando tras restaurar (numeración e historial de documentos). */
const META_KEYS = ["documents:counters", "documents:chain", "documents:events"];
const STATUS = "backup:auto";

export async function exportBackup(store: LeadStore = getStore()): Promise<Backup> {
  const backup = await store.exportAll();
  const meta: Record<string, unknown> = {};
  for (const key of META_KEYS) {
    const value = await store.getMeta(key);
    if (value !== undefined) meta[key] = value;
  }
  return { ...backup, meta };
}

/** Añade lo que falte y ajusta la numeración para que ningún documento nuevo repita número. */
export async function importBackup(backup: Backup) {
  const summary = await getStore().importAll(backup);
  await mergeNumbering(backup.meta);
  return summary;
}

// ── Copia diaria ──

export interface AutoBackupStatus {
  enabled: boolean;
  dir: string;
  keep: number;
  last?: { at: string; file: string; bytes: number };
  error?: string;
  count: number;
}

const FILE = /^leads-scraping-copia-\d{4}-\d{2}-\d{2}\.json$/;
const enabled = () => process.env.BACKUP_DIR?.trim().toLowerCase() !== "off";
const keep = () => Math.max(1, Math.floor(Number(process.env.BACKUP_KEEP)) || 30);

/** Carpeta de esta cuenta: la primera, en la raíz; las demás, en su subcarpeta. */
function backupDir() {
  const base = process.env.BACKUP_DIR?.trim();
  const root = base ? path.resolve(/*turbopackIgnore: true*/ base) : path.join(/*turbopackIgnore: true*/ process.cwd(), "backups");
  const { dataKey } = currentTenant();
  return dataKey ? path.join(/*turbopackIgnore: true*/ root, dataKey) : root;
}

const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const files = async (dir: string) => (await readdir(dir).catch(() => [] as string[])).filter((f) => FILE.test(f)).sort();

const running = new Map<string, Promise<unknown>>();

/** Guarda la copia de hoy (si ya existe, solo con force) y borra las que sobran. */
export async function autoBackup({ force = false, now = new Date() } = {}) {
  if (!enabled()) return;
  const key = tenantKey();
  if (running.has(key)) return running.get(key);
  const run = (async () => {
    const dir = backupDir();
    const name = `leads-scraping-copia-${dayOf(now)}.json`;
    const file = path.join(/*turbopackIgnore: true*/ dir, name);
    if (!force && (await stat(file).catch(() => undefined))) return;
    try {
      const json = JSON.stringify(await exportBackup());
      await mkdir(dir, { recursive: true });
      // Primero a un fichero temporal: si se corta a medias, no queda una copia rota con el nombre bueno.
      const tmp = `${file}.tmp`;
      await writeFile(tmp, json, "utf8");
      await rename(tmp, file);
      const all = await files(dir);
      for (const old of all.slice(0, Math.max(0, all.length - keep()))) await rm(path.join(/*turbopackIgnore: true*/ dir, old), { force: true });
      await getStore().setMeta(STATUS, {});
    } catch (err) {
      await getStore()
        .setMeta(STATUS, { error: (err as Error).message })
        .catch(() => undefined);
      throw err;
    }
  })().finally(() => running.delete(key));
  running.set(key, run);
  return run;
}

export async function autoBackupStatus(): Promise<AutoBackupStatus> {
  const dir = backupDir();
  const all = await files(dir);
  const newest = all.at(-1);
  const info = newest ? await stat(path.join(/*turbopackIgnore: true*/ dir, newest)).catch(() => undefined) : undefined;
  const saved = await getStore().getMeta<{ error?: string }>(STATUS);
  return {
    enabled: enabled(),
    dir,
    keep: keep(),
    count: all.length,
    ...(newest && info ? { last: { at: info.mtime.toISOString(), file: newest, bytes: info.size } } : {}),
    ...(saved?.error ? { error: saved.error } : {}),
  };
}
