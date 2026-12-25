import { promises as fs } from "node:fs";
import path from "node:path";
import { defineStorage, type LeadStore } from "@/core/storage";
import { randomUUID } from "node:crypto";
import { dedupeLeads, leadDedupeKey, normalizeSaved, pickLeadData, type Lead, type SavedLead } from "@/core/lead";
import { applyLeadUpdate, mergeSettings, withDefaults, type CrmSettings, type LeadUpdate, type Task } from "@/core/crm";
import { compareTasks } from "@/core/calendar";
import { normalizeProject, type Client, type Project } from "@/core/clients";
import type { Backup, ImportSummary, StoredFile } from "@/core/storage";
import type { Search } from "@/core/search";
import type { Expense } from "@/core/finance";
import type { Referrer } from "@/core/referrals";
import type { PortfolioProject } from "@/core/portfolio";
import type { Review } from "@/core/reviews";
import type { DocTemplate, Document } from "@/core/documents";
import type { Message } from "@/core/messages";

/**
 * Almacenamiento en ficheros JSON dentro de DATA_DIR (por defecto ./data).
 *   data/searches.json
 *   data/leads/<searchId>.json   (resultados de cada búsqueda)
 *   data/saved-leads.json        (leads guardados, incluida la papelera)
 *   data/settings.json           (etapas, etiquetas, plantillas y preferencias)
 *   data/tasks.json              (tareas de seguimiento)
 * Sin dependencias ni servicios: ideal para uso local y pruebas.
 */

