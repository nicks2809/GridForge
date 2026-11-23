import { BUILDINGS, ITEM_IDS, RECIPES, STATS_BUCKET_COUNT, isBuildingKind, isItemId, isMachineKind, isMinerKind, isRecipeId, recipeClassOf } from './registry';
import { createEmptyStats, generateResources, stampOccupancy } from './worldGen';
import { isDirection } from './types';
import type { BuildingEntity, HubStats, ItemId, ItemStacks, SaveSnapshotV2, WorldState } from './types';

export const SAVE_SCHEMA_VERSION = 2;
const MAX_MAP_SIZE = 256;

export type LoadResult = { ok: true; world: WorldState } | { ok: false; error: string };

function cloneStacks(s: ItemStacks): ItemStacks {
  const out: ItemStacks = {};
  for (const id of ITEM_IDS) {
    const v = s[id];
    if (v !== undefined && v > 0) out[id] = v;
  }
  return out;
}

function cloneBuilding(b: BuildingEntity): BuildingEntity {
  return {
    id: b.id,
    kind: b.kind,
    x: b.x,
    y: b.y,
    dir: b.dir,
    item: b.item,
    progress: b.progress,
    input: cloneStacks(b.input),
    output: cloneStacks(b.output),
    fuelTicks: b.fuelTicks,
    recipe: b.recipe,
    splitterToggle: b.splitterToggle,
    cooldown: b.cooldown,
    active: b.active,
    inputCursor: b.inputCursor,
  };
}

function cloneStats(s: HubStats): HubStats {
  const delivered = {} as Record<ItemId, number>;
  const buckets = {} as Record<ItemId, number[]>;
  for (const id of ITEM_IDS) {
    delivered[id] = s.delivered[id];
    buckets[id] = s.buckets[id].slice();
  }
  return { delivered, buckets, bucketIndex: s.bucketIndex };
}

