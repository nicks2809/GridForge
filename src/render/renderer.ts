import { BELT_SPEED, BUILDINGS, ITEMS, RESOURCE_BY_CODE } from '../sim/registry';
import type { SimulationEngine } from '../sim/engine';
import type { BuildingEntity, BuildingKind, Direction, ItemId } from '../sim/types';
import type { InteractionState } from '../input/controller';
import type { Camera } from './camera';

const COLORS = {
  bg: '#0d1015',
  ground: '#1a1f27',
  groundAlt: '#1c222b',
  grid: 'rgba(255,255,255,0.045)',
  border: '#3a4454',
  iron: '#3e4f63',
  ironPebble: '#7d93ab',
  copper: '#5a3b28',
  copperPebble: '#c9783f',
  coal: '#22242a',
  coalPebble: '#4b4f58',
  beltBase: '#2b2f36',
  beltEdge: '#4a515c',
  beltChevron: '#d6b13a',
  splitter: '#3b6a8f',
  miner: '#6b5b3e',
  minerTop: '#a8925f',
  furnace: '#5b3a33',
  furnaceGlow: '#ff8a3a',
  assembler: '#34506b',
  assemblerGear: '#9fc1de',
  hub: '#1f5e57',
  hubEdge: '#4fd1c0',
  arrow: 'rgba(255,255,255,0.75)',
  select: '#ffd447',
  ghostOk: 'rgba(80,220,120,0.35)',
  ghostBad: 'rgba(240,70,70,0.4)',
  remove: 'rgba(240,70,70,0.55)',
  idle: 'rgba(0,0,0,0.25)',
} as const;

const RESOURCE_COLORS: readonly (readonly [string, string] | null)[] = [
  null,
  [COLORS.iron, COLORS.ironPebble],
  [COLORS.copper, COLORS.copperPebble],
  [COLORS.coal, COLORS.coalPebble],
];

const HALF_PI = Math.PI / 2;