class JsonFileStore implements LeadStore {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private dir: string) {}

  private get searchesFile() {
    return path.join(this.dir, "searches.json");
  }

  private get tasksFile() {
    return path.join(this.dir, "tasks.json");
  }

  private get settingsFile() {
    return path.join(this.dir, "settings.json");
  }

  private get clientsFile() {
    return path.join(this.dir, "clients.json");
  }

  private get projectsFile() {
    return path.join(this.dir, "projects.json");
  }

  private get messagesFile() {
    return path.join(this.dir, "messages.json");
  }

  private get documentsFile() {
    return path.join(this.dir, "documents.json");
  }

  private get docTemplatesFile() {
    return path.join(this.dir, "doc-templates.json");
  }

  private get expensesFile() {
    return path.join(this.dir, "expenses.json");
  }

  private get referrersFile() {
    return path.join(this.dir, "referrers.json");
  }

  private get reviewsFile() {
    return path.join(this.dir, "reviews.json");
  }

  private get portfolioFile() {
    return path.join(this.dir, "portfolio.json");
  }

  /** Aparte del portafolio: pesan y casi nunca cambian. */
  private get filesFile() {
    return path.join(this.dir, "files.json");
  }

  private get metaFile() {
    return path.join(this.dir, "meta.json");
  }

  private get savedFile() {
    return path.join(this.dir, "saved-leads.json");
  }

  private leadsFile(searchId: string) {
    return path.join(this.dir, "leads", `${searchId.replace(/[^a-zA-Z0-9_-]/g, "")}.json`);
  }

  /** Serializa las escrituras para evitar condiciones de carrera. */
  private lock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async read<T>(file: string, fallback: T): Promise<T> {
    try {
      return JSON.parse(await fs.readFile(file, "utf8")) as T;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return fallback;
      throw err;
    }
  }

  private async write(file: string, data: unknown) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(data), "utf8");
    try {
      await fs.rename(tmp, file);
    } catch {
      // En Windows el rename puede fallar si otro proceso tiene el fichero abierto.
      await fs.writeFile(file, JSON.stringify(data), "utf8");
      await fs.rm(tmp, { force: true });
    }
  }

  async health() {
    try {
      await fs.mkdir(this.dir, { recursive: true });
      return { ok: true, message: `Ficheros en ${this.dir}` };
    } catch (err) {
      return { ok: false, message: `No se puede escribir en ${this.dir}: ${(err as Error).message}` };
    }
  }

  async listSearches() {
    const all = await this.read<Search[]>(this.searchesFile, []);
    return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getSearch(id: string) {
    return (await this.read<Search[]>(this.searchesFile, [])).find((s) => s.id === id);
  }

  createSearch(search: Search) {
    return this.lock(async () => {
      const all = await this.read<Search[]>(this.searchesFile, []);
      all.push(search);
      await this.write(this.searchesFile, all);
    });
  }

  updateSearch(id: string, patch: Partial<Search>) {
    return this.lock(async () => {
      const all = await this.read<Search[]>(this.searchesFile, []);
      const i = all.findIndex((s) => s.id === id);
      if (i === -1) return undefined;
      all[i] = { ...all[i], ...patch, id, updatedAt: new Date().toISOString() };
      await this.write(this.searchesFile, all);
      return all[i];
    });
  }

  deleteSearch(id: string) {
    return this.lock(async () => {
      const all = await this.read<Search[]>(this.searchesFile, []);
      await this.write(
        this.searchesFile,
        all.filter((s) => s.id !== id),
      );
      await fs.rm(this.leadsFile(id), { force: true });
    });
  }

  addLeads(searchId: string, leads: Lead[]) {
    return this.lock(async () => {
      const file = this.leadsFile(searchId);
      const existing = await this.read<Lead[]>(file, []);
      const seen = new Set(existing.map(leadDedupeKey));
      let added = 0;
      for (const lead of leads) {
        const key = leadDedupeKey(lead);
        if (seen.has(key)) continue;
        seen.add(key);
        existing.push(lead);
        added++;
      }
      if (added > 0) await this.write(file, existing);
      return added;
    });
  }

  async listLeads(searchId?: string) {
    if (searchId) return this.read<Lead[]>(this.leadsFile(searchId), []);
    const searches = await this.listSearches();
    const all = await Promise.all(searches.map((s) => this.read<Lead[]>(this.leadsFile(s.id), [])));
    return dedupeLeads(all.flat());
  }

  // ── Leads guardados ──

  private async readSaved() {
    return (await this.read<SavedLead[]>(this.savedFile, [])).map(normalizeSaved);
  }

  saveLeads(leads: SavedLead[]) {
    return this.lock(async () => {
      const all = await this.readSaved();
      const byKey = new Map(all.map((l, i) => [l.key, i]));
      let created = 0;
      let updated = 0;
      for (const lead of leads) {
        const i = byKey.get(lead.key);
        if (i === undefined) {
          byKey.set(lead.key, all.length);
          all.push(lead);
          created++;
        } else {
          const prev = all[i];
          all[i] = {
            ...prev,
            ...pickLeadData(lead),
            searchIds: [...new Set([...prev.searchIds, ...lead.searchIds])],
            updatedAt: lead.updatedAt,
            deletedAt: undefined,
            purgeAt: undefined,
          };
          updated++;
        }
      }
      await this.write(this.savedFile, all);
      return { created, updated };
    });
  }

  async listSavedLeads(opts: { trash?: boolean } = {}) {
    await this.purgeExpired();
    const all = await this.readSaved();
    return all
      .filter((l) => Boolean(l.deletedAt) === Boolean(opts.trash))
      .sort((a, b) => (opts.trash ? (b.deletedAt ?? "").localeCompare(a.deletedAt ?? "") : b.savedAt.localeCompare(a.savedAt)));
  }

  async savedKeys() {
    return (await this.readSaved()).filter((l) => !l.deletedAt).map((l) => l.key);
  }

  private mutateSaved(ids: string[], fn: (l: SavedLead) => SavedLead) {
    return this.lock(async () => {
      const set = new Set(ids);
      const all = await this.readSaved();
      let n = 0;
      const next = all.map((l) => {
        if (!set.has(l.id)) return l;
        n++;
        return fn(l);
      });
      if (n) await this.write(this.savedFile, next);
      return n;
    });
  }

  trashLeads(ids: string[], purgeAt: Date) {
    const now = new Date().toISOString();
    return this.mutateSaved(ids, (l) =>
      l.deletedAt ? l : { ...l, deletedAt: now, purgeAt: purgeAt.toISOString() },
    );
  }

  restoreLeads(ids: string[]) {
    return this.mutateSaved(ids, (l) => ({ ...l, deletedAt: undefined, purgeAt: undefined }));
  }

  private removeSaved(pred: (l: SavedLead) => boolean) {
    return this.lock(async () => {
      const all = await this.readSaved();
      const keep = all.filter((l) => !pred(l));
      if (keep.length !== all.length) await this.write(this.savedFile, keep);
      return all.length - keep.length;
    });
  }

  purgeLeads(ids?: string[]) {
    const set = ids && new Set(ids);
    return this.removeSaved((l) => Boolean(l.deletedAt) && (!set || set.has(l.id)));
  }

  purgeExpired(now = new Date()) {
    const iso = now.toISOString();
    return this.removeSaved((l) => Boolean(l.purgeAt) && (l.purgeAt as string) <= iso);
  }

  async getSavedLead(id: string) {
    return (await this.readSaved()).find((l) => l.id === id);
  }

  updateLeads(ids: string[], update: LeadUpdate) {
    const now = new Date().toISOString();
    return this.mutateSaved(ids, (l) => ({ ...applyLeadUpdate(l, update, now, randomUUID), updatedAt: now }));
  }

  reassignStage(from: string, to: string) {
    return this.lock(async () => {
      const all = await this.readSaved();
      let n = 0;
      const next = all.map((l) => (l.stage === from ? (n++, { ...l, stage: to }) : l));
      if (n) await this.write(this.savedFile, next);
      return n;
    });
  }

  removeTag(tagId: string) {
    return this.lock(async () => {
      const all = await this.readSaved();
      let n = 0;
      const next = all.map((l) => (l.tags.includes(tagId) ? (n++, { ...l, tags: l.tags.filter((t) => t !== tagId) }) : l));
      if (n) await this.write(this.savedFile, next);
      return n;
    });
  }

  // ── Tareas ──

  async listTasks(opts: { leadId?: string; clientId?: string; projectId?: string } = {}) {
    const all = await this.read<Task[]>(this.tasksFile, []);
    return all
      .filter(
        (t) =>
          (!opts.leadId || t.leadId === opts.leadId) &&
          (!opts.clientId || t.clientId === opts.clientId) &&
          (!opts.projectId || t.projectId === opts.projectId),
      )
      .sort(compareTasks);
  }

  createTask(task: Task) {
    return this.lock(async () => {
      const all = await this.read<Task[]>(this.tasksFile, []);
      all.push(task);
      await this.write(this.tasksFile, all);
    });
  }

  updateTask(id: string, patch: Partial<Task>) {
    return this.lock(async () => {
      const all = await this.read<Task[]>(this.tasksFile, []);
      const i = all.findIndex((t) => t.id === id);
      if (i === -1) return undefined;
      all[i] = { ...all[i], ...patch, id };
      await this.write(this.tasksFile, all);
      return all[i];
    });
  }

  deleteTask(id: string) {
    return this.lock(async () => {
      const all = await this.read<Task[]>(this.tasksFile, []);
      await this.write(this.tasksFile, all.filter((t) => t.id !== id));
    });
  }

  // ── Ajustes del CRM ──

  async getSettings() {
    return withDefaults(await this.read<Partial<CrmSettings> | undefined>(this.settingsFile, undefined));
  }

  saveSettings(settings: CrmSettings) {
    return this.lock(() => this.write(this.settingsFile, settings));
  }

  // ── Clientes y proyectos ──

  async listClients() {
    return (await this.read<Client[]>(this.clientsFile, [])).sort((a, b) => a.name.localeCompare(b.name, "es"));
  }

  async getClient(id: string) {
    return (await this.read<Client[]>(this.clientsFile, [])).find((c) => c.id === id);
  }

  putClient(client: Client) {
    return this.lock(async () => {
      const all = await this.read<Client[]>(this.clientsFile, []);
      const i = all.findIndex((c) => c.id === client.id);
      if (i === -1) all.push(client);
      else all[i] = client;
      await this.write(this.clientsFile, all);
    });
  }

  deleteClient(id: string) {
    return this.lock(async () => {
      const all = await this.read<Client[]>(this.clientsFile, []);
      await this.write(this.clientsFile, all.filter((c) => c.id !== id));
    });
  }

  async listProjects(opts: { clientId?: string } = {}) {
    const all = await this.read<Project[]>(this.projectsFile, []);
    return all
      .filter((p) => !opts.clientId || p.clientId === opts.clientId)
      .map(normalizeProject)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getProject(id: string) {
    const p = (await this.read<Project[]>(this.projectsFile, [])).find((x) => x.id === id);
    return p && normalizeProject(p);
  }

  putProject(project: Project) {
    return this.lock(async () => {
      const all = await this.read<Project[]>(this.projectsFile, []);
      const i = all.findIndex((p) => p.id === project.id);
      if (i === -1) all.push(project);
      else all[i] = project;
      await this.write(this.projectsFile, all);
    });
  }

  deleteProject(id: string) {
    return this.lock(async () => {
      const all = await this.read<Project[]>(this.projectsFile, []);
      await this.write(this.projectsFile, all.filter((p) => p.id !== id));
    });
  }

  // ── Referidos ──

  async listReferrers() {
    return (await this.read<Referrer[]>(this.referrersFile, [])).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getReferrer(id: string) {
    return (await this.read<Referrer[]>(this.referrersFile, [])).find((r) => r.id === id);
  }

  putReferrer(referrer: Referrer) {
    return this.lock(async () => {
      const all = await this.read<Referrer[]>(this.referrersFile, []);
      const i = all.findIndex((r) => r.id === referrer.id);
      if (i === -1) all.push(referrer);
      else all[i] = referrer;
      await this.write(this.referrersFile, all);
    });
  }

  deleteReferrer(id: string) {
    return this.lock(async () => {
      const all = await this.read<Referrer[]>(this.referrersFile, []);
      await this.write(this.referrersFile, all.filter((r) => r.id !== id));
    });
  }

  // ── Reseñas ──

  listReviews() {
    return this.read<Review[]>(this.reviewsFile, []);
  }

  async getReview(id: string) {
    return (await this.listReviews()).find((r) => r.id === id);
  }

  putReview(review: Review) {
    return this.lock(async () => {
      const all = await this.read<Review[]>(this.reviewsFile, []);
      const i = all.findIndex((r) => r.id === review.id);
      if (i === -1) all.push(review);
      else all[i] = review;
      await this.write(this.reviewsFile, all);
    });
  }

  deleteReview(id: string) {
    return this.lock(async () => {
      const all = await this.read<Review[]>(this.reviewsFile, []);
      await this.write(this.reviewsFile, all.filter((r) => r.id !== id));
    });
  }

  // ── Portafolio de tu web ──

  listPortfolio() {
    return this.read<PortfolioProject[]>(this.portfolioFile, []);
  }

  async getPortfolioItem(id: string) {
    return (await this.listPortfolio()).find((x) => x.id === id);
  }

  putPortfolioItem(item: PortfolioProject) {
    return this.lock(async () => {
      const all = await this.read<PortfolioProject[]>(this.portfolioFile, []);
      const i = all.findIndex((x) => x.id === item.id);
      if (i === -1) all.push(item);
      else all[i] = item;
      await this.write(this.portfolioFile, all);
    });
  }

  deletePortfolioItem(id: string) {
    return this.lock(async () => {
      const all = await this.read<PortfolioProject[]>(this.portfolioFile, []);
      await this.write(this.portfolioFile, all.filter((x) => x.id !== id));
    });
  }

  // ── Archivos ──

  listFiles() {
    return this.read<StoredFile[]>(this.filesFile, []);
  }

  async getFile(id: string) {
    return (await this.listFiles()).find((x) => x.id === id);
  }

  putFile(item: StoredFile) {
    return this.lock(async () => {
      const all = await this.read<StoredFile[]>(this.filesFile, []);
      const i = all.findIndex((x) => x.id === item.id);
      if (i === -1) all.push(item);
      else all[i] = item;
      await this.write(this.filesFile, all);
    });
  }

  deleteFile(id: string) {
    return this.lock(async () => {
      const all = await this.read<StoredFile[]>(this.filesFile, []);
      await this.write(this.filesFile, all.filter((x) => x.id !== id));
    });
  }

  // ── Gastos ──

  async listExpenses() {
    return (await this.read<Expense[]>(this.expensesFile, [])).sort((a, b) => b.date.localeCompare(a.date));
  }

  async getExpense(id: string) {
    return (await this.read<Expense[]>(this.expensesFile, [])).find((e) => e.id === id);
  }

  putExpense(expense: Expense) {
    return this.lock(async () => {
      const all = await this.read<Expense[]>(this.expensesFile, []);
      const i = all.findIndex((e) => e.id === expense.id);
      if (i === -1) all.push(expense);
      else all[i] = expense;
      await this.write(this.expensesFile, all);
    });
  }

  deleteExpense(id: string) {
    return this.lock(async () => {
      const all = await this.read<Expense[]>(this.expensesFile, []);
      await this.write(this.expensesFile, all.filter((e) => e.id !== id));
    });
  }

  // ── Documentos ──

  private upsert<T extends { id: string }>(file: string, item: T) {
    return this.lock(async () => {
      const all = await this.read<T[]>(file, []);
      const i = all.findIndex((x) => x.id === item.id);
      if (i === -1) all.push(item);
      else all[i] = item;
      await this.write(file, all);
    });
  }

  private remove<T extends { id: string }>(file: string, id: string) {
    return this.lock(async () => {
      const all = await this.read<T[]>(file, []);
      await this.write(file, all.filter((x) => x.id !== id));
    });
  }

  async listDocuments(opts: { clientId?: string } = {}) {
    return (await this.read<Document[]>(this.documentsFile, []))
      .filter((d) => !opts.clientId || d.clientId === opts.clientId)
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  }

  async getDocument(id: string) {
    return (await this.read<Document[]>(this.documentsFile, [])).find((d) => d.id === id);
  }

  putDocument(doc: Document) {
    return this.upsert(this.documentsFile, doc);
  }

  deleteDocument(id: string) {
    return this.remove<Document>(this.documentsFile, id);
  }

  async listDocTemplates() {
    return (await this.read<DocTemplate[]>(this.docTemplatesFile, [])).sort((a, b) => a.name.localeCompare(b.name, "es"));
  }

  putDocTemplate(t: DocTemplate) {
    return this.upsert(this.docTemplatesFile, t);
  }

  deleteDocTemplate(id: string) {
    return this.remove<DocTemplate>(this.docTemplatesFile, id);
  }

  // ── Mensajes ──

  async listMessages(opts: { clientId?: string } = {}) {
    return (await this.read<Message[]>(this.messagesFile, []))
      .filter((m) => !opts.clientId || m.clientId === opts.clientId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  putMessages(messages: Message[]) {
    if (!messages.length) return Promise.resolve();
    return this.lock(async () => {
      const all = await this.read<Message[]>(this.messagesFile, []);
      const index = new Map(all.map((m, i) => [m.id, i]));
      for (const m of messages) {
        const i = index.get(m.id);
        if (i === undefined) {
          index.set(m.id, all.length);
          all.push(m);
        } else all[i] = m;
      }
      await this.write(this.messagesFile, all);
    });
  }

  deleteMessages(opts: { clientId?: string; id?: string }) {
    return this.lock(async () => {
      const all = await this.read<Message[]>(this.messagesFile, []);
      await this.write(
        this.messagesFile,
        all.filter((m) => (opts.id ? m.id !== opts.id : m.clientId !== opts.clientId)),
      );
    });
  }


  // ── Datos internos de los módulos ──

  async getMeta<T>(key: string) {
    const all = await this.read<Record<string, unknown>>(this.metaFile, {});
    return all[key] as T | undefined;
  }

  async setMeta(key: string, value: unknown) {
    await this.updateMeta(key, () => value);
  }

  updateMeta<T>(key: string, fn: (current: T | undefined) => T) {
    return this.lock(async () => {
      const all = await this.read<Record<string, unknown>>(this.metaFile, {});
      const next = fn(all[key] as T | undefined);
      all[key] = next;
      await this.write(this.metaFile, all);
      return next;
    });
  }

  // ── Copia de seguridad ──

  async exportAll(): Promise<Backup> {
    const searches = await this.listSearches();
    const results = (await Promise.all(searches.map((s) => this.read<Lead[]>(this.leadsFile(s.id), [])))).flat();
    return {
      app: "leads-scraping",
      version: 1,
      exportedAt: new Date().toISOString(),
      searches,
      results,
      leads: await this.readSaved(),
      settings: await this.getSettings(),
      tasks: await this.listTasks(),
      clients: await this.listClients(),
      projects: await this.listProjects(),
      expenses: await this.listExpenses(),
      documents: await this.listDocuments(),
      docTemplates: await this.listDocTemplates(),
      messages: await this.listMessages(),
      referrers: await this.listReferrers(),
      reviews: await this.listReviews(),
      portfolio: await this.listPortfolio(),
      files: await this.listFiles(),
    };
  }

  async importAll(backup: Backup): Promise<ImportSummary> {
    const summary: ImportSummary = { searches: 0, results: 0, leads: 0 };
    const existing = new Set((await this.listSearches()).map((s) => s.id));
    for (const s of backup.searches) {
      if (existing.has(s.id)) continue;
      await this.createSearch(s);
      summary.searches++;
    }
    const bySearch = new Map<string, Lead[]>();
    for (const r of backup.results) bySearch.set(r.searchId, [...(bySearch.get(r.searchId) ?? []), r]);
    for (const [searchId, leads] of bySearch) summary.results += await this.addLeads(searchId, leads);
    summary.leads = await this.lock(async () => {
      const all = await this.readSaved();
      const keys = new Set(all.map((l) => l.key));
      const fresh = backup.leads.filter((l) => !keys.has(l.key));
      if (fresh.length) await this.write(this.savedFile, [...all, ...fresh]);
      return fresh.length;
    });
    if (backup.settings) await this.saveSettings(mergeSettings(await this.getSettings(), backup.settings));
    if (backup.tasks?.length) {
      await this.lock(async () => {
        const all = await this.read<Task[]>(this.tasksFile, []);
        const ids = new Set(all.map((t) => t.id));
        await this.write(this.tasksFile, [...all, ...backup.tasks!.filter((t) => !ids.has(t.id))]);
      });
    }
    // Clientes y proyectos: solo se añaden los que no existan (por id).
    for (const c of backup.clients ?? []) if (!(await this.getClient(c.id))) await this.putClient(c);
    for (const p of backup.projects ?? []) if (!(await this.getProject(p.id))) await this.putProject(p);
    for (const e of backup.expenses ?? []) if (!(await this.getExpense(e.id))) await this.putExpense(e);
    for (const r of backup.referrers ?? []) if (!(await this.getReferrer(r.id))) await this.putReferrer(r);
    for (const p of backup.portfolio ?? []) if (!(await this.getPortfolioItem(p.id))) await this.putPortfolioItem(p);
    for (const f of backup.files ?? []) if (!(await this.getFile(f.id))) await this.putFile(f);
    for (const r of backup.reviews ?? []) if (!(await this.getReview(r.id))) await this.putReview(r);
    for (const d of backup.documents ?? []) if (!(await this.getDocument(d.id))) await this.putDocument(d);
    const templates = new Set((await this.listDocTemplates()).map((t) => t.id));
    for (const t of backup.docTemplates ?? []) if (!templates.has(t.id)) await this.putDocTemplate(t);
    const messageIds = new Set((await this.listMessages()).map((m) => m.id));
    await this.putMessages((backup.messages ?? []).filter((m) => !messageIds.has(m.id)));
    return summary;
  }
}

export const dataRoot = () =>
  process.env.DATA_DIR ? path.resolve(/*turbopackIgnore: true*/ process.env.DATA_DIR) : path.join(/*turbopackIgnore: true*/ process.cwd(), "data");

/** Carpetas de la raíz que no son datos de la primera cuenta. */
export const RESERVED_DIRS = ["users", "_accounts"];

/** "" → DATA_DIR (la primera cuenta, con los datos de siempre); "u_…" → DATA_DIR/users/u_…. */
const dirFor = (tenant: string) => (tenant ? path.join(dataRoot(), "users", tenant) : dataRoot());

export default defineStorage({
  id: "json-file",
  label: "Ficheros JSON locales",
  create: (tenant = "") => new JsonFileStore(dirFor(tenant)),
  async destroy(tenant) {
    if (!/^(u_[a-z0-9]+)?$/.test(tenant)) throw new Error("Cuenta no válida");
    if (tenant) return fs.rm(dirFor(tenant), { recursive: true, force: true });
    // Primera cuenta: sus ficheros están en la raíz, junto a las demás cuentas.
    const entries = await fs.readdir(dataRoot()).catch(() => [] as string[]);
    await Promise.all(entries.filter((e) => !RESERVED_DIRS.includes(e)).map((e) => fs.rm(path.join(dataRoot(), e), { recursive: true, force: true })));
  },
});
