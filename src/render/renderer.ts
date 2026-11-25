import {
  BELT_SPEED,
  BUILDINGS,
  ITEMS,
  POLE_SUPPLY_RADIUS,
  RESOURCE_BY_CODE,
  isMachineKind,
  isMinerKind,
  isOutputKind,
  isPowerConsumer,
  isTransportKind,
} from '../sim/registry';
import { MachineStatus } from '../sim/production';
import type { SimulationEngine } from '../sim/engine';
import type { BuildingEntity, BuildingKind, Direction, ItemId } from '../sim/types';
import type { InteractionState, Tool } from '../input/controller';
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
  tunnel: '#5c4a24',
  tunnelMouth: '#15171b',
  tunnelLink: 'rgba(214,177,58,0.35)',
  miner: '#6b5b3e',
  minerTop: '#a8925f',
  eMiner: '#6f6232',
  eMinerTop: '#e3cf73',
  furnace: '#5b3a33',
  furnaceGlow: '#ff8a3a',
  assembler: '#34506b',
  assemblerGear: '#9fc1de',
  eAssembler: '#2f5a6e',
  eAssemblerGear: '#8fe0ff',
  chest: '#6e5332',
  chestBand: '#a7834f',
  generator: '#5a2f26',
  generatorGlow: '#ffb347',
  pole: '#8a7556',
  poleTop: '#d9c39a',
  wire: 'rgba(230,205,150,0.55)',
  supplyArea: 'rgba(120,200,255,0.08)',
  supplyEdge: 'rgba(120,200,255,0.35)',
  boltBad: '#ff5d5d',
  boltLow: '#ffd34d',
  hub: '#1f5e57',
  hubEdge: '#4fd1c0',
  arrow: 'rgba(255,255,255,0.75)',
  select: '#ffd447',
  ghostOk: 'rgba(80,220,120,0.35)',
  ghostBad: 'rgba(240,70,70,0.4)',
  remove: 'rgba(240,70,70,0.55)',
  idle: 'rgba(0,0,0,0.25)',
  blueprint: '#6ec6ff',
  selectFill: 'rgba(110,198,255,0.12)',
  badgeBlocked: '#ff5d5d',
  badgeStarved: '#ffd34d',
  badgeEnergy: '#c77dff',
  badgeOther: '#9aa4b2',
} as const;

