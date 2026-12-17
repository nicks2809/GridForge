import {
  BUILDINGS,
  WIRE_COST,
  buildingConfigOf,
  isBuildingKind,
  isInPlaceReplace,
  isMachineKind,
  isRecipeAllowed,
  isRecipeId,
  isValidConfig,
} from './registry';
import { addStacks, buildCostOf } from './economy';
import { isDirection, rotateCW } from './types';
import type { SimulationEngine } from './engine';
import type { BuildingConfig, BuildingKind, Direction, ItemStacks, RecipeId, WorldState } from './types';

/**
 * 청사진: 건물 배치 패턴(상대 좌표)·건물 설정·신호선의 복사/회전/붙여넣기 및 JSON 문자열 공유.
 * 회전은 점유 영역(다중 타일 설비 포함) 기준 좌표 변환 + 회전 가능 건물 방향 +1이다(허브는 제외).
 * 게이트 좌/우 입력·재고 센서 정면·필터 분배기 정면/측면·다중 타일 출력 포트는 `dir` 기준 상대 의미이므로 회전해도 설정은 그대로 유효하다.
 */

export interface BlueprintEntry {
  kind: BuildingKind;
  dx: number;
  dy: number;
  dir: Direction;
  /** 생산 설비 레시피(null = 기본값/자동) */
  recipe: RecipeId | null;
  /** 건물 설정(종류별 적용 항목만, 빈 객체 = 기본값) */
  config: BuildingConfig;
}

export interface BlueprintWire {
  dx: number;
  dy: number;
}

export interface Blueprint {
  width: number;
  height: number;
  /** dy, dx 오름차순(결정론적 배치 순서) */
  entries: BlueprintEntry[];
  /** 신호선 칸(dy, dx 오름차순) */
  wires: BlueprintWire[];
}

export const BLUEPRINT_FORMAT = 'gridforge-blueprint';
/** 직렬화 버전(파서는 1·2 모두 수락) */
export const BLUEPRINT_VERSION = 2;
export const BLUEPRINT_MAX_SIZE = 64;
export const BLUEPRINT_MAX_ENTRIES = 4096;
export const BLUEPRINT_MAX_WIRES = BLUEPRINT_MAX_SIZE * BLUEPRINT_MAX_SIZE;

const CONFIG_KEYS: ReadonlyArray<keyof BuildingConfig> = ['filter', 'amount', 'gateOp', 'control'];

function byRowCol(a: { dx: number; dy: number }, b: { dx: number; dy: number }): number {
  return a.dy - b.dy || a.dx - b.dx;
}

function hasConfig(c: BuildingConfig): boolean {
  return CONFIG_KEYS.some((k) => c[k] !== undefined);
}

/**
 * 사각 영역(양 끝 포함, 순서 무관)의 건물·건물 설정·신호선을 청사진으로 캡처한다.
 * 결과는 건물과 신호선 합집합의 경계 상자로 잘라낸다. 캡처할 대상이 없으면 null.
 */
export function captureBlueprint(world: WorldState, ax: number, ay: number, bx: number, by: number): Blueprint | null {
  const x0 = Math.max(0, Math.min(ax, bx));
  const y0 = Math.max(0, Math.min(ay, by));
  const x1 = Math.min(world.width - 1, Math.max(ax, bx));
  const y1 = Math.min(world.height - 1, Math.max(ay, by));
  const picked: BlueprintEntry[] = [];
  const wires: BlueprintWire[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const extend = (x: number, y: number): void => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  for (const b of world.buildingList) {
    if (!BUILDINGS[b.kind].placeable) continue;
    if (b.x < x0 || b.x > x1 || b.y < y0 || b.y > y1) continue;
    picked.push({ kind: b.kind, dx: b.x, dy: b.y, dir: b.dir, recipe: isMachineKind(b.kind) ? b.recipe : null, config: buildingConfigOf(b) });
    extend(b.x, b.y);
    const spec = BUILDINGS[b.kind];
    extend(b.x + spec.width - 1, b.y + spec.height - 1);
  }
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (world.wires[y * world.width + x] !== 1) continue;
      wires.push({ dx: x, dy: y });
      extend(x, y);
    }
  }
  if (picked.length === 0 && wires.length === 0) return null;
  for (const e of picked) {
    e.dx -= minX;
    e.dy -= minY;
  }
  for (const w of wires) {
    w.dx -= minX;
    w.dy -= minY;
  }
  return { width: maxX - minX + 1, height: maxY - minY + 1, entries: picked.sort(byRowCol), wires: wires.sort(byRowCol) };
}

