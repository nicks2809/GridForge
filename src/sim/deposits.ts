import { DEPOSIT_MAX, DEPOSIT_MIN, EXPLORE_BASE_COST, EXPLORE_COST_STEP, MAP_PRESETS, RESOURCE_BY_CODE, resourceCode } from './registry';
import { hubOrigin, mulberry32 } from './worldGen';
import type { Exploration, ItemStacks, MapPresetId, ResourceType, WorldState } from './types';

/**
 * 유한 매장량과 신규 패치 탐사(결정론, DOM 비의존).
 *
 * - 타일 용량 = 시드·타일 인덱스 해시로 정해지는 DEPOSIT_MIN..DEPOSIT_MAX(파생, 세이브 미포함).
 * - 잔여 = 용량 − `world.mined[idx]`. 잔여 0인 타일은 자원 코드를 유지하지만 채굴할 수 없다(고갈).
 * - 샌드박스에서는 채굴량을 누적하지 않는다(무한 매장량). 이미 고갈된 타일은 그대로 고갈 상태다.
 * - 탐사: 결정론적 후보 위치 중 점유·기존 자원이 가장 적은 곳에 자원 코드 0인 칸에만 패치를 찍는다.
 *   결과(자원·중심·반경)를 `world.explorations`에 기록하고, 로드 시 기본 지형 위에 순서대로 재현한다.
 */

/** 정수 해시(시드·인덱스 → 32비트) */
function hash32(seed: number, i: number): number {
  let h = (seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** 시드 기반 타일별 매장 용량 배열(파생 상태). 프리셋 배율 적용(표준 = 기존과 동일). */
export function computeDepositCaps(seed: number, width: number, height: number, preset: MapPresetId = 'standard'): Uint16Array {
  const n = width * height;
  const caps = new Uint16Array(n);
  const span = DEPOSIT_MAX - DEPOSIT_MIN + 1;
  const mul = MAP_PRESETS[preset].depositMul;
  for (let i = 0; i < n; i++) caps[i] = Math.floor((DEPOSIT_MIN + (hash32(seed, i) % span)) * mul);
  return caps;
}

/** 타일 잔여 매장량(자원 없음 = 0) */
export function remainingAt(world: WorldState, idx: number): number {
  if ((world.resources[idx] ?? 0) === 0) return 0;
  return Math.max(0, world.depositCap[idx]! - world.mined[idx]!);
}

/** 고갈되지 않은 자원 타일의 자원(없거나 고갈이면 null) */
export function minableResourceAt(world: WorldState, idx: number): ResourceType | null {
  const code = world.resources[idx] ?? 0;
  if (code === 0 || world.mined[idx]! >= world.depositCap[idx]!) return null;
  return RESOURCE_BY_CODE[code] ?? null;
}

/** 채굴 1회 기록(샌드박스는 무한 매장량이므로 누적하지 않음) */
export function recordMining(world: WorldState, idx: number): void {
  if (!world.sandbox) world.mined[idx] = world.mined[idx]! + 1;
}

/** 자원 종류별 맵 전체 잔여 매장량 */
export function totalRemaining(world: WorldState, resource: ResourceType): number {
  const code = resourceCode(resource);
  let total = 0;
  const n = world.width * world.height;
  for (let i = 0; i < n; i++) if (world.resources[i] === code) total += remainingAt(world, i);
  return total;
}

/** 전 자원 종류의 맵 전체 잔여 매장량을 1회 스캔으로 집계한다(HUD 갱신용). */
export function remainingByResource(world: WorldState): Record<ResourceType, number> {
  let iron = 0;
  let copper = 0;
  let coal = 0;
  const res = world.resources;
  const cap = world.depositCap;
  const mined = world.mined;
  const n = world.width * world.height;
  for (let i = 0; i < n; i++) {
    const code = res[i]!;
    if (code === 0) continue;
    const rem = cap[i]! - mined[i]!;
    if (rem <= 0) continue;
    if (code === 1) iron += rem;
    else if (code === 2) copper += rem;
    else if (code === 3) coal += rem;
  }
  return { iron_ore: iron, copper_ore: copper, coal };
}

/** 다음 탐사 비용(해당 자원 잔여 매장량이 0이면 무료 — 고갈 소프트락 방지) */
export function explorationCost(world: WorldState, resource: ResourceType, remaining?: number): ItemStacks {
  if ((remaining ?? totalRemaining(world, resource)) === 0) return {};
  return { iron_plate: EXPLORE_BASE_COST + EXPLORE_COST_STEP * world.explorations.length };
}

const HUB_CLEAR = 3;
const MIN_HUB_DIST = 10;
const EDGE_MARGIN = 3;
const CANDIDATES = 12;

function inHubClear(world: WorldState, x: number, y: number): boolean {
  const hub = hubOrigin(world.width, world.height);
  return x >= hub.x - HUB_CLEAR && x <= hub.x + 1 + HUB_CLEAR && y >= hub.y - HUB_CLEAR && y <= hub.y + 1 + HUB_CLEAR;
}

/**
 * 패치 찍기(자원 코드 0인 칸만, 허브 주변 제외). 순번 index의 전용 난수열로 경계 노이즈를 만든다.
 * @returns 새로 자원이 된 칸 수
 */
export function stampExploration(world: WorldState, e: Exploration, index: number, dryRun = false): number {
  const rng = mulberry32((world.seed ^ Math.imul(index + 1, 0x7feb352d) ^ 0x51ed270b) >>> 0);
  const code = resourceCode(e.resource);
  const r = Math.ceil(e.radius + 1);
  let stamped = 0;
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const threshold = e.radius + (rng() - 0.5) * 1.4; // 위치와 무관하게 동일 순서로 소비(재현성)
      const x = e.x + dx;
      const y = e.y + dy;
      if (x < 0 || y < 0 || x >= world.width || y >= world.height) continue;
      if (Math.sqrt(dx * dx + dy * dy) > threshold) continue;
      const idx = y * world.width + x;
      if (world.resources[idx] !== 0 || inHubClear(world, x, y)) continue;
      if (!dryRun) {
        world.resources[idx] = code;
        world.mined[idx] = 0;
      }
      stamped++;
    }
  }
  return stamped;
}

