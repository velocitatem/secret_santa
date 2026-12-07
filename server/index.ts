import { resolve } from 'node:path';
import type { Database } from 'bun:sqlite';
import { renderQrSvg } from '../shared/qr.ts';
import type {
  ExchangeDetailResponse,
  GiftStatus,
  PassResponse,
  PassRevealResponse,
  ScarfColor,
} from '../shared/types.ts';
import { buildClient } from './build.ts';
import {
  generateToken,
  hashSecret,
  hashToken,
  hydrateExchange,
  listExclusionsForExchange,
  openDatabase,
  toPublicParticipant,
  verifySecret,
  verifyToken,
  type DbExchangeRow,
  type DbParticipantRow,
} from './db.ts';
import { canSolveSecretSanta, MatchImpossibleError, solveSecretSanta } from './matcher.ts';
import { seedIfEmpty } from './seed.ts';

const PUBLIC_DIR = resolve(import.meta.dir, '../public');
const VALID_GIFT_STATUSES = new Set<GiftStatus>(['plotting', 'wrapped', 'under_tree']);
const VALID_SCARVES = new Set<ScarfColor>(['holly', 'spruce', 'ochre', 'frost']);
const SCARF_LIST: ScarfColor[] = ['holly', 'spruce', 'ochre', 'frost'];

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function apiError(message: string, status = 400): Response {
  return json({ error: message }, status);
}

async function readJson<T>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}

function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return base || 'winter-exchange';
}

function uniqueSlug(db: Database, desired: string): string {
  const base = slugify(desired);
  let candidate = base;
  let counter = 2;
  while (db.query('SELECT 1 FROM exchanges WHERE slug = ?').get(candidate)) {
    candidate = `${base}-${counter++}`;
  }
  return candidate;
}

function formatDayMonth(date = new Date()): string {
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${d}.${m}`;
}

function getExchangeRowBySlug(db: Database, slug: string): DbExchangeRow | null {
  return (
    db.query<DbExchangeRow, [string]>('SELECT * FROM exchanges WHERE slug = ?').get(slug) ?? null
  );
}

function listParticipants(db: Database, exchangeId: number): DbParticipantRow[] {
  return db
    .query<DbParticipantRow, [number]>(
      'SELECT * FROM participants WHERE exchange_id = ? ORDER BY pass_number ASC, id ASC',
    )
    .all(exchangeId);
}

function isValidAdmin(req: Request, exRow: DbExchangeRow): boolean {
  const token = req.headers.get('x-admin-token')?.trim() ?? '';
  return verifyToken(token, exRow.admin_token_hash);
}

function resolvePublicOrigin(req: Request, url: URL): string {
  const configured = process.env.PUBLIC_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  const xfProto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const xfHost = (req.headers.get('x-forwarded-host') || req.headers.get('host'))
    ?.split(',')[0]
    ?.trim();
  if (xfHost) {
    return `${xfProto || url.protocol.replace(':', '')}://${xfHost}`;
  }
  return url.origin;
}

export interface ServerOptions {
  port?: number;
  dbPath?: string;
  skipBuild?: boolean;
}