/** 시계 방향 90° 회전한 새 청사진(입력 비변경). 점유 영역 w×h 건물: (dx, dy) → (H − dy − h, dx), 1×1은 (H−1−dy, dx) */
export function rotateBlueprint(bp: Blueprint): Blueprint {
  const entries = bp.entries.map((e) => ({
    kind: e.kind,
    dx: bp.height - e.dy - BUILDINGS[e.kind].height,
    dy: e.dx,
    dir: BUILDINGS[e.kind].rotatable ? rotateCW(e.dir) : e.dir,
    recipe: e.recipe,
    config: { ...e.config },
  }));
  const wires = bp.wires.map((w) => ({ dx: bp.height - 1 - w.dy, dy: w.dx }));
  return { width: bp.height, height: bp.width, entries: entries.sort(byRowCol), wires: wires.sort(byRowCol) };
}

/** 청사진 총 건설 비용(건물 + 신호선) */
export function blueprintCost(bp: Blueprint): ItemStacks {
  const total: ItemStacks = {};
  for (const e of bp.entries) addStacks(total, buildCostOf(e.kind));
  for (let i = 0; i < bp.wires.length; i++) addStacks(total, WIRE_COST);
  return total;
}

function compactConfig(c: BuildingConfig): Record<string, unknown> | null {
  if (!hasConfig(c)) return null;
  const out: Record<string, unknown> = {};
  for (const k of CONFIG_KEYS) if (c[k] !== undefined) out[k] = c[k];
  return out;
}

/** 공유 문자열(v2): entries = [kind, dx, dy, dir, recipe, cfg|null], wires = [dx, dy] */
export function serializeBlueprint(bp: Blueprint): string {
  return JSON.stringify({
    format: BLUEPRINT_FORMAT,
    version: BLUEPRINT_VERSION,
    width: bp.width,
    height: bp.height,
    entries: bp.entries.map((e) => [e.kind, e.dx, e.dy, e.dir, e.recipe, compactConfig(e.config)]),
    wires: bp.wires.map((w) => [w.dx, w.dy]),
  });
}

export type BlueprintParseResult = { ok: true; blueprint: Blueprint } | { ok: false; error: string };

function isIntIn(v: unknown, lo: number, hi: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
}

function parseConfig(v: unknown, kind: BuildingKind): BuildingConfig | null {
  if (v === null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) return null;
  const raw = v as Record<string, unknown>;
  const cfg: BuildingConfig = {};
  for (const key of Object.keys(raw)) {
    if (!(CONFIG_KEYS as readonly string[]).includes(key)) return null;
    (cfg as Record<string, unknown>)[key] = raw[key];
  }
  return isValidConfig(kind, cfg) ? cfg : null;
}

/**
 * 청사진 문자열 파싱(손상 방어: 형식·버전·크기·좌표·종류·레시피·설정·신호선·중복 검증).
 * v1(5-튜플, 신호선 없음)과 v2(6-튜플 + wires)를 모두 수락한다.
 */
