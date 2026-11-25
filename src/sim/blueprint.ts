import { BUILDINGS, RECIPES, isBuildingKind, isMachineKind, isRecipeId, recipeClassOf } from './registry';
import { addStacks, buildCostOf } from './economy';
import { isDirection, rotateCW } from './types';
import type { SimulationEngine } from './engine';
import type { BuildingKind, Direction, ItemStacks, RecipeId, WorldState } from './types';

/**
 * 청사진: 건물 배치 패턴(상대 좌표)의 복사/회전/붙여넣기 및 JSON 문자열 공유.
 * 모든 배치 가능 건물은 1×1이므로 회전은 좌표·방향 변환만으로 충분하다(허브는 제외).
 */

export interface BlueprintEntry {
  kind: BuildingKind;
  dx: number;
  dy: number;
  dir: Direction;
  /** 생산 설비 레시피(null = 기본값/자동) */
  recipe: RecipeId | null;
}

export interface Blueprint {
  width: number;
  height: number;
  /** dy, dx 오름차순(결정론적 배치 순서) */
  entries: BlueprintEntry[];
}

export const BLUEPRINT_FORMAT = 'gridforge-blueprint';
export const BLUEPRINT_VERSION = 1;
export const BLUEPRINT_MAX_SIZE = 64;
export const BLUEPRINT_MAX_ENTRIES = 4096;

function sortEntries(entries: BlueprintEntry[]): BlueprintEntry[] {
  return entries.sort((a, b) => a.dy - b.dy || a.dx - b.dx);
}

/**
 * 사각 영역(양 끝 포함, 순서 무관)의 건물을 청사진으로 캡처한다.
 * 결과는 실제 건물의 경계 상자로 잘라낸다. 캡처할 건물이 없으면 null.
 */
export function captureBlueprint(world: WorldState, ax: number, ay: number, bx: number, by: number): Blueprint | null {
  const x0 = Math.max(0, Math.min(ax, bx));
  const y0 = Math.max(0, Math.min(ay, by));
  const x1 = Math.min(world.width - 1, Math.max(ax, bx));
  const y1 = Math.min(world.height - 1, Math.max(ay, by));
  const picked: BlueprintEntry[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of world.buildingList) {
    if (!BUILDINGS[b.kind].placeable) continue;
    if (b.x < x0 || b.x > x1 || b.y < y0 || b.y > y1) continue;
    picked.push({ kind: b.kind, dx: b.x, dy: b.y, dir: b.dir, recipe: isMachineKind(b.kind) ? b.recipe : null });
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x);
    maxY = Math.max(maxY, b.y);
  }
  if (picked.length === 0) return null;
  for (const e of picked) {
    e.dx -= minX;
    e.dy -= minY;
  }
  return { width: maxX - minX + 1, height: maxY - minY + 1, entries: sortEntries(picked) };
}

/** 시계 방향 90° 회전한 새 청사진(입력 비변경). (dx, dy) → (h-1-dy, dx) */
export function rotateBlueprint(bp: Blueprint): Blueprint {
  const entries = bp.entries.map((e) => ({
    kind: e.kind,
    dx: bp.height - 1 - e.dy,
    dy: e.dx,
    dir: BUILDINGS[e.kind].rotatable ? rotateCW(e.dir) : e.dir,
    recipe: e.recipe,
  }));
  return { width: bp.height, height: bp.width, entries: sortEntries(entries) };
}

/** 청사진 총 건설 비용 */
export function blueprintCost(bp: Blueprint): ItemStacks {
  const total: ItemStacks = {};
  for (const e of bp.entries) addStacks(total, buildCostOf(e.kind));
  return total;
}

export function serializeBlueprint(bp: Blueprint): string {
  return JSON.stringify({
    format: BLUEPRINT_FORMAT,
    version: BLUEPRINT_VERSION,
    width: bp.width,
    height: bp.height,
    entries: bp.entries.map((e) => [e.kind, e.dx, e.dy, e.dir, e.recipe]),
  });
}

export type BlueprintParseResult = { ok: true; blueprint: Blueprint } | { ok: false; error: string };

function isIntIn(v: unknown, lo: number, hi: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
}