export async function createServer(options: ServerOptions = {}) {
  if (!options.skipBuild && process.env.SKIP_CLIENT_BUILD !== '1') {
    await buildClient();
  }

  const db = openDatabase(options.dbPath);
  seedIfEmpty(db);

  const explicitPort =
    options.port !== undefined
      ? options.port
      : process.env.PORT
        ? Number(process.env.PORT)
        : null;

  const fetchHandler = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const pathname = url.pathname;
    const method = req.method;

    // ---- API ROUTES ----
    if (pathname.startsWith('/api/')) {
      // GET /api/health
      if (method === 'GET' && pathname === '/api/health') {
        db.query('SELECT 1 as ok').get();
        return json({ status: 'ok' });
      }

      // GET /api/exchanges
      if (method === 'GET' && pathname === '/api/exchanges') {
        const rows = db
          .query<DbExchangeRow, []>('SELECT * FROM exchanges ORDER BY is_demo DESC, id DESC')
          .all();
        return json({
          exchanges: rows.map((r) => hydrateExchange(db, r)),
        });
      }

      // POST /api/exchanges (Admin creates a new group + sets organizer passcode)
      if (method === 'POST' && pathname === '/api/exchanges') {
        const body = await readJson<{
          title?: string;
          subtitle?: string;
          hut_name?: string;
          exchange_date?: string;
          budget?: string;
          admin_passcode?: string;
        }>(req);

        const title = body?.title?.trim() ?? '';
        const adminPasscode = body?.admin_passcode?.trim() ?? '';
        if (!title) {
          return apiError('Group name is required.');
        }
        if (adminPasscode.length < 3) {
          return apiError('Choose an organizer passcode of at least 3 characters.');
        }

        const hutName = body?.hut_name?.trim() || '';
        const subtitle = body?.subtitle?.trim() || 'Secret Santa group';
        const exchangeDate = body?.exchange_date?.trim() || '24 Dec 2026';
        const budget = body?.budget?.trim() || '$35 limit';
        const manifesto = 'One thoughtful gift within budget, kept secret until gift day.';
        const slug = uniqueSlug(db, title);
        const now = new Date().toISOString();
        const villageSeed = (Date.now() & 0xffffff) || 202612;

        const adminToken = generateToken(16);
        const adminPassHash = hashSecret(adminPasscode);
        const adminTokenHash = hashToken(adminToken);

        const info = db
          .prepare(
            `INSERT INTO exchanges (
              slug, title, subtitle, hut_name, exchange_date, budget, manifesto,
              status, single_cycle, village_seed, is_demo, admin_passcode_hash,
              admin_token_hash, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', 0, ?, 0, ?, ?, ?)`,
          )
          .run(
            slug,
            title,
            subtitle,
            hutName,
            exchangeDate,
            budget,
            manifesto,
            villageSeed,
            adminPassHash,
            adminTokenHash,
            now,
          );

        const row = db
          .query<DbExchangeRow, [number]>('SELECT * FROM exchanges WHERE id = ?')
          .get(Number(info.lastInsertRowid))!;
        return json({ exchange: hydrateExchange(db, row), admin_token: adminToken }, 201);
      }

      // Match /api/exchanges/:slug/*
      const exchangeMatch = pathname.match(/^\/api\/exchanges\/([^/]+)(?:\/(.*))?$/);
      if (exchangeMatch) {
        const slug = decodeURIComponent(exchangeMatch[1]);
        const sub = exchangeMatch[2] ?? '';
        const exRow = getExchangeRowBySlug(db, slug);
        if (!exRow) {
          return apiError('Group not found.', 404);
        }

        // POST /api/exchanges/:slug/admin-auth
        if (method === 'POST' && sub === 'admin-auth') {
          const body = await readJson<{ admin_passcode?: string }>(req);
          const passcode = body?.admin_passcode?.trim() ?? '';
          if (!verifySecret(passcode, exRow.admin_passcode_hash)) {
            return apiError('Incorrect organizer passcode.', 401);
          }
          const adminToken = generateToken(16);
          db.prepare('UPDATE exchanges SET admin_token_hash = ? WHERE id = ?').run(
            hashToken(adminToken),
            exRow.id,
          );
          return json({ ok: true, admin_token: adminToken });
        }

        // GET /api/exchanges/:slug
        if (method === 'GET' && sub === '') {
          const participants = listParticipants(db, exRow.id).map(toPublicParticipant);
          const payload: ExchangeDetailResponse = {
            exchange: hydrateExchange(db, exRow),
            is_admin: isValidAdmin(req, exRow),
            participants,
            exclusions: listExclusionsForExchange(db, exRow.id),
          };
          return json(payload);
        }

        // POST /api/exchanges/:slug/participants (Individual self-signup with PIN)
        if (method === 'POST' && sub === 'participants') {
          if (exRow.status === 'drawn') {
            return apiError(
              'Signups are closed because Secret Santas have already been assigned.',
              409,
            );
          }
          const body = await readJson<{
            name?: string;
            pin?: string;
            cabin?: string;
            wishes?: string;
            notes?: string;
            scarf_color?: ScarfColor;
          }>(req);

          const name = body?.name?.trim() ?? '';
          const pin = body?.pin?.trim() ?? '';
          if (!name) {
            return apiError('Please enter your name.');
          }
          if (pin.length < 3) {
            return apiError(
              'Choose a PIN of at least 3 characters so only you can check your match.',
            );
          }

          const duplicate = db
            .query<{ id: number }, [number, string]>(
              'SELECT id FROM participants WHERE exchange_id = ? AND LOWER(name) = LOWER(?)',
            )
            .get(exRow.id, name);
          if (duplicate) {
            return apiError('Someone with that name has already signed up in this group.', 409);
          }

          const maxRow = db
            .query<{ maxPass: number | null }, [number]>(
              'SELECT MAX(pass_number) as maxPass FROM participants WHERE exchange_id = ?',
            )
            .get(exRow.id);
          const passNumber = (maxRow?.maxPass ?? 0) + 1;
          const claimToken = generateToken(16);
          const pinHash = hashSecret(pin);
          const scarf =
            body?.scarf_color && VALID_SCARVES.has(body.scarf_color)
              ? body.scarf_color
              : SCARF_LIST[(passNumber - 1) % SCARF_LIST.length];
          const avatarSeed = ((exRow.id * 113 + passNumber * 179 + Date.now()) % 9000) + 100;
          const registeredDate = formatDayMonth();

          const info = db
            .prepare(
              `INSERT INTO participants (
                exchange_id, name, cabin, wishes, notes, gift_status, pass_number,
                pass_code, pin_hash, avatar_seed, scarf_color, registered_date
              ) VALUES (?, ?, ?, ?, ?, 'plotting', ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              exRow.id,
              name,
              body?.cabin?.trim() || '',
              body?.wishes?.trim() || '',
              body?.notes?.trim() || '',
              passNumber,
              claimToken,
              pinHash,
              avatarSeed,
              scarf,
              registeredDate,
            );

          const inserted = db
            .query<DbParticipantRow, [number]>('SELECT * FROM participants WHERE id = ?')
            .get(Number(info.lastInsertRowid))!;
          return json(
            { participant: toPublicParticipant(inserted), claim_token: claimToken },
            201,
          );
        }

        // POST /api/exchanges/:slug/check (Verify individual's PIN to unlock their slip)
        if (method === 'POST' && sub === 'check') {
          const body = await readJson<{ participant_id?: number; pin?: string }>(req);
          const participantId = Number(body?.participant_id);
          const pin = body?.pin?.trim() ?? '';
          if (!Number.isInteger(participantId) || !pin) {
            return apiError('Select your name and enter your PIN.');
          }

          const row = db
            .query<DbParticipantRow, [number, number]>(
              'SELECT * FROM participants WHERE id = ? AND exchange_id = ?',
            )
            .get(participantId, exRow.id);
          if (!row) {
            return apiError('Person not found in this group.', 404);
          }
          if (!verifySecret(pin, row.pin_hash)) {
            return apiError('Incorrect PIN for that person.', 401);
          }

          return json({
            claim_token: row.pass_code,
            participant: toPublicParticipant(row),
          });
        }

        // POST /api/exchanges/:slug/exclusions (Admin-only)
        if (method === 'POST' && sub === 'exclusions') {
          if (!isValidAdmin(req, exRow)) {
            return apiError('Organizer authorization required.', 403);
          }
          if (exRow.status === 'drawn') {
            return apiError('Re-open signups before changing exclusion rules.', 409);
          }
          const body = await readJson<{
            participant_a_id?: number;
            participant_b_id?: number;
            reason?: string;
          }>(req);
          const aId = Number(body?.participant_a_id);
          const bId = Number(body?.participant_b_id);
          if (!Number.isInteger(aId) || !Number.isInteger(bId) || aId === bId) {
            return apiError('Select two distinct people for an exclusion rule.');
          }

          const low = Math.min(aId, bId);
          const high = Math.max(aId, bId);
          const participants = listParticipants(db, exRow.id);
          const memberIds = new Set(participants.map((p) => p.id));
          if (!memberIds.has(low) || !memberIds.has(high)) {
            return apiError('Both people must belong to this group.', 404);
          }

          const existingEx = db
            .query<{ id: number }, [number, number, number]>(
              `SELECT id FROM exclusions
               WHERE exchange_id = ?
                 AND ((participant_a_id = ? AND participant_b_id = ?)
                   OR (participant_a_id = ? AND participant_b_id = ?))`,
            )
            .get(exRow.id, low, high, high, low);
          if (existingEx) {
            return apiError('That exclusion pair is already added.', 409);
          }

          const existingRules = listExclusionsForExchange(db, exRow.id);
          const candidatePairs = [
            ...existingRules.map((r) => ({
              a: String(r.participant_a_id),
              b: String(r.participant_b_id),
            })),
            { a: String(low), b: String(high) },
          ];
          if (
            participants.length >= 2 &&
            !canSolveSecretSanta(
              participants.map((p) => String(p.id)),
              candidatePairs,
            )
          ) {
            return apiError(
              'Adding that rule would make a valid Secret Santa draw impossible.',
              409,
            );
          }

          const reason = body?.reason?.trim() || 'Same household';
          db.prepare(
            `INSERT INTO exclusions (exchange_id, participant_a_id, participant_b_id, reason)
             VALUES (?, ?, ?, ?)`,
          ).run(exRow.id, low, high, reason);

          return json({ exclusions: listExclusionsForExchange(db, exRow.id) }, 201);
        }

        // POST /api/exchanges/:slug/draw (Admin-only blind assignment)
        if (method === 'POST' && sub === 'draw') {
          if (!isValidAdmin(req, exRow)) {
            return apiError('Organizer authorization required.', 403);
          }
          const participants = listParticipants(db, exRow.id);
          const exclusions = listExclusionsForExchange(db, exRow.id);
          try {
            const solved = solveSecretSanta(
              participants.map((p) => String(p.id)),
              exclusions.map((e) => ({
                a: String(e.participant_a_id),
                b: String(e.participant_b_id),
              })),
            );

            const now = new Date().toISOString();
            const tx = db.transaction(() => {
              const updateP = db.prepare(
                'UPDATE participants SET assigned_recipient_id = ?, pass_revealed_at = NULL WHERE id = ?',
              );
              for (const [giver, receiver] of solved.assignments) {
                updateP.run(Number(receiver), Number(giver));
              }
              db.prepare(
                `UPDATE exchanges
                 SET status = 'drawn', single_cycle = ?, drawn_at = ?
                 WHERE id = ?`,
              ).run(solved.singleCycle ? 1 : 0, now, exRow.id);
            });
            tx();

            const updatedRow = getExchangeRowBySlug(db, exRow.slug)!;
            return json({
              exchange: hydrateExchange(db, updatedRow),
              participants: listParticipants(db, exRow.id).map(toPublicParticipant),
            });
          } catch (err) {
            if (err instanceof MatchImpossibleError) {
              return apiError(err.message, 409);
            }
            throw err;
          }
        }

        // POST /api/exchanges/:slug/reset-draw (Admin-only)
        if (method === 'POST' && sub === 'reset-draw') {
          if (!isValidAdmin(req, exRow)) {
            return apiError('Organizer authorization required.', 403);
          }
          const tx = db.transaction(() => {
            db.prepare(
              'UPDATE participants SET assigned_recipient_id = NULL, pass_revealed_at = NULL WHERE exchange_id = ?',
            ).run(exRow.id);
            db.prepare(
              `UPDATE exchanges SET status = 'open', single_cycle = 0, drawn_at = NULL WHERE id = ?`,
            ).run(exRow.id);
          });
          tx();
          const updatedRow = getExchangeRowBySlug(db, exRow.slug)!;
          return json({
            exchange: hydrateExchange(db, updatedRow),
            participants: listParticipants(db, exRow.id).map(toPublicParticipant),
          });
        }

        // POST /api/exchanges/:slug/reseed-village
        if (method === 'POST' && sub === 'reseed-village') {
          const arr = new Uint32Array(1);
          crypto.getRandomValues(arr);
          const nextSeed = (arr[0] % 900000) + 100000;
          db.prepare('UPDATE exchanges SET village_seed = ? WHERE id = ?').run(nextSeed, exRow.id);
          const updatedRow = getExchangeRowBySlug(db, exRow.slug)!;
          return json({ exchange: hydrateExchange(db, updatedRow) });
        }

        return apiError('Unknown group endpoint.', 404);
      }

      // DELETE /api/participants/:id (Admin-only while group is open)
      const participantMatch = pathname.match(/^\/api\/participants\/(\d+)$/);
      if (participantMatch && method === 'DELETE') {
        const id = Number(participantMatch[1]);
        const row = db
          .query<DbParticipantRow, [number]>('SELECT * FROM participants WHERE id = ?')
          .get(id);
        if (!row) return apiError('Person not found.', 404);
        const ex = db
          .query<DbExchangeRow, [number]>('SELECT * FROM exchanges WHERE id = ?')
          .get(row.exchange_id);
        if (!ex) return apiError('Group not found.', 404);
        if (!isValidAdmin(req, ex)) {
          return apiError('Organizer authorization required.', 403);
        }
        if (ex.status === 'drawn') {
          return apiError('Re-open signups before removing people.', 409);
        }
        db.prepare('DELETE FROM participants WHERE id = ?').run(id);
        return json({ deleted: true, id });
      }

      // DELETE /api/exclusions/:id (Admin-only while group is open)
      const exclusionMatch = pathname.match(/^\/api\/exclusions\/(\d+)$/);
      if (exclusionMatch && method === 'DELETE') {
        const id = Number(exclusionMatch[1]);
        const rule = db
          .query<{ id: number; exchange_id: number }, [number]>(
            'SELECT id, exchange_id FROM exclusions WHERE id = ?',
          )
          .get(id);
        if (!rule) return apiError('Exclusion rule not found.', 404);
        const ex = db
          .query<DbExchangeRow, [number]>('SELECT * FROM exchanges WHERE id = ?')
          .get(rule.exchange_id);
        if (!ex) return apiError('Group not found.', 404);
        if (!isValidAdmin(req, ex)) {
          return apiError('Organizer authorization required.', 403);
        }
        if (ex.status === 'drawn') {
          return apiError('Re-open signups before deleting exclusion rules.', 409);
        }
        db.prepare('DELETE FROM exclusions WHERE id = ?').run(id);
        return json({ deleted: true, id });
      }

      // Match /api/passes/:claimToken(/reveal)?
      const passMatch = pathname.match(/^\/api\/passes\/([^/]+?)(?:\/(reveal))?$/);
      if (passMatch) {
        const claimToken = decodeURIComponent(passMatch[1]).trim();
        const action = passMatch[2] ?? '';
        const holderRow = db
          .query<DbParticipantRow, [string]>(
            'SELECT * FROM participants WHERE LOWER(pass_code) = LOWER(?)',
          )
          .get(claimToken);
        if (!holderRow) {
          return apiError('Gift slip not found.', 404);
        }
        const exRow = db
          .query<DbExchangeRow, [number]>('SELECT * FROM exchanges WHERE id = ?')
          .get(holderRow.exchange_id)!;

        // GET /api/passes/:claimToken
        if (method === 'GET' && action === '') {
          const totalRow = db
            .query<{ total: number }, [number]>(
              'SELECT COUNT(*) as total FROM participants WHERE exchange_id = ?',
            )
            .get(exRow.id);
          const passUrl = `${resolvePublicOrigin(req, url)}/pass/${holderRow.pass_code}`;
          const payload: PassResponse = {
            claim_token: holderRow.pass_code,
            exchange: hydrateExchange(db, exRow),
            holder: toPublicParticipant(holderRow),
            is_drawn: exRow.status === 'drawn' && holderRow.assigned_recipient_id !== null,
            qr_svg: renderQrSvg(passUrl, 112),
            pass_url: passUrl,
            total_count: totalRow?.total ?? 0,
          };
          return json(payload);
        }

        // POST /api/passes/:claimToken/reveal
        if (method === 'POST' && action === 'reveal') {
          if (exRow.status !== 'drawn' || holderRow.assigned_recipient_id === null) {
            return apiError(
              'Pairings have not been assigned yet. Wait for the organizer to start the draw.',
              409,
            );
          }
          const recipientRow = db
            .query<DbParticipantRow, [number]>('SELECT * FROM participants WHERE id = ?')
            .get(holderRow.assigned_recipient_id);
          if (!recipientRow) {
            return apiError('Assigned recipient could not be found.', 500);
          }
          const revealedAt = holderRow.pass_revealed_at ?? new Date().toISOString();
          if (!holderRow.pass_revealed_at) {
            db.prepare('UPDATE participants SET pass_revealed_at = ? WHERE id = ?').run(
              revealedAt,
              holderRow.id,
            );
          }
          const payload: PassRevealResponse = {
            pass_revealed_at: revealedAt,
            recipient: toPublicParticipant(recipientRow),
          };
          return json(payload);
        }

        // PATCH /api/passes/:claimToken
        if (method === 'PATCH' && action === '') {
          const body = await readJson<{
            wishes?: string;
            notes?: string;
            gift_status?: GiftStatus;
          }>(req);
          if (!body) return apiError('Invalid JSON payload.');

          const wishes = body.wishes !== undefined ? body.wishes.trim() : holderRow.wishes;
          const notes = body.notes !== undefined ? body.notes.trim() : holderRow.notes;
          const giftStatus =
            body.gift_status && VALID_GIFT_STATUSES.has(body.gift_status)
              ? body.gift_status
              : holderRow.gift_status;

          db.prepare(
            'UPDATE participants SET wishes = ?, notes = ?, gift_status = ? WHERE id = ?',
          ).run(wishes, notes, giftStatus, holderRow.id);

          const updated = db
            .query<DbParticipantRow, [number]>('SELECT * FROM participants WHERE id = ?')
            .get(holderRow.id)!;
          return json({ holder: toPublicParticipant(updated) });
        }
      }

      return apiError('API route not found.', 404);
    }

    // ---- STATIC ASSETS ----
    if (method === 'GET' && pathname === '/styles.css') {
      return new Response(Bun.file(resolve(PUBLIC_DIR, 'styles.css')), {
        headers: { 'Content-Type': 'text/css; charset=utf-8' },
      });
    }
    if (method === 'GET' && pathname === '/app.js') {
      return new Response(Bun.file(resolve(PUBLIC_DIR, 'app.js')), {
        headers: { 'Content-Type': 'application/javascript; charset=utf-8' },
      });
    }
    if (method === 'GET' && pathname === '/app.js.map') {
      return new Response(Bun.file(resolve(PUBLIC_DIR, 'app.js.map')), {
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }

    // ---- SPA ENTRYPOINT ----
    if (method === 'GET') {
      return new Response(Bun.file(resolve(PUBLIC_DIR, 'index.html')), {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    return new Response('Method Not Allowed', { status: 405 });
  };

  const hostname = process.env.HOST || '0.0.0.0';
  let server: ReturnType<typeof Bun.serve> | null = null;
  if (explicitPort !== null) {
    server = Bun.serve({ hostname, port: explicitPort, fetch: fetchHandler });
  } else {
    const candidatePorts = [3000, 3007, 3008, 3009];
    let lastErr: unknown = null;
    for (const candidate of candidatePorts) {
      try {
        server = Bun.serve({ hostname, port: candidate, fetch: fetchHandler });
        break;
      } catch (err) {
        const code = (err as { code?: string })?.code;
        if (code !== 'EADDRINUSE') throw err;
        lastErr = err;
      }
    }
    if (!server) {
      throw lastErr ?? new Error('Unable to bind any default port (3000, 3007-3009)');
    }
  }

  return {
    server,
    db,
    port: server.port,
    stop: () => {
      server.stop(true);
      db.close();
    },
  };
}

if (import.meta.main) {
  const instance = await createServer();
  console.log(`Yule Secret Santa listening on http://localhost:${instance.port}`);
}