/** 정수 해시(타일별 결정론적 장식 배치용, 할당 없음) */
function hash2(x: number, y: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Canvas2D 절차적 렌더러.
 * 월드 좌표(타일 단위)로 setTransform 후 그리며, 프레임 루프 내 객체 할당을 피한다.
 */
export class Renderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly ro: ResizeObserver;
  private dpr = 1;
  private cssW = 1;
  private cssH = 1;
  private disposed = false;
  /** 라벨 폰트 문자열 캐시(프레임마다 문자열 생성 방지) */
  private labelFontPx = 0;
  private labelFont = '';

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: Camera,
  ) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas2D context unavailable');
    this.ctx = ctx;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();
  }

  resize(): void {
    if (this.disposed) return;
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.cssW = Math.max(1, rect.width);
    this.cssH = Math.max(1, rect.height);
    this.canvas.width = Math.round(this.cssW * this.dpr);
    this.canvas.height = Math.round(this.cssH * this.dpr);
    this.camera.setViewport(this.cssW, this.cssH);
  }

  dispose(): void {
    this.disposed = true;
    this.ro.disconnect();
  }

  render(engine: SimulationEngine, alpha: number, ui: InteractionState): void {
    if (this.disposed) return;
    const ctx = this.ctx;
    const cam = this.camera;
    const world = engine.world;
    const s = cam.scale;
    const dpr = this.dpr;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    // 월드 좌표계(1 단위 = 1 타일)
    const ox = this.cssW / 2 - cam.x * s;
    const oy = this.cssH / 2 - cam.y * s;
    ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * ox, dpr * oy);

    const x0 = Math.max(0, Math.floor(cam.x - this.cssW / 2 / s) - 1);
    const y0 = Math.max(0, Math.floor(cam.y - this.cssH / 2 / s) - 1);
    const x1 = Math.min(world.width - 1, Math.ceil(cam.x + this.cssW / 2 / s) + 1);
    const y1 = Math.min(world.height - 1, Math.ceil(cam.y + this.cssH / 2 / s) + 1);
    const px = 1 / s; // 1 CSS 픽셀(월드 단위)

    // 지면
    ctx.fillStyle = COLORS.ground;
    ctx.fillRect(0, 0, world.width, world.height);

    // 자원 타일
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const code = world.resources[y * world.width + x] ?? 0;
        const pal = RESOURCE_COLORS[code];
        if (!pal) continue;
        ctx.fillStyle = pal[0];
        ctx.fillRect(x, y, 1, 1);
        const h = hash2(x, y);
        ctx.fillStyle = pal[1];
        for (let k = 0; k < 3; k++) {
          const hx = ((h >>> (k * 8)) & 0xff) / 255;
          const hy = ((h >>> (k * 8 + 4)) & 0xff) / 255;
          const r = 0.07 + ((h >>> (k * 5)) & 3) * 0.025;
          ctx.beginPath();
          ctx.arc(x + 0.18 + hx * 0.64, y + 0.18 + hy * 0.64, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // 격자
    if (s >= 12) {
      ctx.strokeStyle = COLORS.grid;
      ctx.lineWidth = px;
      ctx.beginPath();
      for (let x = x0; x <= x1 + 1; x++) {
        ctx.moveTo(x, y0);
        ctx.lineTo(x, y1 + 1);
      }
      for (let y = y0; y <= y1 + 1; y++) {
        ctx.moveTo(x0, y);
        ctx.lineTo(x1 + 1, y);
      }
      ctx.stroke();
    }
    ctx.strokeStyle = COLORS.border;
    ctx.lineWidth = 2 * px;
    ctx.strokeRect(0, 0, world.width, world.height);

    // 건물
    const t = world.tick + alpha;
    const list = world.buildingList;
    for (let i = 0; i < list.length; i++) {
      const b = list[i]!;
      const spec = BUILDINGS[b.kind];
      if (b.x + spec.width < x0 || b.x > x1 || b.y + spec.height < y0 || b.y > y1) continue;
      this.drawBuilding(b, t, px);
    }

    // 운송 중 아이템(보간)
    for (let i = 0; i < list.length; i++) {
      const b = list[i]!;
      if (b.item === null || (b.kind !== 'belt' && b.kind !== 'splitter')) continue;
      if (b.x < x0 || b.x > x1 || b.y < y0 || b.y > y1) continue;
      const p = b.progress < 1 ? Math.min(1, b.progress + BELT_SPEED * alpha) : 1;
      const off = p - 0.5;
      const cx = b.x + 0.5 + (b.dir === 1 ? off : b.dir === 3 ? -off : 0);
      const cy = b.y + 0.5 + (b.dir === 2 ? off : b.dir === 0 ? -off : 0);
      this.drawItem(b.item, cx, cy, 0.2, px);
    }

    // 선택 강조
    if (ui.selectedId !== null) {
      const sel = world.buildings.get(ui.selectedId);
      if (sel) {
        const sp = BUILDINGS[sel.kind];
        ctx.strokeStyle = COLORS.select;
        ctx.lineWidth = 2.5 * px;
        ctx.strokeRect(sel.x + 0.04, sel.y + 0.04, sp.width - 0.08, sp.height - 0.08);
      }
    }

    // 배치 고스트 / 철거 표시
    if (ui.hoverInside) {
      const hx = ui.hoverX;
      const hy = ui.hoverY;
      if (ui.tool === 'remove') {
        const target = engine.getBuildingAt(hx, hy);
        if (target && BUILDINGS[target.kind].removable) {
          ctx.fillStyle = COLORS.remove;
          ctx.fillRect(target.x, target.y, BUILDINGS[target.kind].width, BUILDINGS[target.kind].height);
        }
        this.drawCross(hx, hy, px);
      } else if (ui.tool !== null) {
        const ok = engine.canPlace(ui.tool, hx, hy).ok;
        ctx.globalAlpha = 0.6;
        this.drawShape(ui.tool, hx, hy, ui.dir, t, false, px);
        ctx.globalAlpha = 1;
        ctx.fillStyle = ok ? COLORS.ghostOk : COLORS.ghostBad;
        ctx.fillRect(hx, hy, 1, 1);
        this.drawArrow(hx, hy, ui.dir, px);
      } else {
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.lineWidth = 1.5 * px;
        ctx.strokeRect(hx + 0.03, hy + 0.03, 0.94, 0.94);
      }
    }

    // 화면 공간 라벨
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const hub = world.buildings.get(world.hubId);
    if (hub && s >= 14) {
      const fontPx = Math.round(Math.min(18, s * 0.42));
      if (fontPx !== this.labelFontPx) {
        this.labelFontPx = fontPx;
        this.labelFont = `600 ${fontPx}px system-ui, sans-serif`;
      }
      ctx.fillStyle = '#d9fff9';
      ctx.font = this.labelFont;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('HUB', ox + (hub.x + 1) * s, oy + (hub.y + 1) * s);
    }
  }

  private drawBuilding(b: BuildingEntity, t: number, px: number): void {
    this.drawShape(b.kind, b.x, b.y, b.dir, t, b.active, px);
    if (b.kind === 'miner' || b.kind === 'furnace' || b.kind === 'assembler') {
      this.drawArrow(b.x, b.y, b.dir, px);
      if (!b.active) {
        this.ctx.fillStyle = COLORS.idle;
        this.ctx.fillRect(b.x + 0.08, b.y + 0.08, 0.84, 0.84);
      }
    }
  }

  /** 건물 형태(실제 건물 및 배치 고스트 공용) */
  private drawShape(kind: BuildingKind, x: number, y: number, dir: Direction, t: number, active: boolean, px: number): void {
    const ctx = this.ctx;
    switch (kind) {
      case 'belt': {
        ctx.fillStyle = COLORS.beltBase;
        ctx.fillRect(x + 0.06, y + 0.06, 0.88, 0.88);
        ctx.save();
        ctx.translate(x + 0.5, y + 0.5);
        ctx.rotate(dir * HALF_PI);
        ctx.fillStyle = COLORS.beltEdge;
        ctx.fillRect(-0.44, -0.5, 0.08, 1);
        ctx.fillRect(0.36, -0.5, 0.08, 1);
        // 진행 방향(로컬 -y)으로 흐르는 쉐브론(타일 영역으로 클리핑)
        const phase = (t * BELT_SPEED) % 0.5;
        ctx.beginPath();
        ctx.rect(-0.44, -0.44, 0.88, 0.88);
        ctx.clip();
        ctx.strokeStyle = COLORS.beltChevron;
        ctx.lineWidth = Math.max(px * 1.5, 0.06);
        ctx.globalAlpha *= 0.55;
        ctx.beginPath();
        for (let k = 0; k < 3; k++) {
          const yy = 0.75 - k * 0.5 - phase;
          ctx.moveTo(-0.2, yy + 0.1);
          ctx.lineTo(0, yy - 0.06);
          ctx.lineTo(0.2, yy + 0.1);
        }
        ctx.stroke();
        ctx.restore();
        break;
      }
      case 'splitter': {
        ctx.fillStyle = COLORS.beltBase;
        ctx.fillRect(x + 0.06, y + 0.06, 0.88, 0.88);
        ctx.save();
        ctx.translate(x + 0.5, y + 0.5);
        ctx.rotate(dir * HALF_PI);
        ctx.fillStyle = COLORS.splitter;
        ctx.fillRect(-0.32, -0.32, 0.64, 0.64);
        ctx.strokeStyle = COLORS.arrow;
        ctx.lineWidth = Math.max(px * 1.5, 0.06);
        ctx.beginPath();
        // 후면 입력 → 좌/우 출력 화살표
        ctx.moveTo(0, 0.3);
        ctx.lineTo(0, 0);
        ctx.moveTo(-0.3, 0);
        ctx.lineTo(0.3, 0);
        ctx.moveTo(-0.2, -0.08);
        ctx.lineTo(-0.3, 0);
        ctx.lineTo(-0.2, 0.08);
        ctx.moveTo(0.2, -0.08);
        ctx.lineTo(0.3, 0);
        ctx.lineTo(0.2, 0.08);
        ctx.stroke();
        ctx.restore();
        break;
      }
      case 'miner': {
        ctx.fillStyle = COLORS.miner;
        ctx.fillRect(x + 0.08, y + 0.08, 0.84, 0.84);
        ctx.save();
        ctx.translate(x + 0.5, y + 0.5);
        ctx.rotate(active ? t * 0.35 : 0);
        ctx.strokeStyle = COLORS.minerTop;
        ctx.lineWidth = 0.08;
        ctx.beginPath();
        ctx.arc(0, 0, 0.24, 0, Math.PI * 2);
        ctx.moveTo(-0.24, 0);
        ctx.lineTo(0.24, 0);
        ctx.moveTo(0, -0.24);
        ctx.lineTo(0, 0.24);
        ctx.stroke();
        ctx.restore();
        break;
      }
      case 'furnace': {
        ctx.fillStyle = COLORS.furnace;
        ctx.fillRect(x + 0.08, y + 0.08, 0.84, 0.84);
        ctx.fillStyle = '#2a1a17';
        ctx.fillRect(x + 0.28, y + 0.42, 0.44, 0.34);
        if (active) {
          ctx.globalAlpha *= 0.65 + 0.35 * Math.sin(t * 0.6);
          ctx.fillStyle = COLORS.furnaceGlow;
          ctx.fillRect(x + 0.32, y + 0.48, 0.36, 0.24);
          ctx.globalAlpha = 1;
        }
        break;
      }
      case 'assembler': {
        ctx.fillStyle = COLORS.assembler;
        ctx.fillRect(x + 0.08, y + 0.08, 0.84, 0.84);
        ctx.save();
        ctx.translate(x + 0.5, y + 0.5);
        ctx.rotate(active ? t * 0.12 : 0);
        ctx.fillStyle = COLORS.assemblerGear;
        for (let k = 0; k < 6; k++) {
          ctx.rotate(Math.PI / 3);
          ctx.fillRect(-0.05, -0.3, 0.1, 0.12);
        }
        ctx.beginPath();
        ctx.arc(0, 0, 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = COLORS.assembler;
        ctx.beginPath();
        ctx.arc(0, 0, 0.08, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        break;
      }
      case 'hub': {
        ctx.fillStyle = COLORS.hub;
        ctx.fillRect(x + 0.06, y + 0.06, 1.88, 1.88);
        ctx.strokeStyle = COLORS.hubEdge;
        ctx.lineWidth = Math.max(px * 2, 0.06);
        ctx.strokeRect(x + 0.12, y + 0.12, 1.76, 1.76);
        break;
      }
    }
  }

  private drawArrow(x: number, y: number, dir: Direction, px: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x + 0.5, y + 0.5);
    ctx.rotate(dir * HALF_PI);
    ctx.fillStyle = COLORS.arrow;
    ctx.beginPath();
    ctx.moveTo(0, -0.5 + px);
    ctx.lineTo(-0.12, -0.36);
    ctx.lineTo(0.12, -0.36);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private drawCross(x: number, y: number, px: number): void {
    const ctx = this.ctx;
    ctx.strokeStyle = '#ff6b6b';
    ctx.lineWidth = Math.max(2 * px, 0.06);
    ctx.beginPath();
    ctx.moveTo(x + 0.25, y + 0.25);
    ctx.lineTo(x + 0.75, y + 0.75);
    ctx.moveTo(x + 0.75, y + 0.25);
    ctx.lineTo(x + 0.25, y + 0.75);
    ctx.stroke();
  }

  private drawItem(item: ItemId, cx: number, cy: number, r: number, px: number): void {
    const ctx = this.ctx;
    const spec = ITEMS[item];
    ctx.fillStyle = spec.color;
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = Math.max(px, 0.03);
    ctx.beginPath();
    if (spec.shape === 'plate') {
      ctx.rect(cx - r, cy - r * 0.75, r * 2, r * 1.5);
    } else {
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.stroke();
    if (spec.shape === 'gear') {
      ctx.fillStyle = '#2b2f36';
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.4, 0, Math.PI * 2);
      ctx.fill();
    } else if (item === 'coal') {
      ctx.fillStyle = '#6b7080';
      ctx.beginPath();
      ctx.arc(cx - r * 0.3, cy - r * 0.3, r * 0.25, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** 자원 이름 조회(HUD 툴팁용) */
export function resourceNameAt(engine: SimulationEngine, x: number, y: number): string | null {
  if (!engine.isInBounds(x, y)) return null;
  const res = RESOURCE_BY_CODE[engine.world.resources[y * engine.world.width + x] ?? 0];
  return res ? ITEMS[res].name : null;
}