/** 월드 상태를 JSON 직렬화 가능한 스냅샷으로 변환(자원 지형은 시드로 재생성, 전력망은 파생 상태). */
export function serializeWorld(world: WorldState): SaveSnapshotV2 {
  return {
    schemaVersion: 2,
    seed: world.seed,
    width: world.width,
    height: world.height,
    tick: world.tick,
    nextId: world.nextId,
    hubId: world.hubId,
    buildings: world.buildingList.map(cloneBuilding),
    stats: cloneStats(world.stats),
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isNonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

function isFiniteNonNeg(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

/** v1에 존재하던 아이템(마이그레이션 시 통계 보충 판단 기준) */
const V1_ITEM_IDS: readonly string[] = ['iron_ore', 'copper_ore', 'coal', 'iron_plate', 'copper_plate', 'gear'];

/**
 * v1 → v2 마이그레이션(순수 함수, 입력 비변경).
 * - 모든 건물에 inputCursor = 0 추가
 * - 통계에 v2 신규 아이템(copper_cable, circuit) 항목을 0으로 보충
 * 구조 검증은 하지 않으며(후속 v2 검증이 담당), 비정상 형태는 가능한 한 그대로 전달한다.
 */
export function migrateV1toV2(data: Record<string, unknown>): Record<string, unknown> {
  const buildings = Array.isArray(data.buildings)
    ? data.buildings.map((b) => (isRecord(b) ? { ...b, inputCursor: 0 } : b))
    : data.buildings;
  let stats = data.stats;
  if (isRecord(stats) && isRecord(stats.delivered) && isRecord(stats.buckets)) {
    const delivered: Record<string, unknown> = { ...stats.delivered };
    const buckets: Record<string, unknown> = { ...stats.buckets };
    for (const id of ITEM_IDS) {
      if (V1_ITEM_IDS.includes(id)) continue;
      if (!(id in delivered)) delivered[id] = 0;
      if (!(id in buckets)) buckets[id] = new Array<number>(STATS_BUCKET_COUNT).fill(0);
    }
    stats = { ...stats, delivered, buckets };
  }
  return { ...data, schemaVersion: 2, buildings, stats };
}

function parseStacks(v: unknown, path: string): ItemStacks | string {
  if (!isRecord(v)) return `${path}: 객체가 아닙니다.`;
  const out: ItemStacks = {};
  for (const [key, value] of Object.entries(v)) {
    if (!isItemId(key)) return `${path}: 알 수 없는 아이템 '${key}'`;
    if (!isNonNegInt(value)) return `${path}.${key}: 음이 아닌 정수가 아닙니다.`;
    if (value > 0) out[key] = value;
  }
  return out;
}

function parseBuilding(v: unknown, idx: number): BuildingEntity | string {
  const p = `buildings[${idx}]`;
  if (!isRecord(v)) return `${p}: 객체가 아닙니다.`;
  if (!isNonNegInt(v.id) || v.id === 0) return `${p}.id가 유효하지 않습니다.`;
  if (!isBuildingKind(v.kind)) return `${p}.kind가 유효하지 않습니다.`;
  if (!isNonNegInt(v.x) || !isNonNegInt(v.y)) return `${p} 좌표가 유효하지 않습니다.`;
  if (!isDirection(v.dir)) return `${p}.dir가 유효하지 않습니다.`;
  if (v.item !== null && !isItemId(v.item)) return `${p}.item이 유효하지 않습니다.`;
  if (!isFiniteNonNeg(v.progress)) return `${p}.progress가 유효하지 않습니다.`;
  const input = parseStacks(v.input, `${p}.input`);
  if (typeof input === 'string') return input;
  const output = parseStacks(v.output, `${p}.output`);
  if (typeof output === 'string') return output;
  if (!isNonNegInt(v.fuelTicks)) return `${p}.fuelTicks가 유효하지 않습니다.`;
  if (v.recipe !== null && !isRecipeId(v.recipe)) return `${p}.recipe가 유효하지 않습니다.`;
  if (v.recipe !== null && (!isMachineKind(v.kind) || RECIPES[v.recipe].machine !== recipeClassOf(v.kind))) {
    return `${p}.recipe가 건물 종류와 맞지 않습니다.`;
  }
  if (v.splitterToggle !== 0 && v.splitterToggle !== 1) return `${p}.splitterToggle이 유효하지 않습니다.`;
  if (!isFiniteNonNeg(v.cooldown)) return `${p}.cooldown이 유효하지 않습니다.`;
  if (typeof v.active !== 'boolean') return `${p}.active가 유효하지 않습니다.`;
  if (!isDirection(v.inputCursor)) return `${p}.inputCursor가 유효하지 않습니다.`;
  return {
    id: v.id,
    kind: v.kind,
    x: v.x,
    y: v.y,
    dir: v.dir,
    item: v.item,
    progress: v.progress,
    input,
    output,
    fuelTicks: v.fuelTicks,
    recipe: v.recipe,
    splitterToggle: v.splitterToggle,
    cooldown: v.cooldown,
    active: v.active,
    inputCursor: v.inputCursor,
  };
}

function parseStats(v: unknown): HubStats | string {
  if (!isRecord(v)) return 'stats: 객체가 아닙니다.';
  if (!isRecord(v.delivered) || !isRecord(v.buckets)) return 'stats 구조가 유효하지 않습니다.';
  if (!isNonNegInt(v.bucketIndex) || v.bucketIndex >= STATS_BUCKET_COUNT) return 'stats.bucketIndex가 유효하지 않습니다.';
  const stats = createEmptyStats();
  for (const id of ITEM_IDS) {
    const d = v.delivered[id];
    if (!isNonNegInt(d)) return `stats.delivered.${id}가 유효하지 않습니다.`;
    stats.delivered[id] = d;
    const bucket = v.buckets[id];
    if (!Array.isArray(bucket) || bucket.length !== STATS_BUCKET_COUNT || !bucket.every(isNonNegInt)) {
      return `stats.buckets.${id}가 유효하지 않습니다.`;
    }
    stats.buckets[id] = bucket.slice();
  }
  stats.bucketIndex = v.bucketIndex;
  return stats;
}

/**
 * 손상 방어 역직렬화. v1은 migrateV1toV2로 변환 후 v2 규칙으로 검증한다.
 * 스키마 버전, 좌표 범위, 레지스트리 ID, 점유 충돌, 허브 유일성, 채굴기 자원 위치를 검증하며
 * 실패 시 예외 대신 오류 메시지를 반환한다.
 */
export function deserializeWorld(raw: unknown): LoadResult {
  const fail = (error: string): LoadResult => ({ ok: false, error });
  if (!isRecord(raw)) return fail('세이브 데이터가 객체가 아닙니다.');
  const data = raw.schemaVersion === 1 ? migrateV1toV2(raw) : raw;
  if (data.schemaVersion !== SAVE_SCHEMA_VERSION) return fail(`지원하지 않는 schemaVersion: ${String(raw.schemaVersion)}`);
  if (!isNonNegInt(data.seed) || data.seed > 0xffffffff) return fail('seed가 유효하지 않습니다.');
  const { width, height } = data;
  if (!isNonNegInt(width) || !isNonNegInt(height) || width < 4 || height < 4 || width > MAX_MAP_SIZE || height > MAX_MAP_SIZE) {
    return fail('맵 크기가 유효하지 않습니다.');
  }
  if (!isNonNegInt(data.tick)) return fail('tick이 유효하지 않습니다.');
  if (!isNonNegInt(data.nextId) || data.nextId < 1) return fail('nextId가 유효하지 않습니다.');
  if (!isNonNegInt(data.hubId)) return fail('hubId가 유효하지 않습니다.');
  if (!Array.isArray(data.buildings)) return fail('buildings가 배열이 아닙니다.');
  const stats = parseStats(data.stats);
  if (typeof stats === 'string') return fail(stats);

  const world: WorldState = {
    seed: data.seed,
    width,
    height,
    tick: data.tick,
    resources: generateResources(data.seed, width, height),
    occupancy: new Int32Array(width * height),
    buildings: new Map(),
    buildingList: [],
    nextId: data.nextId,
    hubId: data.hubId,
    stats,
  };

  let hubCount = 0;
  for (let i = 0; i < data.buildings.length; i++) {
    const b = parseBuilding(data.buildings[i], i);
    if (typeof b === 'string') return fail(b);
    if (b.id >= world.nextId) return fail(`buildings[${i}].id가 nextId 이상입니다.`);
    if (world.buildings.has(b.id)) return fail(`buildings[${i}].id가 중복되었습니다.`);
    const spec = BUILDINGS[b.kind];
    if (b.x + spec.width > width || b.y + spec.height > height) return fail(`buildings[${i}]가 맵 범위를 벗어났습니다.`);
    for (let dy = 0; dy < spec.height; dy++) {
      for (let dx = 0; dx < spec.width; dx++) {
        if (world.occupancy[(b.y + dy) * width + (b.x + dx)] !== 0) return fail(`buildings[${i}]가 다른 건물과 겹칩니다.`);
      }
    }
    if (isMinerKind(b.kind) && world.resources[b.y * width + b.x] === 0) return fail(`buildings[${i}] 채굴기가 자원 타일 위에 있지 않습니다.`);
    if (b.kind === 'hub') {
      hubCount++;
      if (b.id !== world.hubId) return fail('허브 id가 hubId와 일치하지 않습니다.');
    }
    world.buildings.set(b.id, b);
    world.buildingList.push(b);
    stampOccupancy(world, b, b.id);
  }
  if (hubCount !== 1) return fail('허브가 정확히 1개 존재해야 합니다.');
  world.buildingList.sort((a, b) => a.id - b.id);
  return { ok: true, world };
}

/** JSON 문자열 파싱 + 역직렬화 */
export function parseSave(json: string): LoadResult {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { ok: false, error: 'JSON 파싱에 실패했습니다.' };
  }
  return deserializeWorld(data);
}
