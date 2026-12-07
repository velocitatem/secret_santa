import type { PublicParticipant, ScarfColor } from '../shared/types.ts';

interface VillageCallbacks {
  onSelectParticipant: (participantId: number) => void;
}

interface Cottage {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  hasWreath?: boolean;
  chimneyX: number;
  chimneyY: number;
}

interface TreeSprite {
  x: number;
  y: number;
  scale: number;
}

interface SmokeParticle {
  x: number;
  y: number;
  age: number;
  maxAge: number;
  drift: number;
}

interface Snowflake {
  x: number;
  y: number;
  speed: number;
  sway: number;
}

interface VillagerEntity {
  participant: PublicParticipant;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  waitTicks: number;
  stepPhase: number;
  bubbleText: string | null;
  bubbleTimer: number;
}

interface RoadSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const PIXEL_SCALE = 3;

const SCARF_HEX: Record<ScarfColor, string> = {
  holly: '#C8293B',
  spruce: '#124B34',
  ochre: '#C98F24',
  frost: '#4E7E94',
};

const COAT_PALETTE = ['#2A3B34', '#4B5650', '#634838', '#334857', '#534048'];
const SKIN_PALETTE = ['#F0D5BC', '#E4BE9C', '#D1A07C', '#B5805B'];

const SEASONAL_QUIPS = [
  'Cocoa is warm',
  'Snow on the ridge',
  'Ribbon tied!',
  'Pine & cinnamon',
  'See you Dec 24',
  'Slip sealed!',
  'Kettle is on',
  'Fresh tracks!',
];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class WinterVillageCanvas {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private bufferCanvas: HTMLCanvasElement;
  private bufferCtx: CanvasRenderingContext2D;

  private logicalW = 240;
  private logicalH = 96;
  private seed = 202612;
  private snowEnabled = true;
  private selectedId: number | null = null;
  private participants: PublicParticipant[] = [];
  private callbacks: VillageCallbacks;

  private horizonY = 26;
  private ridgeColumns: Array<{ x: number; topY: number; tone: string; snowCap: boolean }> = [];
  private ridgeLights: Array<{ x: number; y: number; color: string; phase: number }> = [];
  private roads: RoadSegment[] = [];
  private waypoints: Array<{ x: number; y: number }> = [];
  private cottages: Cottage[] = [];
  private trees: TreeSprite[] = [];
  private groundTufts: Array<{ x: number; y: number; tone: string }> = [];
  private yuleTree = { x: 120, y: 54 };

  private villagers: VillagerEntity[] = [];
  private visitor = { x: 120, y: 66, targetX: 120, targetY: 66, active: false };
  private smoke: SmokeParticle[] = [];
  private snow: Snowflake[] = [];
  private keysDown = new Set<string>();

  private rafId: number | null = null;
  private tick = 0;
  private destroyed = false;
  private resizeObserver: ResizeObserver | null = null;

  constructor(canvas: HTMLCanvasElement, callbacks: VillageCallbacks) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not initialize 2D context for WinterVillageCanvas');
    this.ctx = ctx;

    this.bufferCanvas = document.createElement('canvas');
    this.bufferCtx = this.bufferCanvas.getContext('2d')!;
    this.callbacks = callbacks;

    this.handleClick = this.handleClick.bind(this);
    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.handleKeyUp = this.handleKeyUp.bind(this);
    this.loop = this.loop.bind(this);

    this.canvas.addEventListener('click', this.handleClick);
    this.canvas.addEventListener('keydown', this.handleKeyDown);
    this.canvas.addEventListener('keyup', this.handleKeyUp);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.canvas);
    }
    this.resize();
    this.rafId = requestAnimationFrame(this.loop);
  }

  public setState(
    seed: number,
    participants: PublicParticipant[],
    selectedId: number | null,
    snowEnabled: boolean,
  ): void {
    const seedChanged = this.seed !== seed;
    const countChanged = this.participants.length !== participants.length;
    this.seed = seed;
    this.participants = participants;
    this.selectedId = selectedId;
    this.snowEnabled = snowEnabled;

    if (seedChanged || this.cottages.length === 0) {
      this.rebuildWorld();
      this.syncVillagers(true);
    } else if (countChanged) {
      this.syncVillagers(false);
    } else {
      const map = new Map(participants.map((p) => [p.id, p]));
      for (const v of this.villagers) {
        const updated = map.get(v.participant.id);
        if (updated) v.participant = updated;
      }
      if (this.villagers.length !== participants.length) {
        this.syncVillagers(false);
      }
    }
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver?.disconnect();
    this.canvas.removeEventListener('click', this.handleClick);
    this.canvas.removeEventListener('keydown', this.handleKeyDown);
    this.canvas.removeEventListener('keyup', this.handleKeyUp);
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(320, Math.floor(rect.width || 680));
    const cssH = Math.max(220, Math.floor(rect.height || 290));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.canvas.width = Math.floor(cssW * dpr);
    this.canvas.height = Math.floor(cssH * dpr);

    const nextLW = Math.max(190, Math.floor(cssW / PIXEL_SCALE));
    const nextLH = Math.max(84, Math.floor(cssH / PIXEL_SCALE));

    if (nextLW !== this.logicalW || nextLH !== this.logicalH) {
      this.logicalW = nextLW;
      this.logicalH = nextLH;
      this.bufferCanvas.width = this.logicalW;
      this.bufferCanvas.height = this.logicalH;
      this.rebuildWorld();
      this.syncVillagers(true);
    }
  }

  private rebuildWorld(): void {
    const rng = mulberry32(this.seed);
    const w = this.logicalW;
    const h = this.logicalH;
    this.horizonY = Math.round(h * 0.27);

    // 1. Stepped-pixel evergreen ridge along top horizon
    this.ridgeColumns = [];
    this.ridgeLights = [];
    const colW = 3;
    const peak1 = w * (0.28 + rng() * 0.1);
    const peak2 = w * (0.72 + (rng() - 0.5) * 0.1);

    for (let x = 0; x < w; x += colW) {
      const d1 = Math.abs(x - peak1) / (w * 0.28);
      const d2 = Math.abs(x - peak2) / (w * 0.32);
      const elev = Math.max(
        Math.max(0, 1 - d1 * d1) * 16,
        Math.max(0, 1 - d2 * d2) * 19,
        4,
      );
      const jitter = Math.floor((Math.sin(x * 0.21) + rng()) * 2);
      const topY = Math.max(3, Math.round(this.horizonY - elev - jitter));
      const tone = (x / colW) % 2 === 0 ? '#1B3A2B' : '#142D21';
      this.ridgeColumns.push({ x, topY, tone, snowCap: rng() > 0.35 });

      if (this.horizonY - topY > 6 && rng() > 0.45) {
        const ly = topY + 2 + Math.floor(rng() * Math.max(2, this.horizonY - topY - 4));
        const r = rng();
        this.ridgeLights.push({
          x: x + 1,
          y: ly,
          color: r > 0.8 ? '#C8293B' : r > 0.45 ? '#E5B23A' : '#FAF9F5',
          phase: Math.floor(rng() * 60),
        });
      }
    }

    // 2. Orthogonal packed-snow lanes in the clearing below horizon
    const upperLaneY = Math.round(h * 0.43);
    const lowerLaneY = Math.round(h * 0.69);
    const leftLaneX = Math.round(w * (0.25 + rng() * 0.04));
    const midLaneX = Math.round(w * 0.5);
    const rightLaneX = Math.round(w * (0.75 - rng() * 0.04));

    this.roads = [
      { x1: Math.round(w * 0.1), y1: upperLaneY, x2: Math.round(w * 0.88), y2: upperLaneY },
      { x1: Math.round(w * 0.16), y1: lowerLaneY, x2: Math.round(w * 0.84), y2: lowerLaneY },
      { x1: leftLaneX, y1: upperLaneY, x2: leftLaneX, y2: Math.round(h * 0.84) },
      { x1: midLaneX, y1: Math.round(h * 0.33), x2: midLaneX, y2: lowerLaneY },
      { x1: rightLaneX, y1: upperLaneY, x2: rightLaneX, y2: Math.round(h * 0.82) },
    ];

    this.waypoints = [];
    for (const seg of this.roads) {
      const steps = 4;
      for (let i = 0; i <= steps; i++) {
        this.waypoints.push({
          x: Math.round(seg.x1 + ((seg.x2 - seg.x1) * i) / steps),
          y: Math.round(seg.y1 + ((seg.y2 - seg.y1) * i) / steps),
        });
      }
    }

    this.yuleTree = {
      x: midLaneX + (rng() > 0.5 ? 11 : -11),
      y: Math.round((upperLaneY + lowerLaneY) / 2) + 2,
    };

    // 4 cozy cottages
    this.cottages = [
      {
        label: 'post',
        x: leftLaneX - 22,
        y: lowerLaneY - 19,
        w: 18,
        h: 13,
        hasWreath: true,
        chimneyX: leftLaneX - 8,
        chimneyY: lowerLaneY - 22,
      },
      {
        label: 'bakery',
        x: midLaneX - 22,
        y: upperLaneY - 17,
        w: 20,
        h: 13,
        chimneyX: midLaneX - 17,
        chimneyY: upperLaneY - 20,
      },
      {
        label: 'hearth',
        x: rightLaneX - 4,
        y: upperLaneY + 5,
        w: 20,
        h: 13,
        hasWreath: true,
        chimneyX: rightLaneX + 11,
        chimneyY: upperLaneY + 2,
      },
      {
        label: 'craft',
        x: leftLaneX + 9,
        y: upperLaneY - 16,
        w: 17,
        h: 12,
        chimneyX: leftLaneX + 21,
        chimneyY: upperLaneY - 19,
      },
    ];

    // Delicate frost ground flecks
    this.groundTufts = [];
    const tuftCount = Math.floor((w * (h - this.horizonY)) / 30);
    const tones = ['#E2DED4', '#D7D3C9', '#F6F4EE'];
    for (let i = 0; i < tuftCount; i++) {
      this.groundTufts.push({
        x: Math.floor(rng() * w),
        y: this.horizonY + 2 + Math.floor(rng() * (h - this.horizonY - 4)),
        tone: tones[Math.floor(rng() * tones.length)],
      });
    }

    // Scattered snow pines
    this.trees = [];
    let tries = 0;
    while (this.trees.length < 24 && tries < 220) {
      tries++;
      const tx = 8 + Math.floor(rng() * (w - 16));
      const ty = this.horizonY + 8 + Math.floor(rng() * (h - this.horizonY - 14));
      if (this.nearRoadOrBuilding(tx, ty, 11)) continue;
      this.trees.push({ x: tx, y: ty, scale: rng() > 0.7 ? 2 : 1 });
    }
    this.trees.sort((a, b) => a.y - b.y);

    this.snow = Array.from({ length: 48 }, () => ({
      x: rng() * w,
      y: rng() * h,
      speed: 0.13 + rng() * 0.18,
      sway: rng() * Math.PI * 2,
    }));

    this.visitor.x = midLaneX;
    this.visitor.y = lowerLaneY;
    this.visitor.targetX = midLaneX;
    this.visitor.targetY = lowerLaneY;
  }

  private nearRoadOrBuilding(x: number, y: number, pad: number): boolean {
    for (const seg of this.roads) {
      const minX = Math.min(seg.x1, seg.x2) - pad;
      const maxX = Math.max(seg.x1, seg.x2) + pad;
      const minY = Math.min(seg.y1, seg.y2) - pad;
      const maxY = Math.max(seg.y1, seg.y2) + pad;
      if (x >= minX && x <= maxX && y >= minY && y <= maxY) return true;
    }
    for (const c of this.cottages) {
      if (x >= c.x - 10 && x <= c.x + c.w + 10 && y >= c.y - 10 && y <= c.y + c.h + 10) {
        return true;
      }
    }
    if (Math.abs(x - this.yuleTree.x) < 14 && Math.abs(y - this.yuleTree.y) < 14) return true;
    return false;
  }

  private syncVillagers(resetPositions: boolean): void {
    const existing = new Map(this.villagers.map((v) => [v.participant.id, v]));
    const rng = mulberry32(this.seed + 53);
    const wps = this.waypoints.length ? this.waypoints : [{ x: 100, y: 56 }];

    this.villagers = this.participants.map((p, idx) => {
      const prev = !resetPositions ? existing.get(p.id) : undefined;
      if (prev) {
        prev.participant = p;
        return prev;
      }
      const startWp = wps[(idx * 3 + Math.floor(rng() * wps.length)) % wps.length];
      const nextWp = wps[(idx * 5 + 2) % wps.length];
      return {
        participant: p,
        x: startWp.x + (idx % 3) - 1,
        y: startWp.y,
        targetX: nextWp.x,
        targetY: nextWp.y,
        waitTicks: 18 + Math.floor(rng() * 55),
        stepPhase: rng() * 10,
        bubbleText: null,
        bubbleTimer: 0,
      };
    });
  }

  private handleClick(evt: MouseEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    const lx = ((evt.clientX - rect.left) / rect.width) * this.logicalW;
    const ly = ((evt.clientY - rect.top) / rect.height) * this.logicalH;

    let hitVillager: VillagerEntity | null = null;
    let bestDist = 11;
    for (const v of this.villagers) {
      const dist = Math.hypot(lx - v.x, ly - (v.y - 4));
      if (dist < bestDist) {
        bestDist = dist;
        hitVillager = v;
      }
    }

    if (hitVillager) {
      hitVillager.bubbleText = `${hitVillager.participant.name}`;
      hitVillager.bubbleTimer = 140;
      this.callbacks.onSelectParticipant(hitVillager.participant.id);
      return;
    }

    this.visitor.targetX = Math.max(8, Math.min(this.logicalW - 8, lx));
    this.visitor.targetY = Math.max(this.horizonY + 6, Math.min(this.logicalH - 8, ly));
    this.visitor.active = true;
  }

  private handleKeyDown(evt: KeyboardEvent): void {
    if (
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'w', 'a', 's', 'd', 'W', 'A', 'S', 'D'].includes(
        evt.key,
      )
    ) {
      evt.preventDefault();
      this.keysDown.add(evt.key.toLowerCase());
      this.visitor.active = true;
    }
  }

  private handleKeyUp(evt: KeyboardEvent): void {
    this.keysDown.delete(evt.key.toLowerCase());
  }

  private update(): void {
    this.tick++;

    let dx = 0;
    let dy = 0;
    if (this.keysDown.has('arrowleft') || this.keysDown.has('a')) dx -= 0.7;
    if (this.keysDown.has('arrowright') || this.keysDown.has('d')) dx += 0.7;
    if (this.keysDown.has('arrowup') || this.keysDown.has('w')) dy -= 0.7;
    if (this.keysDown.has('arrowdown') || this.keysDown.has('s')) dy += 0.7;
    if (dx !== 0 || dy !== 0) {
      this.visitor.x = Math.max(8, Math.min(this.logicalW - 8, this.visitor.x + dx));
      this.visitor.y = Math.max(this.horizonY + 6, Math.min(this.logicalH - 8, this.visitor.y + dy));
      this.visitor.targetX = this.visitor.x;
      this.visitor.targetY = this.visitor.y;
    } else if (this.visitor.active) {
      const vx = this.visitor.targetX - this.visitor.x;
      const vy = this.visitor.targetY - this.visitor.y;
      const dist = Math.hypot(vx, vy);
      if (dist > 0.6) {
        this.visitor.x += (vx / dist) * 0.55;
        this.visitor.y += (vy / dist) * 0.55;
      }
    }

    for (let i = 0; i < this.villagers.length; i++) {
      const v = this.villagers[i];
      if (v.bubbleTimer > 0) {
        v.bubbleTimer--;
        if (v.bubbleTimer === 0) v.bubbleText = null;
      }

      if (v.waitTicks > 0) {
        v.waitTicks--;
        continue;
      }

      const ddx = v.targetX - v.x;
      const ddy = v.targetY - v.y;
      const dist = Math.hypot(ddx, ddy);

      if (dist < 0.8) {
        v.waitTicks = 45 + ((this.tick + i * 19) % 70);
        if (this.waypoints.length > 0) {
          const nextIdx = (this.tick * 7 + i * 11 + v.participant.avatar_seed) % this.waypoints.length;
          v.targetX = this.waypoints[nextIdx].x;
          v.targetY = this.waypoints[nextIdx].y;
        }
        if ((this.tick + i * 23) % 19 === 0 && !v.bubbleText) {
          v.bubbleText = SEASONAL_QUIPS[(this.tick + i) % SEASONAL_QUIPS.length];
          v.bubbleTimer = 95;
        }
      } else {
        v.x += (ddx / dist) * 0.22;
        v.y += (ddy / dist) * 0.22;
        v.stepPhase += 0.2;
      }

      if (this.visitor.active && Math.hypot(this.visitor.x - v.x, this.visitor.y - v.y) < 7) {
        if (!v.bubbleText) {
          v.bubbleText = `Hi! I'm ${v.participant.name}`;
          v.bubbleTimer = 110;
        }
      }
    }

    if (this.tick % 16 === 0 && this.cottages.length > 0) {
      const c = this.cottages[(this.tick / 16) % this.cottages.length];
      this.smoke.push({
        x: c.chimneyX,
        y: c.chimneyY,
        age: 0,
        maxAge: 48,
        drift: ((this.tick % 3) - 1) * 0.04,
      });
    }
    this.smoke = this.smoke.filter((p) => {
      p.age++;
      p.y -= 0.14;
      p.x += 0.04 + p.drift;
      return p.age < p.maxAge;
    });

    if (this.snowEnabled) {
      for (const f of this.snow) {
        f.y += f.speed;
        f.x += Math.sin(this.tick * 0.03 + f.sway) * 0.08;
        if (f.y >= this.logicalH) {
          f.y = 0;
          f.x = (f.x + 37) % this.logicalW;
        }
      }
    }
  }

  private render(): void {
    const b = this.bufferCtx;
    const w = this.logicalW;
    const h = this.logicalH;

    // 1. Soft wintry sky above horizon
    b.fillStyle = '#E5E3DA';
    b.fillRect(0, 0, w, this.horizonY);

    // Subtle stepped evergreen treeline horizon
    for (const col of this.ridgeColumns) {
      b.fillStyle = col.tone;
      b.fillRect(col.x, col.topY, 3, this.horizonY - col.topY);
      if (col.snowCap) {
        b.fillStyle = '#F4F2EA';
        b.fillRect(col.x, col.topY, 3, 1);
      }
    }

    // Horizon twinkling lights proportional to wrapped gifts
    const readyCount = this.participants.filter(
      (p) => p.gift_status === 'wrapped' || p.gift_status === 'under_tree',
    ).length;
    const ratio = this.participants.length > 0 ? readyCount / this.participants.length : 0.5;
    const activeLightLimit = Math.max(4, Math.ceil(this.ridgeLights.length * Math.max(0.25, ratio)));
    for (let i = 0; i < activeLightLimit && i < this.ridgeLights.length; i++) {
      const l = this.ridgeLights[i];
      const glow = ((this.tick + l.phase) % 70) < 55;
      if (glow) {
        b.fillStyle = l.color;
        b.fillRect(l.x, l.y, 1, 1);
      }
    }

    // 2. Snowy village ground below horizon
    b.fillStyle = '#EFECE4';
    b.fillRect(0, this.horizonY, w, h - this.horizonY);

    for (const t of this.groundTufts) {
      b.fillStyle = t.tone;
      b.fillRect(t.x, t.y, 1, 1);
    }

    // 3. Packed-snow lanes
    for (const seg of this.roads) {
      const x = Math.min(seg.x1, seg.x2) - 4;
      const y = Math.min(seg.y1, seg.y2) - 4;
      const rw = Math.abs(seg.x2 - seg.x1) + 8;
      const rh = Math.abs(seg.y2 - seg.y1) + 8;
      b.fillStyle = '#C9C5BB';
      b.fillRect(x, y, rw, rh);
      b.fillStyle = '#DFDCD2';
      b.fillRect(x + 1, y + 1, rw - 2, rh - 2);
      b.fillStyle = '#E8E5DC';
      b.fillRect(x + 2, y + 2, rw - 4, rh - 4);
    }

    // 4. Pine trees, central Christmas spruce + under-tree parcels, cottages
    for (const tree of this.trees) {
      this.drawPineTree(b, tree.x, tree.y, tree.scale);
    }

    this.drawYuleSpruce(b, this.yuleTree.x, this.yuleTree.y);

    for (const cottage of this.cottages) {
      this.drawCottage(b, cottage);
    }

    for (const p of this.smoke) {
      b.fillStyle = p.age < 24 ? '#B7B6AE' : '#D1CFC7';
      b.fillRect(Math.round(p.x), Math.round(p.y), 1, 1);
    }

    // 5. Villagers & visitor
    const sorted = [...this.villagers].sort((a, b2) => a.y - b2.y);
    for (const v of sorted) {
      this.drawVillager(b, v);
    }
    if (this.visitor.active) {
      this.drawVisitorScout(b, Math.round(this.visitor.x), Math.round(this.visitor.y));
    }

    // Subtle cottage labels
    for (const cottage of this.cottages) {
      this.drawPixelPlate(b, cottage.x + Math.floor(cottage.w / 2), cottage.y - 4, cottage.label);
    }

    for (const v of sorted) {
      const isSelected = v.participant.id === this.selectedId;
      if (isSelected) {
        this.drawPixelPlate(b, Math.round(v.x), Math.round(v.y) - 14, v.participant.name.toLowerCase(), true);
      }
      if (v.bubbleText) {
        this.drawBubble(b, Math.round(v.x), Math.round(v.y) - (isSelected ? 23 : 14), v.bubbleText);
      }
    }

    if (this.snowEnabled) {
      b.fillStyle = '#FAF9F5';
      for (const f of this.snow) {
        b.fillRect(Math.round(f.x), Math.round(f.y), 1, 1);
      }
    }

    this.ctx.imageSmoothingEnabled = false;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.drawImage(this.bufferCanvas, 0, 0, this.canvas.width, this.canvas.height);
  }

  private drawPineTree(b: CanvasRenderingContext2D, cx: number, cy: number, scale: number): void {
    b.fillStyle = '#53473C';
    b.fillRect(cx - 1, cy - 2, 2, 2);
    const tiers = scale > 1 ? 4 : 3;
    for (let t = 0; t < tiers; t++) {
      const halfW = 2 + t * 2;
      const topY = cy - 4 - (tiers - t) * 3;
      b.fillStyle = t % 2 === 0 ? '#244134' : '#315243';
      b.fillRect(cx - halfW, topY, halfW * 2, 3);
      b.fillStyle = '#F5F4EE';
      b.fillRect(cx - halfW + 1, topY, Math.max(1, halfW - 1), 1);
    }
    b.fillStyle = '#244134';
    b.fillRect(cx - 1, cy - 4 - tiers * 3 - 1, 2, 2);
  }

  private drawYuleSpruce(b: CanvasRenderingContext2D, cx: number, cy: number): void {
    b.fillStyle = '#CFCCC2';
    b.fillRect(cx - 7, cy, 14, 2);
    b.fillStyle = '#594232';
    b.fillRect(cx - 1, cy - 3, 2, 3);

    const rows = [2, 4, 6, 8, 10];
    rows.forEach((halfW, idx) => {
      const y = cy - 16 + idx * 3;
      b.fillStyle = idx % 2 === 0 ? '#184A32' : '#124B34';
      b.fillRect(cx - halfW / 2 - 1, y, halfW + 2, 3);
      b.fillStyle = '#F2F3EE';
      b.fillRect(cx - halfW / 2, y, 2, 1);
    });

    b.fillStyle = '#E5B23A';
    b.fillRect(cx - 1, cy - 18, 2, 2);

    const phase = Math.floor(this.tick / 28) % 2;
    b.fillStyle = phase === 0 ? '#C8293B' : '#E5B23A';
    b.fillRect(cx - 2, cy - 11, 1, 1);
    b.fillRect(cx + 2, cy - 8, 1, 1);
    b.fillStyle = phase === 0 ? '#E5B23A' : '#C8293B';
    b.fillRect(cx + 1, cy - 13, 1, 1);
    b.fillRect(cx - 3, cy - 6, 1, 1);

    // Tiny wrapped gift parcels placed under the tree
    const underTree = this.participants.filter((p) => p.gift_status === 'under_tree').length;
    const giftOffsets = [-5, 3, -2, 6, -7];
    for (let i = 0; i < Math.min(underTree, giftOffsets.length); i++) {
      const gx = cx + giftOffsets[i];
      const gy = cy - 1;
      b.fillStyle = i % 2 === 0 ? '#FAF9F5' : '#E5B23A';
      b.fillRect(gx, gy, 3, 2);
      b.fillStyle = '#C8293B';
      b.fillRect(gx + 1, gy, 1, 2);
    }
  }

  private drawCottage(b: CanvasRenderingContext2D, c: Cottage): void {
    b.fillStyle = '#CFCCC2';
    b.fillRect(c.x + 1, c.y + c.h, c.w, 2);

    b.fillStyle = '#3B423E';
    b.fillRect(c.chimneyX, c.chimneyY, 2, 4);

    b.fillStyle = '#2B3531';
    b.fillRect(c.x - 1, c.y, c.w + 2, 5);
    b.fillStyle = '#F6F5F0';
    b.fillRect(c.x, c.y, c.w, 2);

    b.fillStyle = '#DEDAD0';
    b.fillRect(c.x, c.y + 5, c.w, c.h - 5);
    b.fillStyle = '#99958B';
    b.fillRect(c.x, c.y + 5, 1, c.h - 5);
    b.fillRect(c.x + c.w - 1, c.y + 5, 1, c.h - 5);
    b.fillRect(c.x, c.y + c.h - 1, c.w, 1);

    const doorX = c.x + Math.floor(c.w / 2) - 2;
    b.fillStyle = '#3B342E';
    b.fillRect(doorX, c.y + c.h - 5, 4, 5);

    b.fillStyle = '#E5B23A';
    b.fillRect(c.x + 3, c.y + 7, 2, 2);
    if (c.w >= 18) {
      b.fillRect(c.x + c.w - 5, c.y + 7, 2, 2);
    }

    if (c.hasWreath) {
      b.fillStyle = '#124B34';
      b.fillRect(doorX + 1, c.y + c.h - 7, 2, 2);
      b.fillStyle = '#C8293B';
      b.fillRect(doorX + 1, c.y + c.h - 7, 1, 1);
    }
  }

  private drawVillager(b: CanvasRenderingContext2D, v: VillagerEntity): void {
    const px = Math.round(v.x);
    const py = Math.round(v.y);
    const seed = v.participant.avatar_seed;
    const coat = COAT_PALETTE[Math.abs(seed) % COAT_PALETTE.length];
    const skin = SKIN_PALETTE[Math.abs(seed >> 2) % SKIN_PALETTE.length];
    const scarf = SCARF_HEX[v.participant.scarf_color] ?? SCARF_HEX.holly;
    const step = v.waitTicks === 0 && Math.sin(v.stepPhase) > 0 ? 1 : 0;

    if (v.participant.id === this.selectedId) {
      b.fillStyle = '#124B34';
      b.fillRect(px - 4, py + 1, 8, 1);
    } else {
      b.fillStyle = '#CCC8BE';
      b.fillRect(px - 2, py + 1, 4, 1);
    }

    b.fillStyle = '#18221D';
    b.fillRect(px - 2, py - 1 - step, 1, 2);
    b.fillRect(px + 1, py - 1 - (1 - step), 1, 2);

    b.fillStyle = coat;
    b.fillRect(px - 2, py - 4, 4, 3);

    b.fillStyle = scarf;
    b.fillRect(px - 2, py - 5, 4, 1);
    b.fillRect(px + 1, py - 4, 1, 2);

    b.fillStyle = skin;
    b.fillRect(px - 2, py - 7, 4, 2);
    b.fillStyle = '#18221D';
    b.fillRect(px - 1, py - 6, 1, 1);
    b.fillRect(px + 1, py - 6, 1, 1);

    b.fillStyle = scarf;
    b.fillRect(px - 2, py - 9, 4, 2);
    b.fillStyle = '#FAF9F5';
    b.fillRect(px - 1, py - 10, 2, 1);

    if (v.participant.gift_status !== 'plotting') {
      b.fillStyle = v.participant.gift_status === 'under_tree' ? '#FAF9F5' : '#E5B23A';
      b.fillRect(px + 2, py - 4, 3, 3);
      b.fillStyle = '#C8293B';
      b.fillRect(px + 3, py - 4, 1, 3);
      b.fillRect(px + 2, py - 3, 3, 1);
    }
  }

  private drawVisitorScout(b: CanvasRenderingContext2D, px: number, py: number): void {
    b.fillStyle = '#124B34';
    b.fillRect(px - 3, py + 1, 6, 1);
    b.fillStyle = '#1B2F27';
    b.fillRect(px - 2, py - 6, 4, 6);
    b.fillStyle = '#E5B23A';
    b.fillRect(px - 3, py - 4, 1, 2);
    b.fillStyle = '#FAF9F5';
    b.fillRect(px - 1, py - 7, 2, 1);
  }

  private drawPixelPlate(
    b: CanvasRenderingContext2D,
    cx: number,
    y: number,
    text: string,
    spruce = false,
  ): void {
    b.font = 'bold 5px monospace';
    const padX = 2;
    const tw = Math.ceil(b.measureText(text).width);
    const boxW = tw + padX * 2;
    const left = Math.max(2, Math.min(this.logicalW - boxW - 2, cx - Math.floor(boxW / 2)));

    b.fillStyle = spruce ? '#124B34' : 'rgba(34, 42, 37, 0.85)';
    b.fillRect(left, y - 5, boxW, 7);
    b.fillStyle = '#FAF9F5';
    b.fillText(text, left + padX, y + 0.5);
  }

  private drawBubble(b: CanvasRenderingContext2D, cx: number, y: number, text: string): void {
    b.font = '5px monospace';
    const tw = Math.ceil(b.measureText(text).width);
    const boxW = tw + 6;
    const left = Math.max(2, Math.min(this.logicalW - boxW - 2, cx - Math.floor(boxW / 2)));
    const top = Math.max(2, y - 7);

    b.fillStyle = '#242A26';
    b.fillRect(left - 1, top - 1, boxW + 2, 9);
    b.fillStyle = '#FAF9F5';
    b.fillRect(left, top, boxW, 7);
    b.fillStyle = '#18221D';
    b.fillText(text, left + 3, top + 5.5);
  }

  private loop(): void {
    if (this.destroyed) return;
    this.update();
    this.render();
    this.rafId = requestAnimationFrame(this.loop);
  }
}