/**
 * 탐사 위치 선정(비용 처리는 호출자 담당). 점유 칸·기존 자원 칸이 가장 적고 새 자원 칸이 많은 후보를 고른다.
 * 찍을 수 있는 칸이 없으면 null.
 */
export function planExploration(world: WorldState, resource: ResourceType): Exploration | null {
  const index = world.explorations.length;
  const rng = mulberry32((world.seed ^ Math.imul(index + 1, 0x5bd1e995)) >>> 0);
  const hub = hubOrigin(world.width, world.height);
  const hcx = hub.x + 0.5;
  const hcy = hub.y + 0.5;
  let best: Exploration | null = null;
  let bestScore = Infinity;
  for (let c = 0; c < CANDIDATES; c++) {
    const x = EDGE_MARGIN + Math.floor(rng() * Math.max(1, world.width - 2 * EDGE_MARGIN));
    const y = EDGE_MARGIN + Math.floor(rng() * Math.max(1, world.height - 2 * EDGE_MARGIN));
    const radius = 2.5 + Math.round(rng() * 10) / 10;
    if (Math.hypot(x - hcx, y - hcy) < MIN_HUB_DIST) continue;
    const e: Exploration = { resource, x, y, radius };
    const fresh = stampExploration(world, e, index, true);
    if (fresh === 0) continue;
    let occupied = 0;
    const r = Math.ceil(radius);
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const tx = x + dx;
        const ty = y + dy;
        if (tx < 0 || ty < 0 || tx >= world.width || ty >= world.height) continue;
        if (world.occupancy[ty * world.width + tx] !== 0) occupied++;
      }
    }
    const score = occupied * 4 - fresh;
    if (score < bestScore) {
      bestScore = score;
      best = e;
    }
  }
  return best;
}
