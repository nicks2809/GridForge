import {
  BELT_SPEED,
  BUILDINGS,
  DRONE_LAUNCH_ENERGY,
  DRONE_PORT_RANGE,
  FAST_BELT_SPEED,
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
import { chestSensorReading, sensorReads } from '../sim/signals';
import { createBuilding } from '../sim/worldGen';
import { outputPort } from '../sim/footprint';
import type { PortScratch } from '../sim/footprint';
import { DX, DY } from '../sim/types';
import type { SimulationEngine } from '../sim/engine';
import type { BuildingEntity, BuildingKind, Direction, ItemId } from '../sim/types';
import type { InteractionState, Tool } from '../input/controller';
import type { GraphicsMode } from '../settings';
import { ROTATE_BODY_KINDS, mipIndexForPixels } from './assets';
import type { SpriteAtlas, SpriteRect } from './assets';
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
  fastBeltEdge: '#c2482f',
  beltChevron: '#d6b13a',
  fastChevron: '#ffd34d',
  splitter: '#3b6a8f',
  filterSplitter: '#2f6f78',
  filterMesh: '#3fbfae',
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
  advAssembler: '#3a3f6b',
  advAssemblerGear: '#7ff0ff',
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
  idleSprite: 'rgba(0,0,0,0.16)',
  blueprint: '#6ec6ff',
  selectFill: 'rgba(110,198,255,0.12)',
  badgeBlocked: '#ff5d5d',
  badgeStarved: '#ffd34d',
  badgeEnergy: '#c77dff',
  badgeOther: '#9aa4b2',
  badgeSignal: '#4dd0e1',
  sensor: '#2e6b5e',
  sensorLamp: '#5dff9d',
  lampOff: '#1d3a33',
  gate: '#283a4f',
  gateMark: '#9fd3ff',
  stockSensor: '#2a4a5c',
  stockBar: '#7fe0c8',
  port: '#3b3f5c',
  portPad: '#c8ccff',
  provider: '#7a3b32',
  providerBand: '#ff8f6b',
  requester: '#2f4f7a',
  requesterBand: '#7fb2ff',
  wireOff: 'rgba(80,180,160,0.55)',
  wireOn: 'rgba(110,255,170,0.95)',
  drone: '#e8ecff',
  droneLow: '#ff8a8a',
  rotor: 'rgba(200,210,255,0.55)',
  portRange: 'rgba(160,170,255,0.07)',
  portRangeEdge: 'rgba(160,170,255,0.4)',
  depleted: 'rgba(13,16,21,0.55)',
  ctlOn: '#5dff9d',
  ctlOff: '#ff5d5d',
} as const;

/** 드론 포트 서비스 반경 오버레이를 보여 줄 도구 */
function showsPortRange(tool: Tool): boolean {
  return tool === 'drone_port' || tool === 'provider_chest' || tool === 'requester_chest';
}

/** 저배율(타일당 CSS 픽셀) 기준: 이보다 작으면 단순 도형(종류별 일괄 사각형)으로 그린다(대형 맵 성능) */
const LOD_SCALE = 16;

/** 저배율 단순 도형 색 */
const SIMPLE_COLORS: Readonly<Record<BuildingKind, string>> = {
  belt: '#5a5236',
  fast_belt: '#7a3a2c',
  belt_sensor: '#2e6b5e',
  splitter: '#3b6a8f',
  filter_splitter: '#2f6f78',
  tunnel_in: '#5c4a24',
  tunnel_out: '#5c4a24',
  miner: '#8a7650',
  electric_miner: '#a8964d',
  furnace: '#8a4a3a',
  assembler: '#4a6f92',
  electric_assembler: '#3f7f98',
  advanced_assembler: '#4a4f86',
  chest: '#8b6a3e',
  generator: '#9a4a36',
  pole: '#b8a07a',
  logic_gate: '#4a6a8f',
  chest_sensor: '#3a6a7c',
  drone_port: '#6a6fa0',
  provider_chest: '#a5503f',
  requester_chest: '#456fa8',
  hub: '#1f5e57',
};
const SIMPLE_KINDS = Object.keys(SIMPLE_COLORS) as BuildingKind[];

/** 벨트형 노드가 화면 범위 안인지(일괄 경로용) */
function beltVisible(b: BuildingEntity, x0: number, y0: number, x1: number, y1: number): boolean {
  return (b.kind === 'belt' || b.kind === 'fast_belt' || b.kind === 'belt_sensor') && b.x >= x0 - 1 && b.x <= x1 && b.y >= y0 - 1 && b.y <= y1;
}

/** 배치 고스트에 쇠브론을 그리는 벨트형 종류 */
function isBeltShape(kind: BuildingKind): boolean {
  return kind === 'belt' || kind === 'fast_belt' || kind === 'belt_sensor';
}

