import "server-only";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";
import type { Answer, Kind, Lang } from "./questions";

/**
 * Visit debriefs: one row per finished visit, made when Frontier reports the visit (or as a demo), with the link token
 * the rep opens, the rep's answers (text only: no audio is ever stored), and whether it was submitted.
 *
 *   DATABASE_URL set   Postgres (the project's Supabase database): table territoryiq_debriefs, created on first use,
 *                      row-level security on so Supabase's public API cannot read it (same as the team versions).
 *   otherwise          a local file, data/local/debriefs.json (never uploaded: see .railwayignore).
 */

export type Source = "frontier" | "demo";
export type Status = "pending" | "submitted";

export interface Debrief {
  id: number;
  /** The rep's link key: 32 random bytes, base64url. Anyone holding it can answer this one debrief, nothing else. */
  token: string;
  source: Source;
  /** Frontier's visit id (or the visit-intel visit key a demo was made from). */
  visitId: string | null;
  repId: string | null;
  repName: string;
  customerName: string;
  location: string | null;
  contact: string | null;
  /** Frontier's visit type as sent (Dealer, New IHB, ...). */
  frontierType: string | null;
  kind: Kind | null;
  visitAt: string | null;
  status: Status;
  language: Lang | null;
  answers: Answer[];
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
  expiresAt: string;
}

export interface NewDebrief {
  source: Source;
  visitId: string | null;
  repId: string | null;
  repName: string;
  customerName: string;
  location: string | null;
  contact: string | null;
  frontierType: string | null;
  kind: Kind | null;
  visitAt: string | null;
}

/** A link works for 7 days; after that the debrief is shown as expired (still kept). */
export const LINK_DAYS = 7;

interface Store {
  /** Makes the debrief, or returns the one already made for this source and visit id (Frontier may send twice). */
  create(input: NewDebrief): Promise<{ debrief: Debrief; created: boolean }>;
  byToken(token: string): Promise<Debrief | null>;
  byId(id: number): Promise<Debrief | null>;
  byVisit(source: Source, visitId: string): Promise<Debrief | null>;
  list(limit: number): Promise<Debrief[]>;
  /** Earlier debriefs about the same customer, or by the same rep (names compared without case). */
  related(by: "customer" | "rep", name: string, exceptId: number, limit: number): Promise<Debrief[]>;
  save(id: number, patch: { language: Lang | null; kind: Kind | null; answers: Answer[]; submit: boolean }): Promise<Debrief | null>;
  removeDemos(): Promise<number>;
}

const newToken = () => randomBytes(32).toString("base64url");
const plusDays = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86_400_000).toISOString();

// ------------------------------------------------------------------ Postgres --
const TABLE = /^[a-z_]{3,60}$/.test(process.env.TERRITORYIQ_DEBRIEF_TABLE ?? "") ? process.env.TERRITORYIQ_DEBRIEF_TABLE! : "territoryiq_debriefs";

