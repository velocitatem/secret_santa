import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { createServer } from '../server/index.ts';
import type {
  ExchangeDetailResponse,
  PassResponse,
  PassRevealResponse,
} from '../shared/types.ts';

describe('Secret Santa API & Privacy Model', () => {
  let srv: Awaited<ReturnType<typeof createServer>>;
  let baseUrl = '';

  beforeAll(async () => {
    srv = await createServer({ port: 0, dbPath: ':memory:', skipBuild: true });
    baseUrl = `http://127.0.0.1:${srv.port}`;
  });

  afterAll(() => {
    srv.stop();
  });

  it('loads seeded pinecone-2026 in open signup state with zero secret fields leaked', async () => {
    const res = await fetch(`${baseUrl}/api/exchanges/pinecone-2026`);
    expect(res.status).toBe(200);
    const raw = await res.text();
    expect(raw).not.toContain('assigned_recipient_id');
    expect(raw).not.toContain('pin_hash');
    expect(raw).not.toContain('pass_code');
    expect(raw).not.toContain('admin_token');

    const data = JSON.parse(raw) as ExchangeDetailResponse;
    expect(data.exchange.slug).toBe('pinecone-2026');
    expect(data.exchange.status).toBe('open');
    expect(data.is_admin).toBe(false);
    expect(data.participants.length).toBe(6);
    expect(data.exclusions.length).toBe(1);
  });

  it('supports admin create, self-signups with PINs, admin blind draw, and individual PIN verification', async () => {
    // 1. Admin creates group with organizer passcode
    const createRes = await fetch(`${baseUrl}/api/exchanges`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Maple House Swap',
        exchange_date: '24 Dec 2026',
        budget: '$30 limit',
        admin_passcode: 'holly99',
      }),
    });
    expect(createRes.status).toBe(201);
    const { exchange, admin_token } = (await createRes.json()) as {
      exchange: { slug: string };
      admin_token: string;
    };
    expect(exchange.slug).toBe('maple-house-swap');
    expect(admin_token.length).toBe(32);

    // 2. 4 people sign up individually with their own PINs
    const members = [
      { name: 'Elena', pin: '1111', cabin: 'Apt A', wishes: 'Wool socks' },
      { name: 'Marcus', pin: '2222', cabin: 'Apt A', wishes: 'Pour-over coffee' },
      { name: 'Priya', pin: '3333', cabin: 'Apt B', wishes: 'Watercolor tin' },
      { name: 'Julian', pin: '4444', cabin: 'Apt C', wishes: 'Spice mortar' },
    ];
    const signedUp: Array<{ id: number; name: string; pin: string }> = [];

    for (const m of members) {
      const pRes = await fetch(`${baseUrl}/api/exchanges/${exchange.slug}/participants`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(m),
      });
      expect(pRes.status).toBe(201);
      const { participant } = await pRes.json();
      signedUp.push({ id: participant.id, name: m.name, pin: m.pin });
    }

    // Duplicate name signup is rejected
    const dupRes = await fetch(`${baseUrl}/api/exchanges/${exchange.slug}/participants`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'elena', pin: '9999' }),
    });
    expect(dupRes.status).toBe(409);

    // 3. Unauthorized draw without X-Admin-Token is rejected
    const unauthDraw = await fetch(`${baseUrl}/api/exchanges/${exchange.slug}/draw`, {
      method: 'POST',
    });
    expect(unauthDraw.status).toBe(403);

    // 4. Admin adds household exclusion (Elena <-> Marcus) & triggers blind draw
    const exRes = await fetch(`${baseUrl}/api/exchanges/${exchange.slug}/exclusions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': admin_token,
      },
      body: JSON.stringify({
        participant_a_id: signedUp[0].id,
        participant_b_id: signedUp[1].id,
        reason: 'Same apartment',
      }),
    });
    expect(exRes.status).toBe(201);

    const drawRes = await fetch(`${baseUrl}/api/exchanges/${exchange.slug}/draw`, {
      method: 'POST',
      headers: { 'X-Admin-Token': admin_token },
    });
    expect(drawRes.status).toBe(200);
    const drawRaw = await drawRes.text();
    expect(drawRaw).not.toContain('assigned_recipient_id');
    expect(drawRaw).not.toContain('pass_code');
    const drawnPayload = JSON.parse(drawRaw);
    expect(drawnPayload.exchange.status).toBe('drawn');

    // Late signup is blocked once drawn
    const lateRes = await fetch(`${baseUrl}/api/exchanges/${exchange.slug}/participants`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Latecomer', pin: '5555' }),
    });
    expect(lateRes.status).toBe(409);

    // 5. Wrong PIN is rejected even if caller passes X-Admin-Token
    const badPinRes = await fetch(`${baseUrl}/api/exchanges/${exchange.slug}/check`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Token': admin_token,
      },
      body: JSON.stringify({ participant_id: signedUp[0].id, pin: '9999' }),
    });
    expect(badPinRes.status).toBe(401);

    // 6. Each person verifies their own PIN and tears their slip
    const assignedRecipients = new Set<number>();
    const mapByGiver = new Map<number, number>();
    let elenaClaimToken = '';

    for (const m of signedUp) {
      const checkRes = await fetch(`${baseUrl}/api/exchanges/${exchange.slug}/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ participant_id: m.id, pin: m.pin }),
      });
      expect(checkRes.status).toBe(200);
      const { claim_token } = (await checkRes.json()) as { claim_token: string };
      expect(claim_token.length).toBe(32);
      if (m.name === 'Elena') elenaClaimToken = claim_token;

      const passRes = await fetch(`${baseUrl}/api/passes/${claim_token}`);
      expect(passRes.status).toBe(200);
      const passJson = (await passRes.json()) as PassResponse & { recipient?: unknown };
      expect(passJson.recipient).toBeUndefined();
      expect(passJson.is_drawn).toBe(true);
      expect(passJson.qr_svg).toContain('<svg ');

      const revealRes = await fetch(`${baseUrl}/api/passes/${claim_token}/reveal`, {
        method: 'POST',
      });
      expect(revealRes.status).toBe(200);
      const revealed = (await revealRes.json()) as PassRevealResponse;
      expect(revealed.recipient.id).not.toBe(m.id);
      assignedRecipients.add(revealed.recipient.id);
      mapByGiver.set(m.id, revealed.recipient.id);
    }

    expect(assignedRecipients.size).toBe(4);
    expect(mapByGiver.get(signedUp[0].id)).not.toBe(signedUp[1].id);
    expect(mapByGiver.get(signedUp[1].id)).not.toBe(signedUp[0].id);

    // 7. Participant updates their own gift status via their private claim_token
    const patchRes = await fetch(`${baseUrl}/api/passes/${elenaClaimToken}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gift_status: 'wrapped' }),
    });
    expect(patchRes.status).toBe(200);
    const patched = await patchRes.json();
    expect(patched.holder.gift_status).toBe('wrapped');

    // 8. Reverse-proxy headers produce HTTPS pass_url for QR codes behind Traefik/Dokploy
    const proxyRes = await fetch(`${baseUrl}/api/passes/${elenaClaimToken}`, {
      headers: {
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-Host': 'yule.example.com',
      },
    });
    expect(proxyRes.status).toBe(200);
    const proxyJson = (await proxyRes.json()) as PassResponse;
    expect(proxyJson.pass_url).toBe(`https://yule.example.com/pass/${elenaClaimToken}`);
  });

  it('returns ok from GET /api/health', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string };
    expect(body.status).toBe('ok');
  });
});