/** 전신주 공급 영역 오버레이를 보여 줄 도구 */
function showsSupplyArea(tool: Tool): boolean {
  return tool === 'pole' || tool === 'generator' || tool === 'electric_miner' || tool === 'electric_assembler' || tool === 'advanced_assembler';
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

function createSimpleBuckets(): Record<BuildingKind, BuildingEntity[]> {
  const out = {} as Record<BuildingKind, BuildingEntity[]>;
  for (let i = 0; i < SIMPLE_KINDS.length; i++) out[SIMPLE_KINDS[i]!] = [];
  return out;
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
  /** 프레임당 포트별 대기 드론 수 집계 캐시(할당 방지) */
  private readonly dockedByPort = new Map<number, number>();
  /** 저배율 일괄 렌더링용 종류별 버킷(할당 방지) */
  private readonly simpleBuckets = createSimpleBuckets();
  /** 프레임 단위 스프라이트 렌더 상태(할당 방지 스크래치) */
  private useSprites = false;
  private mip: 0 | 1 | 2 = 2;
  private lastScale = 28;
  private tfA = 1;
  private tfE = 0;
  private tfF = 0;
  private anchorX = 0;
  private anchorY = 0;
  /** 다중 타일 출력 포트 계산 스크래치(할당 방지) */
  private readonly port: PortScratch = { x: 0, y: 0, fromX: 0, fromY: 0 };
  /** 고스트 출력 포트 계산용 가상 건물(종류·좌표·방향만 갱신) */
  private readonly portProbe: BuildingEntity = createBuilding(0, 'advanced_assembler', 0, 0, 0);

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: Camera,
    private readonly atlas: SpriteAtlas | null = null,
    private graphicsMode: GraphicsMode = 'sprite',
  ) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas2D context unavailable');
    this.ctx = ctx;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();
  }

  setGraphicsMode(mode: GraphicsMode): void {
    this.graphicsMode = mode;
  }

  getGraphicsMode(): GraphicsMode {
    return this.graphicsMode;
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
    const tfA = dpr * s;
    const tfE = dpr * ox;
    const tfF = dpr * oy;
    this.tfA = tfA;
    this.tfE = tfE;
    this.tfF = tfF;
    this.lastScale = s;
    this.useSprites = this.graphicsMode === 'sprite' && this.atlas !== null && this.atlas.ready;
    this.mip = mipIndexForPixels(tfA);
    ctx.setTransform(tfA, 0, 0, tfA, tfE, tfF);

    const x0 = Math.max(0, Math.floor(cam.x - this.cssW / 2 / s) - 1);
    const y0 = Math.max(0, Math.floor(cam.y - this.cssH / 2 / s) - 1);
    const x1 = Math.min(world.width - 1, Math.ceil(cam.x + this.cssW / 2 / s) + 1);
    const y1 = Math.min(world.height - 1, Math.ceil(cam.y + this.cssH / 2 / s) + 1);
    const px = 1 / s; // 1 CSS 픽셀(월드 단위)

    // 지면
    const sprites = this.useSprites;
    const detail = s >= LOD_SCALE;
    const groundPat = sprites && detail ? this.atlas!.groundPattern : null;
    ctx.fillStyle = groundPat ?? COLORS.ground;
    ctx.fillRect(0, 0, world.width, world.height);

    // 자원 타일: 자원 종류별 일괄 경로(스프라이트 패턴 또는 바탕→자갈, 저배율에서는 단색 일괄)
    const resPats = sprites && detail ? this.atlas!.resourcePatterns : null;
    for (let code = 1; code < RESOURCE_COLORS.length; code++) {
      const pal = RESOURCE_COLORS[code]!;
      const pat = resPats ? (resPats[code] ?? null) : null;
      ctx.fillStyle = pat ?? pal[0];
      ctx.beginPath();
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) if (world.resources[y * world.width + x] === code) ctx.rect(x, y, 1, 1);
      }
      ctx.fill();
      if (!detail || pat !== null) continue;
      ctx.fillStyle = pal[1];
      ctx.beginPath();
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          if (world.resources[y * world.width + x] !== code) continue;
          const h = hash2(x, y);
          for (let k = 0; k < 3; k++) {
            const hx = ((h >>> (k * 8)) & 0xff) / 255;
            const hy = ((h >>> (k * 8 + 4)) & 0xff) / 255;
            const r = 0.07 + ((h >>> (k * 5)) & 3) * 0.025;
            const cx = x + 0.18 + hx * 0.64;
            const cy = y + 0.18 + hy * 0.64;
            ctx.moveTo(cx + r, cy);
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
          }
        }
      }
      ctx.fill();
    }
    ctx.beginPath();
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const idx = y * world.width + x;
        if (world.resources[idx] !== 0 && world.mined[idx]! >= world.depositCap[idx]!) ctx.rect(x, y, 1, 1);
      }
    }
    ctx.fillStyle = COLORS.depleted;
    ctx.fill();
    if (sprites && detail && this.atlas!.depletedPattern) {
      ctx.fillStyle = this.atlas!.depletedPattern;
      ctx.fill();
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

    // 드론 포트 서비스 반경(드론 관련 도구 또는 포트 선택 시)
    if (showsPortRange(ui.tool) || (selected !== null && selected.kind === 'drone_port')) {
      const r = DRONE_PORT_RANGE;
      const size = r * 2 + 1;
      ctx.fillStyle = COLORS.portRange;
      ctx.strokeStyle = COLORS.portRangeEdge;
      ctx.lineWidth = px;
      for (let i = 0; i < list.length; i++) {
        const b = list[i]!;
        if (b.kind !== 'drone_port') continue;
        ctx.fillRect(b.x - r, b.y - r, size, size);
        ctx.strokeRect(b.x - r, b.y - r, size, size);
      }
      if (ui.tool === 'drone_port' && ui.hoverInside) ctx.strokeRect(ui.hoverX - r, ui.hoverY - r, size, size);
    }

    // 건물(상세: 벨트는 일괄 경로 → 나머지 개별 / 저배율: 종류별 일괄 사각형)
    const t = world.tick + alpha;
    if (detail) {
      const docked = this.dockedByPort;
      docked.clear();
      const ds = world.drones;
      for (let i = 0; i < ds.length; i++) {
        const d = ds[i]!;
        if (d.phase === 0) docked.set(d.port, (docked.get(d.port) ?? 0) + 1);
      }
      this.drawBeltsBatch(list, world.signalOff, world.width, x0, y0, x1, y1, t, px);
      for (let i = 0; i < list.length; i++) {
        const b = list[i]!;
        if ((b.kind === 'belt' || b.kind === 'fast_belt') && b.control === 0) continue;
        const spec = BUILDINGS[b.kind];
        if (b.x + spec.width < x0 || b.x > x1 || b.y + spec.height < y0 || b.y > y1) continue;
        this.drawBuilding(engine, b, t, px, ui.showBottlenecks);
      }
    } else {
      this.drawSimpleBatch(list, x0, y0, x1, y1);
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

    // 운송 중 아이템(보간, 극저배율에서는 생략)
    for (let i = 0; i < list.length && s >= 6; i++) {
      const b = list[i]!;
      if (b.item === null || !isTransportKind(b.kind)) continue;
      if (b.x < x0 || b.x > x1 || b.y < y0 || b.y > y1) continue;
      const stopped = b.control !== 0 && world.signalOff[b.y * world.width + b.x] === 1;
      const p = !stopped && b.progress < 1 ? Math.min(1, b.progress + (b.kind === 'fast_belt' ? FAST_BELT_SPEED : BELT_SPEED) * alpha) : Math.min(1, b.progress);
      // 지하 입구는 타일 중앙에서 사라지도록 절반까지만 이동
      const off = b.kind === 'tunnel_in' ? (p - 1) * 0.5 : p - 0.5;
      const cx = b.x + 0.5 + (b.dir === 1 ? off : b.dir === 3 ? -off : 0);
      const cy = b.y + 0.5 + (b.dir === 2 ? off : b.dir === 0 ? -off : 0);
      this.drawItem(b.item, cx, cy, 0.2, px);
    }

    // 전선(전신주 상단 연결 — 스프라이트 모드는 중앙 크로스암 0.5, 클래식 T형은 0.3)
    const wires = engine.power.wires;
    if (wires.length > 0) {
      const wireY = sprites && detail ? 0.5 : 0.3;
      ctx.strokeStyle = COLORS.wire;
      ctx.lineWidth = Math.max(px * 1.2, 0.04);
      ctx.beginPath();
      for (let i = 0; i + 1 < wires.length; i += 2) {
        const a = wires[i]!;
        const c = wires[i + 1]!;
        ctx.moveTo(a.x + 0.5, a.y + wireY);
        ctx.lineTo(c.x + 0.5, c.y + wireY);
      }
      ctx.stroke();
    }

    // 신호선 오버레이(건물 위, 값 > 0 네트워크는 밝게)
    if (engine.signals.wireTiles > 0) this.drawWires(engine, x0, y0, x1, y1, ui.tool === 'wire');

    // 드론(직전 틱 → 현재 틱 위치 보간)
    const drones = world.drones;
    for (let i = 0; i < drones.length; i++) {
      const d = drones[i]!;
      if (d.phase === 0) continue; // 대기 드론은 포트 도형에 표시
      const dx = d.px + (d.x - d.px) * alpha;
      const dy = d.py + (d.y - d.py) * alpha;
      if (dx < x0 - 1 || dx > x1 + 2 || dy < y0 - 1 || dy > y1 + 2) continue;
      this.drawDrone(dx, dy, d.energy < DRONE_LAUNCH_ENERGY * 0.5, d.phase === 2 ? d.item : null, t, px);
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
      // 청사진 v2 신호선 고스트(건물 아래)
      const pw = paste.wires;
      if (pw.length > 0) {
        ctx.fillStyle = COLORS.wireOn;
        for (let i = 0; i < pw.length; i++) {
          const wv = pw[i]!;
          ctx.fillRect(ox + wv.dx + 0.38, oy + wv.dy + 0.38, 0.24, 0.24);
        }
      }
      for (let i = 0; i < entries.length; i++) {
        const en = entries[i]!;
        const ex = ox + en.dx;
        const ey = oy + en.dy;
        const sp = BUILDINGS[en.kind];
        ctx.globalAlpha = 0.55;
        this.drawShape(en.kind, ex, ey, en.dir, t, false, px);
        ctx.globalAlpha = 1;
        ctx.fillStyle = ui.pasteValid[i] === 1 ? COLORS.ghostOk : COLORS.ghostBad;
        ctx.fillRect(ex, ey, sp.width, sp.height);
        if (sp.rotatable) this.drawOutputArrow(en.kind, ex, ey, en.dir, px);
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
      } else if (ui.tool === 'wire') {
        const ok = engine.hasWire(hx, hy) || engine.canPlaceWire(hx, hy).ok;
        ctx.fillStyle = ok ? COLORS.ghostOk : COLORS.ghostBad;
        ctx.fillRect(hx + 0.3, hy + 0.3, 0.4, 0.4);
        ctx.strokeStyle = COLORS.wireOn;
        ctx.lineWidth = 1.5 * px;
        ctx.strokeRect(hx + 0.04, hy + 0.04, 0.92, 0.92);
      } else if (ui.tool !== null) {
        const ok = engine.canPlace(ui.tool, hx, hy).ok;
        const sp = BUILDINGS[ui.tool];
        ctx.globalAlpha = 0.6;
        this.drawShape(ui.tool, hx, hy, ui.dir, t, false, px);
        ctx.globalAlpha = 1;
        ctx.fillStyle = ok ? COLORS.ghostOk : COLORS.ghostBad;
        ctx.fillRect(hx, hy, sp.width, sp.height);
        if (sp.rotatable) this.drawOutputArrow(ui.tool, hx, hy, ui.dir, px);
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
      const hx = ox + (hub.x + 1) * s;
      const hy = oy + (hub.y + 1) * s;
      if (sprites) {
        ctx.strokeStyle = 'rgba(0,0,0,0.75)';
        ctx.lineWidth = 3;
        ctx.strokeText('HUB', hx, hy);
      }
      ctx.fillText('HUB', hx, hy);
    }
  }

  private drawBuilding(engine: SimulationEngine, b: BuildingEntity, t: number, px: number, bottlenecks: boolean): void {
    // 벨트·고속 벨트·벨트 센서 바탕은 drawBeltsBatch가 이미 그렸다
    if (b.kind === 'belt_sensor') {
      if (!this.useSprites) this.drawSensorRing(b.x, b.y);
    } else if (b.kind !== 'belt' && b.kind !== 'fast_belt') {
      this.drawShape(b.kind, b.x, b.y, b.dir, t, b.active, px);
    }
    const ctx = this.ctx;
    const spec = BUILDINGS[b.kind];
    const bw = spec.width;
    const bh = spec.height;
    if (isOutputKind(b.kind)) {
      this.drawOutputArrow(b.kind, b.x, b.y, b.dir, px);
      if (!b.active && b.kind !== 'chest' && b.kind !== 'requester_chest') {
        ctx.fillStyle = this.useSprites ? COLORS.idleSprite : COLORS.idle;
        ctx.fillRect(b.x + 0.08, b.y + 0.08, bw - 0.16, bh - 0.16);
      }
    }
    switch (b.kind) {
      case 'filter_splitter':
        // 선별 아이템 표시(중앙 소형 아이콘)
        if (b.filter !== null) this.drawItem(b.filter, b.x + 0.5, b.y + 0.5, 0.13, px);
        break;
      case 'belt_sensor':
        this.drawLamp(b.x + 0.5, b.y + 0.5, sensorReads(b));
        break;
      case 'logic_gate':
        this.drawLamp(b.x + 0.5 + DX[b.dir]! * 0.28, b.y + 0.5 + DY[b.dir]! * 0.28, b.signal > 0);
        break;
      case 'chest_sensor': {
        let lx = b.x + 0.5;
        let ly = b.y + 0.5;
        if (this.useSprites) {
          const rect = this.atlas!.buildingRect('chest_sensor', b.dir, this.mip);
          if (rect) {
            this.computeAnchor(b.x, b.y, b.dir, rect, true);
            lx = this.anchorX;
            ly = this.anchorY;
          }
        }
        this.drawLamp(lx, ly, chestSensorReading(engine.world, b) > 0);
        break;
      }
      case 'drone_port': {
        // 대기 드론 수(패드 위 점)
        const docked = this.dockedByPort.get(b.id) ?? 0;
        ctx.fillStyle = COLORS.drone;
        for (let k = 0; k < docked && k < 4; k++) ctx.fillRect(b.x + 0.2 + k * 0.17, b.y + 0.76, 0.1, 0.1);
        break;
      }
      default:
        break;
    }
    if (b.control !== 0) {
      // 신호 제어 표시(우하단 사각): 초록 = 가동, 빨강 = 정지
      ctx.fillStyle = engine.world.signalOff[b.y * engine.world.width + b.x] === 1 ? COLORS.ctlOff : COLORS.ctlOn;
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.lineWidth = Math.max(px, 0.03);
      ctx.fillRect(b.x + bw - 0.3, b.y + bh - 0.3, 0.2, 0.2);
      ctx.strokeRect(b.x + bw - 0.3, b.y + bh - 0.3, 0.2, 0.2);
    }
    if (isPowerConsumer(b.kind)) {
      const s = engine.power.satisfactionOf(b);
      if (s < 0.999) this.drawBolt(b.x + bw - 1, b.y, s <= 0 ? COLORS.boltBad : COLORS.boltLow);
    }
    if (bottlenecks && (isMinerKind(b.kind) || isMachineKind(b.kind))) {
      const code = engine.bottleneckOf(b);
      if (code !== MachineStatus.WORKING) this.drawBadge(b.x, b.y, code, px);
    }
  }

  /**
   * 보이는 벨트·벨트 센서 바탕을 일괄 경로 3개(바탕·테두리·쉐브론)로 그린다.
   * 개별 save/rotate/clip을 피해 대형 공장에서도 래스터 비용을 낮춘다(타일 경계를 넘는 쉐브론은 생략).
   */
  private drawBeltsBatch(
    list: readonly BuildingEntity[],
    signalOff: Uint8Array,
    width: number,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    t: number,
    px: number,
  ): void {
    const ctx = this.ctx;
    if (this.useSprites) {
      const atlas = this.atlas!;
      const mip = this.mip;
      for (let i = 0; i < list.length; i++) {
        const b = list[i]!;
        if (!beltVisible(b, x0, y0, x1, y1)) continue;
        const r = atlas.buildingRect(b.kind, b.dir, mip);
        if (r) ctx.drawImage(r.canvas, r.sx, r.sy, r.sw, r.sh, b.x, b.y, 1, 1);
      }
    } else {
      ctx.fillStyle = COLORS.beltBase;
      ctx.beginPath();
      for (let i = 0; i < list.length; i++) {
        const b = list[i]!;
        if (beltVisible(b, x0, y0, x1, y1)) ctx.rect(b.x + 0.06, b.y + 0.06, 0.88, 0.88);
      }
      ctx.fill();
      for (let pass = 0; pass < 2; pass++) {
        const fastPass = pass === 1;
        ctx.fillStyle = fastPass ? COLORS.fastBeltEdge : COLORS.beltEdge;
        ctx.beginPath();
        for (let i = 0; i < list.length; i++) {
          const b = list[i]!;
          if (!beltVisible(b, x0, y0, x1, y1) || (b.kind === 'fast_belt') !== fastPass) continue;
          if ((b.dir & 1) === 0) {
            ctx.rect(b.x + 0.06, b.y, 0.08, 1);
            ctx.rect(b.x + 0.86, b.y, 0.08, 1);
          } else {
            ctx.rect(b.x, b.y + 0.06, 1, 0.08);
            ctx.rect(b.x, b.y + 0.86, 1, 0.08);
          }
        }
        ctx.fill();
      }
    }
    // 쉐브론: 로컬 좌표(진행 방향 = -y)를 방향별 회전 후 경로에 추가(고속 벨트는 2배 위상 속도)
    const phase = (t * BELT_SPEED) % 0.5;
    const phaseFast = (t * FAST_BELT_SPEED) % 0.5;
    ctx.strokeStyle = COLORS.beltChevron;
    ctx.lineWidth = Math.max(px * 1.5, 0.06);
    ctx.globalAlpha = this.useSprites ? 0.48 : 0.55;
    ctx.beginPath();
    for (let i = 0; i < list.length; i++) {
      const b = list[i]!;
      if (!beltVisible(b, x0, y0, x1, y1)) continue;
      const bp = b.control !== 0 && signalOff[b.y * width + b.x] === 1 ? 0 : b.kind === 'fast_belt' ? phaseFast : phase;
      const cx = b.x + 0.5;
      const cy = b.y + 0.5;
      for (let k = 0; k < 3; k++) {
        const yy = 0.75 - k * 0.5 - bp;
        if (yy - 0.06 < -0.44 || yy + 0.1 > 0.44) continue;
        this.chevronPoint(cx, cy, b.dir, -0.2, yy + 0.1, true);
        this.chevronPoint(cx, cy, b.dir, 0, yy - 0.06, false);
        this.chevronPoint(cx, cy, b.dir, 0.2, yy + 0.1, false);
      }
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /** 로컬 (lx, ly)를 방향 dir(90° 단위 시계 방향)으로 회전해 경로에 추가 */
  private chevronPoint(cx: number, cy: number, dir: Direction, lx: number, ly: number, move: boolean): void {
    let wx = lx;
    let wy = ly;
    if (dir === 1) {
      wx = -ly;
      wy = lx;
    } else if (dir === 2) {
      wx = -lx;
      wy = -ly;
    } else if (dir === 3) {
      wx = ly;
      wy = -lx;
    }
    if (move) this.ctx.moveTo(cx + wx, cy + wy);
    else this.ctx.lineTo(cx + wx, cy + wy);
  }

  /** 저배율: 전체 건물을 1회 순회해 종류별 버킷에 담은 뒤 일괄 사각형으로 그린다 */
  private drawSimpleBatch(list: readonly BuildingEntity[], x0: number, y0: number, x1: number, y1: number): void {
    const ctx = this.ctx;
    const buckets = this.simpleBuckets;
    for (let k = 0; k < SIMPLE_KINDS.length; k++) buckets[SIMPLE_KINDS[k]!].length = 0;
    for (let i = 0; i < list.length; i++) {
      const b = list[i]!;
      const spec = BUILDINGS[b.kind];
      if (b.x + spec.width < x0 || b.x > x1 || b.y + spec.height < y0 || b.y > y1) continue;
      buckets[b.kind].push(b);
    }
    for (let k = 0; k < SIMPLE_KINDS.length; k++) {
      const kind = SIMPLE_KINDS[k]!;
      const bucket = buckets[kind];
      if (bucket.length === 0) continue;
      const spec = BUILDINGS[kind];
      const w = spec.width - 0.16;
      const h = spec.height - 0.16;
      ctx.fillStyle = SIMPLE_COLORS[kind];
      ctx.beginPath();
      for (let i = 0; i < bucket.length; i++) {
        const b = bucket[i]!;
        ctx.rect(b.x + 0.08, b.y + 0.08, w, h);
      }
      ctx.fill();
    }
  }

  private drawSensorRing(x: number, y: number): void {
    const ctx = this.ctx;
    ctx.strokeStyle = COLORS.sensor;
    ctx.lineWidth = 0.08;
    ctx.beginPath();
    ctx.arc(x + 0.5, y + 0.5, 0.2, 0, Math.PI * 2);
    ctx.stroke();
  }

  /** 신호선: 칸 중심 점 + 우측/하단 인접 신호선과 연결선(켜진 네트워크 → 밝은 색) */
  private drawWires(engine: SimulationEngine, x0: number, y0: number, x1: number, y1: number, emphasize: boolean): void {
    const ctx = this.ctx;
    const w = engine.world;
    const wires = w.wires;
    const sig = engine.signals;
    ctx.lineWidth = emphasize ? 0.14 : 0.07;
    for (let pass = 0; pass < 2; pass++) {
      const lit = pass === 1;
      ctx.strokeStyle = lit ? COLORS.wireOn : COLORS.wireOff;
      ctx.fillStyle = ctx.strokeStyle;
      ctx.beginPath();
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const idx = y * w.width + x;
          if (wires[idx] !== 1) continue;
          if (sig.valueAt(x, y) > 0 !== lit) continue;
          const net = sig.networkAt(x, y);
          if (x + 1 < w.width && wires[idx + 1] === 1 && net >= 0 && sig.networkAt(x + 1, y) === net) {
            ctx.moveTo(x + 0.5, y + 0.5);
            ctx.lineTo(x + 1.5, y + 0.5);
          }
          if (y + 1 < w.height && wires[idx + w.width] === 1 && net >= 0 && sig.networkAt(x, y + 1) === net) {
            ctx.moveTo(x + 0.5, y + 0.5);
            ctx.lineTo(x + 0.5, y + 1.5);
          }
          ctx.rect(x + 0.42, y + 0.42, 0.16, 0.16);
        }
      }
      ctx.stroke();
    }
  }

  /** 표시등(센서 판독·게이트 출력) */
  private drawLamp(cx: number, cy: number, on: boolean): void {
    const ctx = this.ctx;
    ctx.fillStyle = on ? COLORS.sensorLamp : COLORS.lampOff;
    ctx.beginPath();
    ctx.arc(cx, cy, 0.1, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawDrone(x: number, y: number, low: boolean, cargo: ItemId | null, t: number, px: number): void {
    const ctx = this.ctx;
    if (this.useSprites) {
      const atlas = this.atlas!;
      const body = atlas.overlayRect('drone', this.mip);
      const rotor = atlas.overlayRect('rotor', this.mip);
      if (body && rotor) {
        const hr = 0.36;
        ctx.drawImage(body.canvas, body.sx, body.sy, body.sw, body.sh, x - hr, y - hr, hr * 2, hr * 2);
        const arm = 0.211;
        const rr = 0.098;
        const spin = t * 1.9;
        this.drawRotatedOverlay(rotor, x - arm, y - arm, rr, spin);
        this.drawRotatedOverlay(rotor, x + arm, y - arm, rr, -spin + 0.7);
        this.drawRotatedOverlay(rotor, x + arm, y + arm, rr, spin + 1.4);
        this.drawRotatedOverlay(rotor, x - arm, y + arm, rr, -spin + 2.1);
        if (low) {
          ctx.strokeStyle = COLORS.droneLow;
          ctx.lineWidth = Math.max(px * 1.8, 0.05);
          ctx.beginPath();
          ctx.arc(x, y, 0.2, 0, Math.PI * 2);
          ctx.stroke();
        }
        if (cargo) this.drawItem(cargo, x, y + 0.22, 0.1, px);
        return;
      }
    }
    const spin = t * 1.3;
    ctx.fillStyle = COLORS.rotor;
    for (let k = 0; k < 4; k++) {
      const a = spin + (k * Math.PI) / 2;
      ctx.beginPath();
      ctx.arc(x + Math.cos(k * HALF_PI + Math.PI / 4) * 0.17, y + Math.sin(k * HALF_PI + Math.PI / 4) * 0.17, 0.07 + 0.02 * Math.sin(a), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = low ? COLORS.droneLow : COLORS.drone;
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.lineWidth = Math.max(px, 0.03);
    ctx.beginPath();
    ctx.arc(x, y, 0.11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (cargo) this.drawItem(cargo, x, y + 0.2, 0.09, px);
  }

  /** 북향 기준 앵커 좌표를 방향(dir)에 맞게 회전해 스크래치 필드에 저장(할당 없음). n = 정사각 풋프린트 타일 수 */
  private computeAnchor(x: number, y: number, dir: Direction, rect: SpriteRect, rotateBody: boolean, n = 1): void {
    if (!rotateBody || dir === 0) {
      this.anchorX = x + rect.anchorX * n;
      this.anchorY = y + rect.anchorY * n;
      return;
    }
    const h = n * 0.5;
    const lx = (rect.anchorX - 0.5) * n;
    const ly = (rect.anchorY - 0.5) * n;
    if (dir === 1) {
      this.anchorX = x + h - ly;
      this.anchorY = y + h + lx;
    } else if (dir === 2) {
      this.anchorX = x + h - lx;
      this.anchorY = y + h - ly;
    } else {
      this.anchorX = x + h + ly;
      this.anchorY = y + h - lx;
    }
  }

  /** 회전 가동 오버레이(드릴·기어·로터): save/restore 없이 setTransform 직접 설정으로 핫루프 비용 최소화 */
  private drawRotatedOverlay(rect: SpriteRect, cx: number, cy: number, radius: number, angle: number): void {
    const ctx = this.ctx;
    const a = this.tfA;
    if (angle === 0) {
      ctx.drawImage(rect.canvas, rect.sx, rect.sy, rect.sw, rect.sh, cx - radius, cy - radius, radius * 2, radius * 2);
      return;
    }
    const c = Math.cos(angle) * a;
    const sn = Math.sin(angle) * a;
    ctx.setTransform(c, sn, -sn, c, a * cx + this.tfE, a * cy + this.tfF);
    ctx.drawImage(rect.canvas, rect.sx, rect.sy, rect.sw, rect.sh, -radius, -radius, radius * 2, radius * 2);
    ctx.setTransform(a, 0, 0, a, this.tfE, this.tfF);
  }

  /** 배지(좌상단 원): 출력 막힘 빨강 · 입력 부족 노랑 · 전력/연료 없음 보라 · 신호 정지 청록 · 기타 회색 */
  private drawBadge(x: number, y: number, code: number, px: number): void {
    const ctx = this.ctx;
    ctx.fillStyle =
      code === MachineStatus.OUTPUT_BLOCKED
        ? COLORS.badgeBlocked
        : code === MachineStatus.INPUT_STARVED
          ? COLORS.badgeStarved
          : code === MachineStatus.NO_POWER || code === MachineStatus.NO_FUEL
            ? COLORS.badgeEnergy
            : code === MachineStatus.DISABLED
              ? COLORS.badgeSignal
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
    if (this.useSprites) {
      const atlas = this.atlas!;
      const rect = atlas.buildingRect(kind, dir, this.mip);
      if (rect) {
        const spec = BUILDINGS[kind];
        ctx.drawImage(rect.canvas, rect.sx, rect.sy, rect.sw, rect.sh, x, y, spec.width, spec.height);
        // 고스트·붙여넣기용 벨트 쉐브론
        if (isBeltShape(kind)) {
          const prevAlpha = ctx.globalAlpha;
          ctx.strokeStyle = kind === 'fast_belt' ? COLORS.fastChevron : COLORS.beltChevron;
          ctx.lineWidth = Math.max(px * 1.5, 0.06);
          ctx.globalAlpha = prevAlpha * 0.5;
          ctx.beginPath();
          this.chevronPoint(x + 0.5, y + 0.5, dir, -0.2, 0.1, true);
          this.chevronPoint(x + 0.5, y + 0.5, dir, 0, -0.06, false);
          this.chevronPoint(x + 0.5, y + 0.5, dir, 0.2, 0.1, false);
          ctx.stroke();
          ctx.globalAlpha = prevAlpha;
          return;
        }
        // 가동·회전·발광 오버레이(레이어 분리)
        const rotBody = ROTATE_BODY_KINDS.has(kind);
        if (kind === 'miner' || kind === 'electric_miner') {
          const ov = atlas.overlayRect(kind === 'miner' ? 'drill_burner' : 'drill_electric', this.mip);
          if (ov) {
            this.computeAnchor(x, y, dir, rect, rotBody);
            this.drawRotatedOverlay(ov, this.anchorX, this.anchorY, rect.anchorR, active ? t * (kind === 'miner' ? 0.35 : 0.7) : 0);
          }
        } else if (kind === 'assembler' || kind === 'electric_assembler' || kind === 'advanced_assembler') {
          const ov = atlas.overlayRect(kind === 'assembler' ? 'gear_assembler' : 'gear_electric', this.mip);
          if (ov) {
            const n = spec.width;
            this.computeAnchor(x, y, dir, rect, rotBody, n);
            this.drawRotatedOverlay(ov, this.anchorX, this.anchorY, rect.anchorR * n, active ? t * (kind === 'assembler' ? 0.12 : kind === 'electric_assembler' ? 0.18 : 0.24) : 0);
          }
        } else if (active && (kind === 'furnace' || kind === 'generator')) {
          const ov = atlas.overlayRect(kind === 'furnace' ? 'glow_furnace' : 'glow_generator', this.mip);
          if (ov) {
            this.computeAnchor(x, y, dir, rect, rotBody);
            const r = rect.anchorR * 1.2;
            const prevAlpha = ctx.globalAlpha;
            ctx.globalAlpha = prevAlpha * (0.72 + 0.28 * Math.sin(t * (kind === 'furnace' ? 0.6 : 0.5)));
            ctx.drawImage(ov.canvas, ov.sx, ov.sy, ov.sw, ov.sh, this.anchorX - r, this.anchorY - r, r * 2, r * 2);
            ctx.globalAlpha = prevAlpha;
          }
        }
        return;
      }
    }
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
      case 'fast_belt': {
        ctx.fillStyle = COLORS.beltBase;
        ctx.fillRect(x + 0.06, y + 0.06, 0.88, 0.88);
        ctx.save();
        ctx.translate(x + 0.5, y + 0.5);
        ctx.rotate(dir * HALF_PI);
        ctx.fillStyle = COLORS.fastBeltEdge;
        ctx.fillRect(-0.44, -0.5, 0.08, 1);
        ctx.fillRect(0.36, -0.5, 0.08, 1);
        ctx.strokeStyle = COLORS.fastChevron;
        ctx.lineWidth = Math.max(px * 1.5, 0.06);
        ctx.globalAlpha *= 0.6;
        ctx.beginPath();
        for (let k = 0; k < 2; k++) {
          const yy = k === 0 ? -0.2 : 0.15;
          ctx.moveTo(-0.2, yy + 0.1);
          ctx.lineTo(0, yy - 0.06);
          ctx.lineTo(0.2, yy + 0.1);
        }
        ctx.stroke();
        ctx.restore();
        break;
      }
      case 'filter_splitter': {
        ctx.fillStyle = COLORS.beltBase;
        ctx.fillRect(x + 0.06, y + 0.06, 0.88, 0.88);
        ctx.save();
        ctx.translate(x + 0.5, y + 0.5);
        ctx.rotate(dir * HALF_PI);
        ctx.fillStyle = COLORS.filterSplitter;
        ctx.fillRect(-0.34, -0.34, 0.68, 0.68);
        ctx.strokeStyle = COLORS.filterMesh;
        ctx.lineWidth = Math.max(px * 1.5, 0.06);
        ctx.beginPath();
        // 후면 입력 → 정면(선별)·좌/우(나머지)
        ctx.moveTo(0, 0.32);
        ctx.lineTo(0, -0.3);
        ctx.moveTo(-0.1, -0.2);
        ctx.lineTo(0, -0.32);
        ctx.lineTo(0.1, -0.2);
        ctx.moveTo(-0.3, 0.05);
        ctx.lineTo(0.3, 0.05);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0.05, 0.13, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        break;
      }
      case 'advanced_assembler': {
        ctx.fillStyle = COLORS.advAssembler;
        ctx.fillRect(x + 0.08, y + 0.08, 1.84, 1.84);
        ctx.strokeStyle = COLORS.advAssemblerGear;
        ctx.lineWidth = Math.max(px * 1.5, 0.05);
        ctx.strokeRect(x + 0.2, y + 0.2, 1.6, 1.6);
        ctx.save();
        ctx.translate(x + 1, y + 1);
        ctx.rotate(active ? t * 0.24 : 0);
        ctx.fillStyle = COLORS.advAssemblerGear;
        for (let k = 0; k < 10; k++) {
          ctx.rotate(Math.PI / 5);
          ctx.fillRect(-0.06, -0.56, 0.12, 0.18);
        }
        ctx.beginPath();
        ctx.arc(0, 0, 0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = COLORS.advAssembler;
        ctx.beginPath();
        ctx.arc(0, 0, 0.15, 0, Math.PI * 2);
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
      case 'belt_sensor': {
        this.drawShape('belt', x, y, dir, t, active, px);
        this.drawSensorRing(x, y);
        break;
      }
      case 'logic_gate': {
        ctx.fillStyle = COLORS.gate;
        ctx.fillRect(x + 0.1, y + 0.1, 0.8, 0.8);
        ctx.save();
        ctx.translate(x + 0.5, y + 0.5);
        ctx.rotate(dir * HALF_PI);
        // 좌(A)·우(B) 입력 단자, 정면(-y) 출력 단자
        ctx.fillStyle = COLORS.gateMark;
        ctx.fillRect(-0.44, -0.06, 0.14, 0.12);
        ctx.fillRect(0.3, -0.06, 0.14, 0.12);
        ctx.fillRect(-0.06, -0.46, 0.12, 0.16);
        ctx.strokeStyle = COLORS.gateMark;
        ctx.lineWidth = Math.max(px * 1.5, 0.05);
        ctx.beginPath();
        ctx.moveTo(-0.22, 0.24);
        ctx.lineTo(-0.22, -0.02);
        ctx.quadraticCurveTo(0, -0.3, 0.22, -0.02);
        ctx.lineTo(0.22, 0.24);
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
        break;
      }
      case 'chest_sensor': {
        ctx.fillStyle = COLORS.stockSensor;
        ctx.fillRect(x + 0.12, y + 0.12, 0.76, 0.76);
        ctx.save();
        ctx.translate(x + 0.5, y + 0.5);
        ctx.rotate(dir * HALF_PI);
        // 정면(-y) 판독 프로브 + 재고 막대 3개
        ctx.fillStyle = COLORS.stockBar;
        ctx.fillRect(-0.08, -0.48, 0.16, 0.2);
        ctx.fillRect(-0.28, 0.12, 0.12, 0.2);
        ctx.fillRect(-0.06, 0.02, 0.12, 0.3);
        ctx.fillRect(0.16, -0.08, 0.12, 0.4);
        ctx.restore();
        break;
      }
      case 'drone_port': {
        ctx.fillStyle = COLORS.port;
        ctx.fillRect(x + 0.06, y + 0.06, 0.88, 0.88);
        ctx.strokeStyle = COLORS.portPad;
        ctx.lineWidth = Math.max(px * 1.5, 0.05);
        ctx.beginPath();
        ctx.arc(x + 0.5, y + 0.45, 0.28, 0, Math.PI * 2);
        ctx.moveTo(x + 0.38, y + 0.3);
        ctx.lineTo(x + 0.38, y + 0.6);
        ctx.moveTo(x + 0.62, y + 0.3);
        ctx.lineTo(x + 0.62, y + 0.6);
        ctx.moveTo(x + 0.38, y + 0.45);
        ctx.lineTo(x + 0.62, y + 0.45);
        ctx.stroke();
        break;
      }
      case 'provider_chest':
      case 'requester_chest': {
        const prov = kind === 'provider_chest';
        ctx.fillStyle = prov ? COLORS.provider : COLORS.requester;
        ctx.fillRect(x + 0.1, y + 0.14, 0.8, 0.72);
        ctx.fillStyle = prov ? COLORS.providerBand : COLORS.requesterBand;
        ctx.fillRect(x + 0.1, y + 0.4, 0.8, 0.08);
        ctx.fillRect(x + 0.45, y + 0.34, 0.1, 0.2);
        break;
      }
    }
  }

  /** 출력 방향 화살표: 1×1은 타일 중앙, 다중 타일 설비는 출력 포트 쪽 점유 칸(앞-왼쪽)에 표시 */
  private drawOutputArrow(kind: BuildingKind, x: number, y: number, dir: Direction, px: number): void {
    if (BUILDINGS[kind].width === 1) {
      this.drawArrow(x, y, dir, px);
      return;
    }
    const p = this.port;
    // outputPort는 종류·좌표·방향만 읽는다(고스트는 미배치 상태)
    const probe = this.portProbe;
    probe.kind = kind;
    probe.x = x;
    probe.y = y;
    probe.dir = dir;
    outputPort(probe, p);
    this.drawArrow(p.fromX, p.fromY, dir, px);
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
    if (this.useSprites && this.lastScale >= 10) {
      const rect = this.atlas!.itemRect(item, this.mip);
      if (rect) {
        const hr = r * 1.32;
        ctx.drawImage(rect.canvas, rect.sx, rect.sy, rect.sw, rect.sh, cx - hr, cy - hr, hr * 2, hr * 2);
        return;
      }
    }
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
