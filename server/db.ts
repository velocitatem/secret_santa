import { Database } from 'bun:sqlite';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type {
  Exchange,
  ExchangeStatus,
  ExclusionRule,
  GiftStatus,
  PublicParticipant,
  ScarfColor,
} from '../shared/types.ts';

export interface DbExchangeRow {
  id: number;
  slug: string;
  title: string;
  subtitle: string;
  hut_name: string;
  exchange_date: string;
  budget: string;
  manifesto: string;
  status: ExchangeStatus;
  single_cycle: number;
  village_seed: number;
  is_demo: number;
  admin_passcode_hash: string;
  admin_token_hash: string;
  drawn_at: string | null;
  created_at: string;
}

export interface DbParticipantRow {
  id: number;
  exchange_id: number;
  name: string;
  cabin: string;
  wishes: string;
  notes: string;
  gift_status: GiftStatus;
  pass_number: number;
  pass_code: string;
  pin_hash: string;
  avatar_seed: number;
  scarf_color: ScarfColor;
  assigned_recipient_id: number | null;
  pass_revealed_at: string | null;
  registered_date: string;
}

export function generateToken(bytes = 16): string {
  return randomBytes(bytes).toString('hex');
}

export function hashSecret(secret: string): string {
  const saltHex = randomBytes(16).toString('hex');
  const derivedHex = scryptSync(secret.trim(), saltHex, 32).toString('hex');
  return `${saltHex}:${derivedHex}`;
}

export function verifySecret(secret: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [saltHex, expectedHex] = parts;
  if (!saltHex || !expectedHex) return false;
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const actualBuf = scryptSync(secret.trim(), saltHex, 32);
  if (actualBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function verifyToken(token: string, expectedSha256: string): boolean {
  if (!token || !expectedSha256) return false;
  const actualBuf = Buffer.from(hashToken(token), 'hex');
  const expectedBuf = Buffer.from(expectedSha256, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

export function openDatabase(dbPath?: string): Database {
  const target = dbPath ?? process.env.SECRET_SANTA_DB ?? './data/secretsanta.sqlite';
  if (target !== ':memory:') {
    mkdirSync(dirname(target), { recursive: true });
  }

  const db = new Database(target, { create: true });
  db.exec('PRAGMA foreign_keys = ON;');
  if (target !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS exchanges (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL,
      hut_name TEXT NOT NULL,
      exchange_date TEXT NOT NULL,
      budget TEXT NOT NULL,
      manifesto TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      single_cycle INTEGER NOT NULL DEFAULT 0,
      village_seed INTEGER NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      admin_passcode_hash TEXT NOT NULL,
      admin_token_hash TEXT NOT NULL,
      drawn_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS participants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exchange_id INTEGER NOT NULL REFERENCES exchanges(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      cabin TEXT NOT NULL DEFAULT '',
      wishes TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      gift_status TEXT NOT NULL DEFAULT 'plotting',
      pass_number INTEGER NOT NULL,
      pass_code TEXT UNIQUE NOT NULL,
      pin_hash TEXT NOT NULL,
      avatar_seed INTEGER NOT NULL,
      scarf_color TEXT NOT NULL DEFAULT 'holly',
      assigned_recipient_id INTEGER REFERENCES participants(id) ON DELETE SET NULL,
      pass_revealed_at TEXT,
      registered_date TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS exclusions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exchange_id INTEGER NOT NULL REFERENCES exchanges(id) ON DELETE CASCADE,
      participant_a_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
      participant_b_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
      reason TEXT NOT NULL DEFAULT 'Same household'
    );
  `);

  return db;
}

// Strips pass_code (private claim_token), pin_hash, assigned_recipient_id, and pass_revealed_at
export function toPublicParticipant(row: DbParticipantRow): PublicParticipant {
  return {
    id: row.id,
    exchange_id: row.exchange_id,
    name: row.name,
    cabin: row.cabin,
    wishes: row.wishes,
    notes: row.notes,
    gift_status: row.gift_status,
    pass_number: row.pass_number,
    avatar_seed: row.avatar_seed,
    scarf_color: row.scarf_color,
    registered_date: row.registered_date,
  };
}

export function hydrateExchange(db: Database, row: DbExchangeRow): Exchange {
  const counts = db
    .query<{ total: number; ready: number }, [number]>(
      `SELECT COUNT(*) as total,
              SUM(CASE WHEN gift_status IN ('wrapped', 'under_tree') THEN 1 ELSE 0 END) as ready
       FROM participants WHERE exchange_id = ?`,
    )
    .get(row.id) ?? { total: 0, ready: 0 };

  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    subtitle: row.subtitle,
    hut_name: row.hut_name,
    exchange_date: row.exchange_date,
    budget: row.budget,
    manifesto: row.manifesto,
    status: row.status,
    single_cycle: row.single_cycle === 1,
    village_seed: row.village_seed,
    is_demo: row.is_demo === 1,
    participant_count: counts.total ?? 0,
    ready_count: counts.ready ?? 0,
    drawn_at: row.drawn_at,
    created_at: row.created_at,
  };
}

export function listExclusionsForExchange(db: Database, exchangeId: number): ExclusionRule[] {
  return db
    .query<ExclusionRule, [number]>(
      `SELECT e.id, e.exchange_id, e.participant_a_id, e.participant_b_id,
              pa.name AS participant_a_name, pb.name AS participant_b_name, e.reason
       FROM exclusions e
       JOIN participants pa ON pa.id = e.participant_a_id
       JOIN participants pb ON pb.id = e.participant_b_id
       WHERE e.exchange_id = ?
       ORDER BY e.id ASC`,
    )
    .all(exchangeId);
}
