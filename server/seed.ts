import type { Database } from 'bun:sqlite';
import type { ScarfColor } from '../shared/types.ts';
import { generateToken, hashSecret, hashToken } from './db.ts';

interface SeedVillager {
  name: string;
  cabin: string;
  wishes: string;
  notes: string;
  scarf_color: ScarfColor;
  avatar_seed: number;
  registered_date: string;
}

const DEMO_VILLAGERS: SeedVillager[] = [
  {
    name: 'Maya Lin',
    cabin: 'Apt 3B',
    wishes: 'Beeswax candles, loose oolong tea, or a ceramic spoon rest',
    notes: 'No walnuts please',
    scarf_color: 'holly',
    avatar_seed: 101,
    registered_date: '06.12',
  },
  {
    name: 'Leo Alvarez',
    cabin: 'Apt 3B',
    wishes: '35mm color film, dotted pocket notebook, or sea-salt dark chocolate',
    notes: '',
    scarf_color: 'spruce',
    avatar_seed: 204,
    registered_date: '06.12',
  },
  {
    name: 'Clara Johansson',
    cabin: 'North Studio',
    wishes: 'Warm merino socks (EU 39), cardamom coffee, or a tiny desk fern',
    notes: 'Traveling Dec 25 morning',
    scarf_color: 'ochre',
    avatar_seed: 309,
    registered_date: '06.12',
  },
  {
    name: 'Samir Patel',
    cabin: 'Garden Flat',
    wishes: 'Spice mortar, hot honey, or an indie puzzle book',
    notes: 'Loves spicy things',
    scarf_color: 'frost',
    avatar_seed: 412,
    registered_date: '07.12',
  },
  {
    name: 'Nora Byrne',
    cabin: 'East Attic',
    wishes: 'Pocket watercolor tin, linen tea towel, or classic sci-fi paperback',
    notes: '',
    scarf_color: 'holly',
    avatar_seed: 518,
    registered_date: '07.12',
  },
  {
    name: 'Julian Cho',
    cabin: 'Apt 1A',
    wishes: 'Pour-over V60 filters, cedarwood soap, or a brass bookmark',
    notes: '',
    scarf_color: 'spruce',
    avatar_seed: 625,
    registered_date: '07.12',
  },
];

export function seedIfEmpty(db: Database): void {
  if (process.env.SEED_DEMO === 'false' || process.env.SEED_DEMO === '0') return;
  const existing = db.query<{ count: number }, []>('SELECT COUNT(*) as count FROM exchanges').get();
  if (existing && existing.count > 0) return;

  const now = '2026-12-07T16:00:00.000Z';
  const manifesto =
    'Wrap one thoughtful gift under $35 and tuck it under the tree by Christmas Eve.';
  const adminPassHash = hashSecret('winter');
  const adminTokenHash = hashToken(generateToken(16));
  const demoPinHash = hashSecret('1225');

  const tx = db.transaction(() => {
    const exInfo = db
      .prepare(
        `INSERT INTO exchanges (
          slug, title, subtitle, hut_name, exchange_date, budget, manifesto,
          status, single_cycle, village_seed, is_demo, admin_passcode_hash,
          admin_token_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', 0, 202612, 1, ?, ?, ?)`,
      )
      .run(
        'pinecone-2026',
        'Pinecone Street Secret Santa',
        'Friends & neighbors winter gift swap',
        '24 Pinecone St',
        '24 Dec 2026',
        '$35 limit',
        manifesto,
        adminPassHash,
        adminTokenHash,
        now,
      );

    const exchangeId = Number(exInfo.lastInsertRowid);
    const insertParticipant = db.prepare(
      `INSERT INTO participants (
        exchange_id, name, cabin, wishes, notes, gift_status, pass_number,
        pass_code, pin_hash, avatar_seed, scarf_color, registered_date
      ) VALUES (?, ?, ?, ?, ?, 'plotting', ?, ?, ?, ?, ?, ?)`,
    );

    const participantIds: number[] = [];
    DEMO_VILLAGERS.forEach((v, idx) => {
      const passNumber = idx + 1;
      const claimToken = generateToken(16);
      const res = insertParticipant.run(
        exchangeId,
        v.name,
        v.cabin,
        v.wishes,
        v.notes,
        passNumber,
        claimToken,
        demoPinHash,
        v.avatar_seed,
        v.scarf_color,
        v.registered_date,
      );
      participantIds.push(Number(res.lastInsertRowid));
    });

    db.prepare(
      `INSERT INTO exclusions (exchange_id, participant_a_id, participant_b_id, reason)
       VALUES (?, ?, ?, ?)`,
    ).run(exchangeId, participantIds[0], participantIds[1], 'Same apartment');
  });

  tx();
}