export function parseBlueprint(text: string): BlueprintParseResult {
  const fail = (error: string): BlueprintParseResult => ({ ok: false, error });
  let data: unknown;
  try {
    data = JSON.parse(text.trim());
  } catch {
    return fail('청사진 JSON 파싱에 실패했습니다.');
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return fail('청사진이 객체가 아닙니다.');
  const d = data as Record<string, unknown>;
  if (d.format !== BLUEPRINT_FORMAT) return fail('GridForge 청사진 형식이 아닙니다.');
  if (d.version !== 1 && d.version !== 2) return fail(`지원하지 않는 청사진 버전: ${String(d.version)}`);
  const v2 = d.version === 2;
  if (!isIntIn(d.width, 1, BLUEPRINT_MAX_SIZE) || !isIntIn(d.height, 1, BLUEPRINT_MAX_SIZE)) return fail('청사진 크기가 유효하지 않습니다.');
  const w = d.width;
  const h = d.height;
  if (!Array.isArray(d.entries)) return fail('청사진 entries가 배열이 아닙니다.');
  if (d.entries.length > BLUEPRINT_MAX_ENTRIES) return fail(`청사진 건물 수가 상한(${BLUEPRINT_MAX_ENTRIES})을 넘습니다.`);
  let rawWires: unknown[] = [];
  if (v2) {
    if (!Array.isArray(d.wires)) return fail('청사진 wires가 배열이 아닙니다.');
    if (d.wires.length > BLUEPRINT_MAX_WIRES) return fail(`청사진 신호선 수가 상한(${BLUEPRINT_MAX_WIRES})을 넘습니다.`);
    rawWires = d.wires;
  }
  if (d.entries.length === 0 && rawWires.length === 0) return fail('청사진에 건물이 없습니다.');
  const tupleLen = v2 ? 6 : 5;
  const seen = new Set<number>();
  const entries: BlueprintEntry[] = [];
  for (let i = 0; i < d.entries.length; i++) {
    const t = d.entries[i] as unknown;
    if (!Array.isArray(t) || t.length !== tupleLen) return fail(`entries[${i}] 형식 오류`);
    const [kind, dx, dy, dir, recipe, cfgRaw] = t as unknown[];
    if (!isBuildingKind(kind) || !BUILDINGS[kind].placeable) return fail(`entries[${i}]: 배치할 수 없는 건물 '${String(kind)}'`);
    const spec = BUILDINGS[kind];
    if (!isIntIn(dx, 0, w - spec.width) || !isIntIn(dy, 0, h - spec.height)) return fail(`entries[${i}]: 좌표가 범위를 벗어났습니다.`);
    if (!isDirection(dir)) return fail(`entries[${i}]: 방향이 유효하지 않습니다.`);
    if (recipe !== null) {
      if (!isRecipeId(recipe) || !isRecipeAllowed(kind, recipe)) {
        return fail(`entries[${i}]: 레시피가 유효하지 않습니다.`);
      }
    }
    const config = v2 ? parseConfig(cfgRaw, kind) : {};
    if (config === null) return fail(`entries[${i}]: 건물 설정이 유효하지 않습니다.`);
    for (let ty = 0; ty < spec.height; ty++) {
      for (let tx = 0; tx < spec.width; tx++) {
        const key = (dy + ty) * BLUEPRINT_MAX_SIZE + (dx + tx);
        if (seen.has(key)) return fail(`entries[${i}]: 같은 칸에 건물이 중복되었습니다.`);
        seen.add(key);
      }
    }
    entries.push({ kind, dx, dy, dir: BUILDINGS[kind].rotatable ? dir : 0, recipe: recipe as RecipeId | null, config });
  }
  const wireSeen = new Set<number>();
  const wires: BlueprintWire[] = [];
  for (let i = 0; i < rawWires.length; i++) {
    const t = rawWires[i];
    if (!Array.isArray(t) || t.length !== 2) return fail(`wires[${i}] 형식 오류`);
    const [dx, dy] = t as unknown[];
    if (!isIntIn(dx, 0, w - 1) || !isIntIn(dy, 0, h - 1)) return fail(`wires[${i}]: 좌표가 범위를 벗어났습니다.`);
    const key = dy * BLUEPRINT_MAX_SIZE + dx;
    if (wireSeen.has(key)) return fail(`wires[${i}]: 같은 칸에 신호선이 중복되었습니다.`);
    wireSeen.add(key);
    wires.push({ dx, dy });
  }
  return { ok: true, blueprint: { width: w, height: h, entries: entries.sort(byRowCol), wires: wires.sort(byRowCol) } };
}

export type PastePlan = { ok: true; cost: ItemStacks } | { ok: false; reason: string };

/**
 * 붙여넣기 사전 검증(all-or-nothing): 모든 엔트리가 배치 가능(해금·지형·겹침)하고
 * 레시피가 해금되어 있으며, 신호선이 해금·맵 범위 안이고, 총비용(벨트 방향 교체·기존 신호선 칸 제외)을 감당할 수 있어야 한다.
 */
export function planPaste(engine: SimulationEngine, bp: Blueprint, ox: number, oy: number): PastePlan {
  const cost: ItemStacks = {};
  let blocked = 0;
  let firstReason = '';
  const block = (x: number, y: number, reason: string): void => {
    if (blocked === 0) firstReason = `(${x}, ${y}) ${reason}`;
    blocked++;
  };
  for (const e of bp.entries) {
    const x = ox + e.dx;
    const y = oy + e.dy;
    const r = engine.canPlace(e.kind, x, y, { ignoreCost: true });
    if (!r.ok) {
      block(x, y, r.reason);
      continue;
    }
    if (e.recipe !== null && !engine.isRecipeUnlocked(e.recipe)) {
      block(x, y, engine.recipeLockReason(e.recipe) ?? '레시피 잠김');
      continue;
    }
    const existing = engine.getBuildingAt(x, y);
    if (!(existing && isInPlaceReplace(existing.kind, e.kind))) addStacks(cost, buildCostOf(e.kind));
  }
  for (const wv of bp.wires) {
    const x = ox + wv.dx;
    const y = oy + wv.dy;
    if (!engine.isInBounds(x, y)) {
      block(x, y, '맵 범위를 벗어났습니다.');
      continue;
    }
    if (engine.hasWire(x, y)) continue; // 기존 신호선은 그대로 사용(무료)
    if (!engine.isWireUnlocked()) {
      block(x, y, engine.wireLockReason());
      continue;
    }
    addStacks(cost, WIRE_COST);
  }
  if (blocked > 0) return { ok: false, reason: blocked > 1 ? `${firstReason} 외 ${blocked - 1}칸 배치 불가` : firstReason };
  const shortage = engine.shortageOf(cost);
  if (shortage !== null) return { ok: false, reason: shortage };
  return { ok: true, cost };
}