interface Row {
  id: string | number;
  token: string;
  source: Source;
  visit_id: string | null;
  rep_id: string | null;
  rep_name: string;
  customer_name: string;
  location: string | null;
  contact: string | null;
  frontier_type: string | null;
  kind: Kind | null;
  visit_at: Date | null;
  status: Status;
  language: Lang | null;
  answers: Answer[] | null;
  created_at: Date;
  updated_at: Date;
  submitted_at: Date | null;
  expires_at: Date;
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
const fromRow = (r: Row): Debrief => ({
  id: Number(r.id),
  token: r.token,
  source: r.source,
  visitId: r.visit_id,
  repId: r.rep_id,
  repName: r.rep_name,
  customerName: r.customer_name,
  location: r.location,
  contact: r.contact,
  frontierType: r.frontier_type,
  kind: r.kind,
  visitAt: iso(r.visit_at),
  status: r.status,
  language: r.language,
  answers: r.answers ?? [],
  createdAt: iso(r.created_at)!,
  updatedAt: iso(r.updated_at)!,
  submittedAt: iso(r.submitted_at),
  expiresAt: iso(r.expires_at)!,
});

function postgresStore(url: string): Store {
  const sql = postgres(url, { ssl: "require", max: 3, idle_timeout: 20, connect_timeout: 15, prepare: false });
  let ready: Promise<void> | null = null;
  const ensure = () =>
    (ready ??= (async () => {
      await sql.unsafe(`create table if not exists public.${TABLE} (
        id bigserial primary key,
        token text not null unique,
        source text not null,
        visit_id text,
        rep_id text,
        rep_name text not null,
        customer_name text not null,
        location text,
        contact text,
        frontier_type text,
        kind text,
        visit_at timestamptz,
        status text not null default 'pending',
        language text,
        answers jsonb not null default '[]'::jsonb,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        submitted_at timestamptz,
        expires_at timestamptz not null
      )`);
      await sql.unsafe(`alter table public.${TABLE} enable row level security`);
      await sql.unsafe(`create unique index if not exists ${TABLE}_visit on public.${TABLE} (source, visit_id) where visit_id is not null`);
      await sql.unsafe(`create index if not exists ${TABLE}_customer on public.${TABLE} (lower(customer_name))`);
      await sql.unsafe(`create index if not exists ${TABLE}_rep on public.${TABLE} (lower(rep_name))`);
    })().catch((error) => {
      ready = null;
      throw error;
    }));
  const one = async (rows: Promise<Row[]>) => {
    const r = await rows;
    return r[0] ? fromRow(r[0]) : null;
  };
  return {
    async create(input) {
      await ensure();
      if (input.visitId) {
        const existing = await one(sql<Row[]>`select * from ${sql(TABLE)} where source = ${input.source} and visit_id = ${input.visitId}`);
        if (existing) return { debrief: existing, created: false };
      }
      const now = new Date().toISOString();
      const rows = await sql<Row[]>`insert into ${sql(TABLE)}
        (token, source, visit_id, rep_id, rep_name, customer_name, location, contact, frontier_type, kind, visit_at, expires_at)
        values (${newToken()}, ${input.source}, ${input.visitId}, ${input.repId}, ${input.repName}, ${input.customerName}, ${input.location},
                ${input.contact}, ${input.frontierType}, ${input.kind}, ${input.visitAt}, ${plusDays(now, LINK_DAYS)})
        on conflict do nothing
        returning *`;
      if (rows[0]) return { debrief: fromRow(rows[0]), created: true };
      // Lost a race with the same visit sent twice at once: return the winner.
      const winner = input.visitId ? await one(sql<Row[]>`select * from ${sql(TABLE)} where source = ${input.source} and visit_id = ${input.visitId}`) : null;
      if (!winner) throw new Error("The debrief could not be saved.");
      return { debrief: winner, created: false };
    },
    async byToken(token) {
      await ensure();
      return one(sql<Row[]>`select * from ${sql(TABLE)} where token = ${token}`);
    },
    async byId(id) {
      await ensure();
      return one(sql<Row[]>`select * from ${sql(TABLE)} where id = ${id}`);
    },
    async byVisit(source, visitId) {
      await ensure();
      return one(sql<Row[]>`select * from ${sql(TABLE)} where source = ${source} and visit_id = ${visitId}`);
    },
    async list(limit) {
      await ensure();
      return (await sql<Row[]>`select * from ${sql(TABLE)} order by id desc limit ${limit}`).map(fromRow);
    },
    async related(by, name, exceptId, limit) {
      await ensure();
      const rows =
        by === "customer"
          ? await sql<Row[]>`select * from ${sql(TABLE)} where lower(customer_name) = lower(${name}) and id <> ${exceptId} order by coalesce(visit_at, created_at) desc limit ${limit}`
          : await sql<Row[]>`select * from ${sql(TABLE)} where lower(rep_name) = lower(${name}) and id <> ${exceptId} order by coalesce(visit_at, created_at) desc limit ${limit}`;
      return rows.map(fromRow);
    },
    async save(id, patch) {
      await ensure();
      return one(sql<Row[]>`update ${sql(TABLE)} set
          language = ${patch.language}, kind = ${patch.kind}, answers = ${sql.json(patch.answers as never)}, updated_at = now(),
          status = ${patch.submit ? "submitted" : "pending"}, submitted_at = ${patch.submit ? sql`now()` : null}
        where id = ${id} and status = 'pending'
        returning *`);
    },
    async removeDemos() {
      await ensure();
      const rows = await sql`delete from ${sql(TABLE)} where source = 'demo' returning id`;
      return rows.length;
    },
  };
}

// ---------------------------------------------------------------- local file --
function fileStore(file: string): Store {
  const load = async (): Promise<Debrief[]> => {
    try {
      return JSON.parse(await readFile(file, "utf8")) as Debrief[];
    } catch {
      return [];
    }
  };
  // One write at a time, written to a temporary file and moved into place, so a crash never leaves half a file.
  let queue: Promise<unknown> = Promise.resolve();
  const write = (all: Debrief[]) =>
    (queue = queue.then(async () => {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(`${file}.tmp`, JSON.stringify(all, null, 1));
      await rename(`${file}.tmp`, file);
    }));
  const when = (d: Debrief) => d.visitAt ?? d.createdAt;
  return {
    async create(input) {
      await queue;
      const all = await load();
      const existing = input.visitId ? all.find((d) => d.source === input.source && d.visitId === input.visitId) : undefined;
      if (existing) return { debrief: existing, created: false };
      const now = new Date().toISOString();
      const debrief: Debrief = {
        ...input,
        id: (all.at(-1)?.id ?? 0) + 1,
        token: newToken(),
        status: "pending",
        language: null,
        answers: [],
        createdAt: now,
        updatedAt: now,
        submittedAt: null,
        expiresAt: plusDays(now, LINK_DAYS),
      };
      await write([...all, debrief]);
      return { debrief, created: true };
    },
    async byToken(token) {
      return (await load()).find((d) => d.token === token) ?? null;
    },
    async byId(id) {
      return (await load()).find((d) => d.id === id) ?? null;
    },
    async byVisit(source, visitId) {
      return (await load()).find((d) => d.source === source && d.visitId === visitId) ?? null;
    },
    async list(limit) {
      return (await load()).reverse().slice(0, limit);
    },
    async related(by, name, exceptId, limit) {
      const key = name.toLowerCase();
      return (await load())
        .filter((d) => d.id !== exceptId && (by === "customer" ? d.customerName : d.repName).toLowerCase() === key)
        .sort((a, b) => when(b).localeCompare(when(a)))
        .slice(0, limit);
    },
    async save(id, patch) {
      await queue;
      const all = await load();
      const d = all.find((x) => x.id === id);
      if (!d || d.status !== "pending") return null;
      const now = new Date().toISOString();
      Object.assign(d, { language: patch.language, kind: patch.kind, answers: patch.answers, updatedAt: now });
      if (patch.submit) Object.assign(d, { status: "submitted", submittedAt: now });
      await write(all);
      return d;
    },
    async removeDemos() {
      await queue;
      const all = await load();
      const keep = all.filter((d) => d.source !== "demo");
      await write(keep);
      return all.length - keep.length;
    },
  };
}

let store: Store | null = null;
export function debriefStore(): Store {
  if (!store) {
    const url = process.env.DATABASE_URL?.trim();
    store = url ? postgresStore(url) : fileStore(path.join(process.cwd(), "data", "local", "debriefs.json"));
  }
  return store;
}

export const debriefStorageKind = () => (process.env.DATABASE_URL?.trim() ? "database" : "local file");

export const isExpired = (d: Debrief, now = Date.now()) => d.status === "pending" && Date.parse(d.expiresAt) < now;

/** A link token as made by newToken (43 base64url characters). */
export const isDebriefToken = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v);
