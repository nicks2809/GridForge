import { BUILDINGS, ITEM_IDS, MAP_HEIGHT, MAP_PRESETS, MAP_WIDTH, STATS_BUCKET_COUNT, STATS_HISTORY_COUNT } from './registry';
import { createInventory } from './economy';
import { computeDepositCaps } from './deposits';
import { createResearchState } from './research';
import type { BuildingEntity, BuildingKind, Direction, HubStats, ItemId, MapPresetId, WorldState } from './types';

/** 시드 기반 32비트 PRNG(mulberry32). 반환값 범위 [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hubOrigin(width: number, height: number): { x: number; y: number } {
  return { x: Math.floor(width / 2) - 1, y: Math.floor(height / 2) - 1 };
}

/** 허브 주변 자원 비움 반경(허브 중심 기준 Chebyshev 거리) */
const HUB_CLEAR_RADIUS = 3;
/** 보장 자원 패치: 허브 중심으로부터 거리 범위 */
const GUARANTEED_MIN_DIST = 9;
const GUARANTEED_MAX_DIST = 12;
const EXTRA_PATCH_COUNT = 10;

function stampPatch(
  res: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  code: number,
  rng: () => number,
): void {
  const r = Math.ceil(radius + 1);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const d = Math.sqrt(dx * dx + dy * dy);
      const threshold = radius + (rng() - 0.5) * 1.4;
      if (d <= threshold) res[y * width + x] = code;
    }
  }
}

/**
 * 시드로부터 자원 지형을 생성한다(동일 시드·프리셋 = 동일 결과).
 * 허브 주변 3방향에 철/구리/석탄 패치를 보장한다(전 프리셋 동일). 프리셋은 원거리 추가 패치 수만 바꾼다.
 */
export function generateResources(seed: number, width = MAP_WIDTH, height = MAP_HEIGHT, preset: MapPresetId = 'standard'): Uint8Array {
  const rng = mulberry32(seed);
  const res = new Uint8Array(width * height);
  const hub = hubOrigin(width, height);
  const hcx = hub.x + 0.5;
  const hcy = hub.y + 0.5;

  // 원거리 추가 패치(보장 패치가 덮어쓰도록 먼저 배치). 개수는 면적 비례(64×64 표준 = 10개) × 프리셋 배율.
  const mul = MAP_PRESETS[preset].patchMul;
  const extraPatches = Math.max(1, Math.round((EXTRA_PATCH_COUNT * width * height * mul) / (MAP_WIDTH * MAP_HEIGHT)));
  for (let i = 0; i < extraPatches; i++) {
    const code = 1 + Math.floor(rng() * 3);
    let cx = 0;
    let cy = 0;
    for (let attempt = 0; attempt < 20; attempt++) {
      cx = Math.floor(rng() * width);
      cy = Math.floor(rng() * height);
      if (Math.hypot(cx - hcx, cy - hcy) > 16) break;
    }
    stampPatch(res, width, height, cx, cy, 2.5 + rng() * 2, code, rng);
  }

  // 보장 패치: 철(1), 구리(2), 석탄(3)을 120도 간격으로 배치
  const base = rng() * Math.PI * 2;
  for (let k = 0; k < 3; k++) {
    const angle = base + (k * Math.PI * 2) / 3;
    const dist = GUARANTEED_MIN_DIST + rng() * (GUARANTEED_MAX_DIST - GUARANTEED_MIN_DIST);
    const cx = Math.round(hcx + Math.cos(angle) * dist);
    const cy = Math.round(hcy + Math.sin(angle) * dist);
    stampPatch(res, width, height, cx, cy, 3 + rng(), k + 1, rng);
  }

  // 허브 주변 비우기
  for (let y = hub.y - HUB_CLEAR_RADIUS; y <= hub.y + 1 + HUB_CLEAR_RADIUS; y++) {
    for (let x = hub.x - HUB_CLEAR_RADIUS; x <= hub.x + 1 + HUB_CLEAR_RADIUS; x++) {
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      res[y * width + x] = 0;
    }
  }
  return res;
}

export function createEmptyStats(): HubStats {
  const delivered = {} as Record<ItemId, number>;
  const buckets = {} as Record<ItemId, number[]>;
  const history = {} as Record<ItemId, number[]>;
  for (const id of ITEM_IDS) {
    delivered[id] = 0;
    buckets[id] = new Array<number>(STATS_BUCKET_COUNT).fill(0);
    history[id] = new Array<number>(STATS_HISTORY_COUNT).fill(0);
  }
  return { delivered, buckets, bucketIndex: 0, history, historyIndex: 0 };
}

export function createBuilding(id: number, kind: BuildingKind, x: number, y: number, dir: Direction): BuildingEntity {
  return {
    id,
    kind,
    x,
    y,
    dir,
    item: null,
    progress: 0,
    input: {},
    output: {},
    fuelTicks: 0,
    recipe: kind === 'assembler' || kind === 'electric_assembler' ? 'gear' : kind === 'advanced_assembler' ? 'advanced_circuit' : null,
    splitterToggle: 0,
    cooldown: 0,
    active: false,
    inputCursor: 0,
    idleTicks: 0,
    filter: null,
    amount: kind === 'requester_chest' ? 10 : kind === 'logic_gate' ? 1 : 0,
    gateOp: kind === 'logic_gate' ? 'gt' : 'and',
    control: 0,
    signal: 0,
  };
}

/** 점유 맵에 건물 영역을 기록한다. */
export function stampOccupancy(world: WorldState, b: BuildingEntity, value: number): void {
  const spec = BUILDINGS[b.kind];
  for (let dy = 0; dy < spec.height; dy++) {
    for (let dx = 0; dx < spec.width; dx++) {
      world.occupancy[(b.y + dy) * world.width + (b.x + dx)] = value;
    }
  }
}

/**
 * 신규 월드 생성(자원 지형 + 중앙 허브 + 시작 재고).
 * @param sandbox true면 건설 비용·해금을 무시한다(헤드리스 기본값, 하위 호환).
 * @param preset 맵 프리셋(매장량 배율·추가 패치 밀도, 기본 표준)
 */
export function createWorld(seed: number, width = MAP_WIDTH, height = MAP_HEIGHT, sandbox = true, preset: MapPresetId = 'standard'): WorldState {
  const normalizedSeed = seed >>> 0;
  const world: WorldState = {
    seed: normalizedSeed,
    width,
    height,
    tick: 0,
    resources: generateResources(normalizedSeed, width, height, preset),
    occupancy: new Int32Array(width * height),
    buildings: new Map(),
    buildingList: [],
    nextId: 1,
    hubId: 0,
    stats: createEmptyStats(),
    inventory: createInventory(),
    sandbox,
    research: createResearchState(),
    wires: new Uint8Array(width * height),
    drones: [],
    nextDroneId: 1,
    mined: new Int32Array(width * height),
    explorations: [],
    preset,
    goals: { completed: [] },
    droneDeliveries: 0,
    depositCap: computeDepositCaps(normalizedSeed, width, height, preset),
    signalOff: new Uint8Array(width * height),
  };
  const origin = hubOrigin(width, height);
  const hub = createBuilding(world.nextId++, 'hub', origin.x, origin.y, 0);
  world.buildings.set(hub.id, hub);
  world.buildingList.push(hub);
  world.hubId = hub.id;
  stampOccupancy(world, hub, hub.id);
  return world;
}