/** 청사진 문자열 파싱(손상 방어: 형식·버전·크기·좌표·종류·레시피·중복 검증) */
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
  if (d.version !== BLUEPRINT_VERSION) return fail(`지원하지 않는 청사진 버전: ${String(d.version)}`);
  if (!isIntIn(d.width, 1, BLUEPRINT_MAX_SIZE) || !isIntIn(d.height, 1, BLUEPRINT_MAX_SIZE)) return fail('청사진 크기가 유효하지 않습니다.');
  const w = d.width;
  const h = d.height;
  if (!Array.isArray(d.entries) || d.entries.length === 0) return fail('청사진에 건물이 없습니다.');
  if (d.entries.length > BLUEPRINT_MAX_ENTRIES) return fail(`청사진 건물 수가 상한(${BLUEPRINT_MAX_ENTRIES})을 넘습니다.`);
  const seen = new Set<number>();
  const entries: BlueprintEntry[] = [];
  for (let i = 0; i < d.entries.length; i++) {
    const t = d.entries[i] as unknown;
    if (!Array.isArray(t) || t.length !== 5) return fail(`entries[${i}] 형식 오류`);
    const [kind, dx, dy, dir, recipe] = t as unknown[];
    if (!isBuildingKind(kind) || !BUILDINGS[kind].placeable) return fail(`entries[${i}]: 배치할 수 없는 건물 '${String(kind)}'`);
    if (!isIntIn(dx, 0, w - 1) || !isIntIn(dy, 0, h - 1)) return fail(`entries[${i}]: 좌표가 범위를 벗어났습니다.`);
    if (!isDirection(dir)) return fail(`entries[${i}]: 방향이 유효하지 않습니다.`);
    if (recipe !== null) {
      if (!isRecipeId(recipe) || !isMachineKind(kind) || RECIPES[recipe].machine !== recipeClassOf(kind)) {
        return fail(`entries[${i}]: 레시피가 유효하지 않습니다.`);
      }
    }
    const key = dy * BLUEPRINT_MAX_SIZE + dx;
    if (seen.has(key)) return fail(`entries[${i}]: 같은 칸에 건물이 중복되었습니다.`);
    seen.add(key);
    entries.push({ kind, dx, dy, dir: BUILDINGS[kind].rotatable ? dir : 0, recipe: recipe as RecipeId | null });
  }
  return { ok: true, blueprint: { width: w, height: h, entries: sortEntries(entries) } };
}

export type PastePlan = { ok: true; cost: ItemStacks } | { ok: false; reason: string };

/**
 * 붙여넣기 사전 검증(all-or-nothing): 모든 엔트리가 배치 가능(해금·지형·겹침)하고
 * 레시피가 해금되어 있으며 총비용(벨트 방향 교체 제외)을 감당할 수 있어야 한다.
 */
export function planPaste(engine: SimulationEngine, bp: Blueprint, ox: number, oy: number): PastePlan {
  const cost: ItemStacks = {};
  let blocked = 0;
  let firstReason = '';
  for (const e of bp.entries) {
    const x = ox + e.dx;
    const y = oy + e.dy;
    const r = engine.canPlace(e.kind, x, y, { ignoreCost: true });
    if (!r.ok) {
      if (blocked === 0) firstReason = `(${x}, ${y}) ${r.reason}`;
      blocked++;
      continue;
    }
    if (e.recipe !== null && !engine.isRecipeUnlocked(e.recipe)) {
      if (blocked === 0) firstReason = `(${x}, ${y}) ${engine.recipeLockReason(e.recipe) ?? '레시피 잠김'}`;
      blocked++;
      continue;
    }
    const existing = engine.getBuildingAt(x, y);
    if (!(existing && existing.kind === 'belt' && e.kind === 'belt')) addStacks(cost, buildCostOf(e.kind));
  }
  if (blocked > 0) return { ok: false, reason: blocked > 1 ? `${firstReason} 외 ${blocked - 1}칸 배치 불가` : firstReason };
  const shortage = engine.shortageOf(cost);
  if (shortage !== null) return { ok: false, reason: shortage };
  return { ok: true, cost };
}