/** 전신주 공급 영역 오버레이를 보여 줄 도구 */
function showsSupplyArea(tool: Tool): boolean {
  return tool === 'pole' || tool === 'generator' || tool === 'electric_miner' || tool === 'electric_assembler';
}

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
  /** setLineDash 인자 재사용(프레임 할당 방지) */
  private readonly dash: number[] = [0.15, 0.12];
  private readonly noDash: number[] = [];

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

    // 전신주 공급 영역(전력 관련 도구 선택 또는 전신주 선택 시)
    const list = world.buildingList;
    const selected = ui.selectedId !== null ? (world.buildings.get(ui.selectedId) ?? null) : null;
    const showArea = showsSupplyArea(ui.tool) || (selected !== null && selected.kind === 'pole');
    if (showArea) {
      const r = POLE_SUPPLY_RADIUS;
      const size = r * 2 + 1;
      ctx.fillStyle = COLORS.supplyArea;
      ctx.strokeStyle = COLORS.supplyEdge;
      ctx.lineWidth = px;
      for (let i = 0; i < list.length; i++) {
        const b = list[i]!;
        if (b.kind !== 'pole') continue;
        ctx.fillRect(b.x - r, b.y - r, size, size);
        ctx.strokeRect(b.x - r, b.y - r, size, size);
      }
      if (ui.tool === 'pole' && ui.hoverInside) {
        ctx.strokeRect(ui.hoverX - r, ui.hoverY - r, size, size);
      }
    }

    // 건물
    const t = world.tick + alpha;
    for (let i = 0; i < list.length; i++) {
      const b = list[i]!;
      const spec = BUILDINGS[b.kind];
      if (b.x + spec.width < x0 || b.x > x1 || b.y + spec.height < y0 || b.y > y1) continue;
      this.drawBuilding(engine, b, t, px, ui.showBottlenecks);
    }

    // 지하 벨트 연결 표시(입구 → 출구 점선)
    ctx.strokeStyle = COLORS.tunnelLink;
    ctx.lineWidth = Math.max(px * 1.5, 0.05);
    ctx.setLineDash(this.dash);
    ctx.beginPath();
    for (let i = 0; i < list.length; i++) {
      const b = list[i]!;
      if (b.kind !== 'tunnel_in') continue;
      const exit = engine.tunnelPartnerOf(b);
      if (!exit) continue;
      ctx.moveTo(b.x + 0.5, b.y + 0.5);
      ctx.lineTo(exit.x + 0.5, exit.y + 0.5);
    }
    ctx.stroke();
    ctx.setLineDash(this.noDash);

    // 운송 중 아이템(보간)
    for (let i = 0; i < list.length; i++) {
      const b = list[i]!;
      if (b.item === null || !isTransportKind(b.kind)) continue;
      if (b.x < x0 || b.x > x1 || b.y < y0 || b.y > y1) continue;
      const p = b.progress < 1 ? Math.min(1, b.progress + BELT_SPEED * alpha) : 1;
      // 지하 입구는 타일 중앙에서 사라지도록 절반까지만 이동
      const off = b.kind === 'tunnel_in' ? (p - 1) * 0.5 : p - 0.5;
      const cx = b.x + 0.5 + (b.dir === 1 ? off : b.dir === 3 ? -off : 0);
      const cy = b.y + 0.5 + (b.dir === 2 ? off : b.dir === 0 ? -off : 0);
      this.drawItem(b.item, cx, cy, 0.2, px);
    }

    // 전선(전신주 상단 연결)
    const wires = engine.power.wires;
    if (wires.length > 0) {
      ctx.strokeStyle = COLORS.wire;
      ctx.lineWidth = Math.max(px * 1.2, 0.04);
      ctx.beginPath();
      for (let i = 0; i + 1 < wires.length; i += 2) {
        const a = wires[i]!;
        const c = wires[i + 1]!;
        ctx.moveTo(a.x + 0.5, a.y + 0.3);
        ctx.lineTo(c.x + 0.5, c.y + 0.3);
      }
      ctx.stroke();
    }

    // 선택 강조
    if (selected) {
      const sp = BUILDINGS[selected.kind];
      ctx.strokeStyle = COLORS.select;
      ctx.lineWidth = 2.5 * px;
      ctx.strokeRect(selected.x + 0.04, selected.y + 0.04, sp.width - 0.08, sp.height - 0.08);
    }

    // 청사진 영역 선택 사각형
    if (ui.selecting) {
      const ax = Math.max(0, Math.min(ui.selX, ui.hoverX));
      const ay = Math.max(0, Math.min(ui.selY, ui.hoverY));
      const bx = Math.min(world.width - 1, Math.max(ui.selX, ui.hoverX));
      const by = Math.min(world.height - 1, Math.max(ui.selY, ui.hoverY));
      ctx.fillStyle = COLORS.selectFill;
      ctx.fillRect(ax, ay, bx - ax + 1, by - ay + 1);
      ctx.strokeStyle = COLORS.blueprint;
      ctx.lineWidth = 2 * px;
      ctx.setLineDash(this.dash);
      ctx.strokeRect(ax, ay, bx - ax + 1, by - ay + 1);
      ctx.setLineDash(this.noDash);
    }

    // 청사진 붙여넣기 고스트 / 배치 고스트 / 철거 표시
    const paste = ui.paste;
    if (paste !== null && ui.hoverInside) {
      const ox = ui.hoverX;
      const oy = ui.hoverY;
      const entries = paste.entries;
      for (let i = 0; i < entries.length; i++) {
        const en = entries[i]!;
        const ex = ox + en.dx;
        const ey = oy + en.dy;
        ctx.globalAlpha = 0.55;
        this.drawShape(en.kind, ex, ey, en.dir, t, false, px);
        ctx.globalAlpha = 1;
        ctx.fillStyle = ui.pasteValid[i] === 1 ? COLORS.ghostOk : COLORS.ghostBad;
        ctx.fillRect(ex, ey, 1, 1);
        if (BUILDINGS[en.kind].rotatable) this.drawArrow(ex, ey, en.dir, px);
      }
      ctx.strokeStyle = ui.pasteOk ? COLORS.blueprint : COLORS.boltBad;
      ctx.lineWidth = 2 * px;
      ctx.setLineDash(this.dash);
      ctx.strokeRect(ox, oy, paste.width, paste.height);
      ctx.setLineDash(this.noDash);
    } else if (ui.hoverInside) {
      const hx = ui.hoverX;
      const hy = ui.hoverY;
      if (ui.tool === 'remove') {
        const target = engine.getBuildingAt(hx, hy);
        if (target && BUILDINGS[target.kind].removable) {
          ctx.fillStyle = COLORS.remove;
          ctx.fillRect(target.x, target.y, BUILDINGS[target.kind].width, BUILDINGS[target.kind].height);
        }
        this.drawCross(hx, hy, px);
      } else if (ui.tool === 'blueprint') {
        ctx.strokeStyle = COLORS.blueprint;
        ctx.lineWidth = 2 * px;
        ctx.strokeRect(hx + 0.04, hy + 0.04, 0.92, 0.92);
      } else if (ui.tool !== null) {
        const ok = engine.canPlace(ui.tool, hx, hy).ok;
        ctx.globalAlpha = 0.6;
        this.drawShape(ui.tool, hx, hy, ui.dir, t, false, px);
        ctx.globalAlpha = 1;
        ctx.fillStyle = ok ? COLORS.ghostOk : COLORS.ghostBad;
        ctx.fillRect(hx, hy, 1, 1);
        if (BUILDINGS[ui.tool].rotatable) this.drawArrow(hx, hy, ui.dir, px);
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

  private drawBuilding(engine: SimulationEngine, b: BuildingEntity, t: number, px: number, bottlenecks: boolean): void {
    this.drawShape(b.kind, b.x, b.y, b.dir, t, b.active, px);
    if (isOutputKind(b.kind)) {
      this.drawArrow(b.x, b.y, b.dir, px);
      if (!b.active && b.kind !== 'chest') {
        this.ctx.fillStyle = COLORS.idle;
        this.ctx.fillRect(b.x + 0.08, b.y + 0.08, 0.84, 0.84);
      }
    }
    if (isPowerConsumer(b.kind)) {
      const s = engine.power.satisfactionOf(b);
      if (s < 0.999) this.drawBolt(b.x, b.y, s <= 0 ? COLORS.boltBad : COLORS.boltLow);
    }
    if (bottlenecks && (isMinerKind(b.kind) || isMachineKind(b.kind))) {
      const code = engine.bottleneckOf(b);
      if (code !== MachineStatus.WORKING) this.drawBadge(b.x, b.y, code, px);
    }
  }

  /** 병목 배지(좌상단 원): 출력 막힘 빨강 · 입력 부족 노랑 · 전력/연료 없음 보라 · 기타 회색 */
  private drawBadge(x: number, y: number, code: number, px: number): void {
    const ctx = this.ctx;
    ctx.fillStyle =
      code === MachineStatus.OUTPUT_BLOCKED
        ? COLORS.badgeBlocked
        : code === MachineStatus.INPUT_STARVED
          ? COLORS.badgeStarved
          : code === MachineStatus.NO_POWER || code === MachineStatus.NO_FUEL
            ? COLORS.badgeEnergy
            : COLORS.badgeOther;
    ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    ctx.lineWidth = Math.max(px * 1.2, 0.04);
    ctx.beginPath();
    ctx.arc(x + 0.22, y + 0.22, 0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // 중앙 마크: 출력 막힘 = 가로줄(정지), 입력 부족 = 점
    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    if (code === MachineStatus.OUTPUT_BLOCKED) ctx.fillRect(x + 0.14, y + 0.2, 0.16, 0.04);
    else ctx.fillRect(x + 0.2, y + 0.2, 0.04, 0.04);
  }

  /** 전력 부족 표시(우상단 번개) */
  private drawBolt(x: number, y: number, color: string): void {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x + 0.78, y + 0.06);
    ctx.lineTo(x + 0.62, y + 0.3);
    ctx.lineTo(x + 0.72, y + 0.3);
    ctx.lineTo(x + 0.6, y + 0.5);
    ctx.lineTo(x + 0.86, y + 0.24);
    ctx.lineTo(x + 0.75, y + 0.24);
    ctx.closePath();
    ctx.fill();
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
      case 'tunnel_in':
      case 'tunnel_out': {
        ctx.fillStyle = COLORS.beltBase;
        ctx.fillRect(x + 0.06, y + 0.06, 0.88, 0.88);
        ctx.save();
        ctx.translate(x + 0.5, y + 0.5);
        ctx.rotate(dir * HALF_PI);
        // 로컬 -y = 진행 방향. 입구는 앞쪽, 출구는 뒤쪽이 지하로 열린다.
        ctx.fillStyle = COLORS.tunnel;
        ctx.fillRect(-0.44, -0.44, 0.88, 0.88);
        ctx.fillStyle = COLORS.tunnelMouth;
        if (kind === 'tunnel_in') ctx.fillRect(-0.32, -0.44, 0.64, 0.42);
        else ctx.fillRect(-0.32, 0.02, 0.64, 0.42);
        ctx.strokeStyle = COLORS.beltChevron;
        ctx.lineWidth = Math.max(px * 1.5, 0.06);
        ctx.beginPath();
        const cy = kind === 'tunnel_in' ? 0.24 : -0.2;
        ctx.moveTo(-0.16, cy + 0.08);
        ctx.lineTo(0, cy - 0.06);
        ctx.lineTo(0.16, cy + 0.08);
        ctx.stroke();
        ctx.restore();
        break;
      }
      case 'chest': {
        ctx.fillStyle = COLORS.chest;
        ctx.fillRect(x + 0.1, y + 0.14, 0.8, 0.72);
        ctx.fillStyle = COLORS.chestBand;
        ctx.fillRect(x + 0.1, y + 0.4, 0.8, 0.08);
        ctx.fillRect(x + 0.45, y + 0.34, 0.1, 0.2);
        break;
      }
      case 'generator': {
        ctx.fillStyle = COLORS.generator;
        ctx.fillRect(x + 0.08, y + 0.08, 0.84, 0.84);
        ctx.fillStyle = '#2a1714';
        ctx.beginPath();
        ctx.arc(x + 0.5, y + 0.55, 0.24, 0, Math.PI * 2);
        ctx.fill();
        if (active) {
          ctx.globalAlpha *= 0.7 + 0.3 * Math.sin(t * 0.5);
          ctx.fillStyle = COLORS.generatorGlow;
          ctx.beginPath();
          ctx.arc(x + 0.5, y + 0.55, 0.16, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        // 번개 마크
        ctx.fillStyle = active ? COLORS.boltLow : '#7a6a50';
        ctx.beginPath();
        ctx.moveTo(x + 0.56, y + 0.12);
        ctx.lineTo(x + 0.4, y + 0.32);
        ctx.lineTo(x + 0.5, y + 0.32);
        ctx.lineTo(x + 0.44, y + 0.46);
        ctx.lineTo(x + 0.62, y + 0.26);
        ctx.lineTo(x + 0.52, y + 0.26);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'pole': {
        ctx.fillStyle = COLORS.pole;
        ctx.fillRect(x + 0.44, y + 0.28, 0.12, 0.62);
        ctx.fillStyle = COLORS.poleTop;
        ctx.fillRect(x + 0.24, y + 0.24, 0.52, 0.1);
        ctx.beginPath();
        ctx.arc(x + 0.5, y + 0.3, 0.07, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'electric_miner': {
        ctx.fillStyle = COLORS.eMiner;
        ctx.fillRect(x + 0.08, y + 0.08, 0.84, 0.84);
        ctx.save();
        ctx.translate(x + 0.5, y + 0.5);
        ctx.rotate(active ? t * 0.7 : 0);
        ctx.strokeStyle = COLORS.eMinerTop;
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
      case 'electric_assembler': {
        ctx.fillStyle = COLORS.eAssembler;
        ctx.fillRect(x + 0.08, y + 0.08, 0.84, 0.84);
        ctx.save();
        ctx.translate(x + 0.5, y + 0.5);
        ctx.rotate(active ? t * 0.18 : 0);
        ctx.fillStyle = COLORS.eAssemblerGear;
        for (let k = 0; k < 8; k++) {
          ctx.rotate(Math.PI / 4);
          ctx.fillRect(-0.04, -0.3, 0.08, 0.12);
        }
        ctx.beginPath();
        ctx.arc(0, 0, 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = COLORS.eAssembler;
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
    if (spec.shape === 'plate' || spec.shape === 'circuit') {
      ctx.rect(cx - r, cy - r * 0.75, r * 2, r * 1.5);
    } else if (spec.shape === 'cable') {
      ctx.rect(cx - r, cy - r * 0.3, r * 2, r * 0.6);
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
    } else if (spec.shape === 'circuit') {
      ctx.fillStyle = '#d9c35a';
      ctx.fillRect(cx - r * 0.6, cy - r * 0.3, r * 0.35, r * 0.6);
      ctx.fillRect(cx + r * 0.25, cy - r * 0.3, r * 0.35, r * 0.6);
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
