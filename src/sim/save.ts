import {
  BUILDINGS,
  CHEST_CAPACITY,
  DRONE_CAPACITY,
  DRONE_ENERGY_MAX,
  GATE_CONST_MAX,
  ITEM_IDS,
  RESEARCH,
  RESEARCH_IDS,
  RESOURCE_BY_CODE,
  STATS_BUCKET_COUNT,
  STATS_HISTORY_COUNT,
  hasFilter,
  isBuildingKind,
  isControllable,
  isGateOp,
  isGoalId,
  isItemId,
  isMapPresetId,
  isMinerKind,
  isRecipeAllowed,
  isRecipeId,
  isResearchId,
} from './registry';
import { createEmptyStats, generateResources, stampOccupancy } from './worldGen';
import { createResearchState } from './research';
import { computeDepositCaps, stampExploration } from './deposits';
import { isDirection } from './types';
import type {
  BuildingEntity,
  DronePhase,
  DroneState,
  Exploration,
  GoalId,
  GoalState,
  HubStats,
  ItemId,
  ItemStacks,
  ResearchId,
  ResearchState,
  ResourceType,
  SaveSnapshotV6,
  WorldState,
} from './types';

export const SAVE_SCHEMA_VERSION = 6;
const MAX_MAP_SIZE = 256;
const MAX_EXPLORATIONS = 1000;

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
    idleTicks: b.idleTicks,
    filter: b.filter,
    amount: b.amount,
    gateOp: b.gateOp,
    control: b.control,
    signal: b.signal,
  };
}

function cloneStats(s: HubStats): HubStats {
  const delivered = {} as Record<ItemId, number>;
  const buckets = {} as Record<ItemId, number[]>;
  const history = {} as Record<ItemId, number[]>;
  for (const id of ITEM_IDS) {
    delivered[id] = s.delivered[id];
    buckets[id] = s.buckets[id].slice();
    history[id] = s.history[id].slice();
  }
  return { delivered, buckets, bucketIndex: s.bucketIndex, history, historyIndex: s.historyIndex };
}

function cloneInventory(inv: Record<ItemId, number>): Record<ItemId, number> {
  const out = {} as Record<ItemId, number>;
  for (const id of ITEM_IDS) out[id] = inv[id];
  return out;
}

function cloneResearch(r: ResearchState): ResearchState {
  const progress = {} as Record<ResearchId, ItemStacks>;
  for (const id of RESEARCH_IDS) progress[id] = cloneStacks(r.progress[id]);
  return { active: r.active, progress, completed: r.completed.slice() };
}

/** 월드 상태를 JSON 직렬화 가능한 스냅샷으로 변환(자원 지형은 시드 + 탐사 기록으로 재생성, 전력망·신호망은 파생 상태). */
export function serializeWorld(world: WorldState): SaveSnapshotV6 {
  const wires: number[] = [];
  const mined: Array<[number, number]> = [];
  const n = world.width * world.height;
  for (let i = 0; i < n; i++) {
    if (world.wires[i] === 1) wires.push(i);
    const m = world.mined[i]!;
    if (m > 0) mined.push([i, m]);
  }
  return {
    schemaVersion: 6,
    seed: world.seed,
    width: world.width,
    height: world.height,
    tick: world.tick,
    nextId: world.nextId,
    hubId: world.hubId,
    buildings: world.buildingList.map(cloneBuilding),
    stats: cloneStats(world.stats),
    inventory: cloneInventory(world.inventory),
    sandbox: world.sandbox,
    research: cloneResearch(world.research),
    wires,
    drones: world.drones.map((d) => ({ ...d })),
    nextDroneId: world.nextDroneId,
    mined,
    explorations: world.explorations.map((e) => ({ ...e })),
    preset: world.preset,
    goals: { completed: world.goals.completed.map(([id, t]) => [id, t] as [GoalId, number]) },
    droneDeliveries: world.droneDeliveries,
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

/**
 * v2 → v3 마이그레이션(순수 함수, 입력 비변경).
 * - 모든 건물에 idleTicks = 0 추가
 * - 통계에 10분 이력(history, 0으로 채움)·historyIndex = 0 추가
 * - 기존 세이브는 무료 건설 시절 데이터이므로 sandbox = true(전 건물 해금·무료 유지)
 * - 허브 재고 = 누적 납품량 복사(샌드박스를 끄면 연구·건설 재원으로 사용), 연구 진행 없음
 * 구조 검증은 하지 않는다(후속 v3 검증이 담당).
 */
export function migrateV2toV3(data: Record<string, unknown>): Record<string, unknown> {
  const buildings = Array.isArray(data.buildings)
    ? data.buildings.map((b) => (isRecord(b) ? { ...b, idleTicks: 0 } : b))
    : data.buildings;
  let stats = data.stats;
  let inventory: unknown = undefined;
  if (isRecord(stats)) {
    const history: Record<string, number[]> = {};
    for (const id of ITEM_IDS) history[id] = new Array<number>(STATS_HISTORY_COUNT).fill(0);
    if (isRecord(stats.delivered)) inventory = { ...stats.delivered };
    stats = { ...stats, history, historyIndex: 0 };
  }
  const research = { active: null, progress: {}, completed: [] };
  return { ...data, schemaVersion: 3, buildings, stats, inventory, sandbox: true, research };
}

/**
 * v3 → v4 마이그레이션(순수 함수, 입력 비변경).
 * - 모든 건물에 신호·드론 설정 기본값 추가(filter = null, amount = 0, gateOp = 'and', control = 0, signal = 0)
 * - 신호선·드론·채굴량·탐사 기록 없음(v3 시절 채굴은 무한 매장량이었으므로 전 타일 미채굴으로 시작)
 * 구조 검증은 하지 않는다(후속 v4 검증이 담당).
 */
export function migrateV3toV4(data: Record<string, unknown>): Record<string, unknown> {
  const buildings = Array.isArray(data.buildings)
    ? data.buildings.map((b) => (isRecord(b) ? { ...b, filter: null, amount: 0, gateOp: 'and', control: 0, signal: 0 } : b))
    : data.buildings;
  return { ...data, schemaVersion: 4, buildings, wires: [], drones: [], nextDroneId: 1, mined: [], explorations: [] };
}

/**
 * v4 → v5 마이그레이션(순수 함수, 입력 비변경).
 * - 맵 프리셋 = 'standard'(v4 지형·매장 용량과 비트 단위 동일)
 * - 목표 달성 없음(조건 기반이므로 진행 모드에서 다음 평가 시 소급 달성), 드론 하역 카운터 0
 * 구조 검증은 하지 않는다(후속 v5 검증이 담당).
 */
export function migrateV4toV5(data: Record<string, unknown>): Record<string, unknown> {
  return { ...data, schemaVersion: 5, preset: 'standard', goals: { completed: [] }, droneDeliveries: 0 };
}

/** v6에서 추가된 아이템(마이그레이션 시 통계·재고 보충 대상) */
const V6_NEW_ITEM_IDS: readonly ItemId[] = ['advanced_circuit', 'grid_core'];

/**
 * v5 → v6 마이그레이션(순수 함수, 입력 비변경).
 * - 통계(`delivered`·`buckets`·`history`)와 허브 재고에 v6 신규 아이템(고급 회로·그리드 코어)을 0으로 보충한다.
 *   v1~v4 체인은 현재 `ITEM_IDS` 기준으로 이미 보충하므로 누락된 항목만 채운다(멱등).
 * - 건물·연구·목표 필드 변경 없음(신규 건물·연구·목표는 v5 데이터에 없음).
 * 구조 검증은 하지 않는다(후속 v6 검증이 담당).
 */
export function migrateV5toV6(data: Record<string, unknown>): Record<string, unknown> {
  let stats = data.stats;
  if (isRecord(stats)) {
    const s = stats;
    const fill = (key: 'delivered' | 'buckets' | 'history', make: () => unknown): Record<string, unknown> | unknown => {
      const src = s[key];
      if (!isRecord(src)) return src;
      const out: Record<string, unknown> = { ...src };
      for (const id of V6_NEW_ITEM_IDS) if (!(id in out)) out[id] = make();
      return out;
    };
    stats = {
      ...s,
      delivered: fill('delivered', () => 0),
      buckets: fill('buckets', () => new Array<number>(STATS_BUCKET_COUNT).fill(0)),
      history: fill('history', () => new Array<number>(STATS_HISTORY_COUNT).fill(0)),
    };
  }
  let inventory = data.inventory;
  if (isRecord(inventory)) {
    const inv: Record<string, unknown> = { ...inventory };
    for (const id of V6_NEW_ITEM_IDS) if (!(id in inv)) inv[id] = 0;
    inventory = inv;
  }
  return { ...data, schemaVersion: 6, stats, inventory };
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
  if (v.recipe !== null && !isRecipeAllowed(v.kind, v.recipe)) {
    return `${p}.recipe가 건물 종류와 맞지 않습니다.`;
  }
  if (v.splitterToggle !== 0 && v.splitterToggle !== 1) return `${p}.splitterToggle이 유효하지 않습니다.`;
  if (!isFiniteNonNeg(v.cooldown)) return `${p}.cooldown이 유효하지 않습니다.`;
  if (typeof v.active !== 'boolean') return `${p}.active가 유효하지 않습니다.`;
  if (!isDirection(v.inputCursor)) return `${p}.inputCursor가 유효하지 않습니다.`;
  if (!isNonNegInt(v.idleTicks)) return `${p}.idleTicks가 유효하지 않습니다.`;
  if (v.filter !== null && !isItemId(v.filter)) return `${p}.filter가 유효하지 않습니다.`;
  if (v.filter !== null && !hasFilter(v.kind)) return `${p}.filter를 가질 수 없는 건물입니다.`;
  const amountMax = v.kind === 'requester_chest' ? CHEST_CAPACITY : v.kind === 'logic_gate' ? GATE_CONST_MAX : 0;
  if (!isNonNegInt(v.amount) || v.amount > amountMax) return `${p}.amount가 유효하지 않습니다.`;
  if (!isGateOp(v.gateOp)) return `${p}.gateOp가 유효하지 않습니다.`;
  if (v.control !== 0 && v.control !== 1 && v.control !== 2) return `${p}.control이 유효하지 않습니다.`;
  if (v.control !== 0 && !isControllable(v.kind)) return `${p}.control을 설정할 수 없는 건물입니다.`;
  if (v.signal !== 0 && v.signal !== 1) return `${p}.signal이 유효하지 않습니다.`;
  if (v.signal !== 0 && v.kind !== 'logic_gate') return `${p}.signal은 조건 게이트만 가질 수 있습니다.`;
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
    idleTicks: v.idleTicks,
    filter: v.filter,
    amount: v.amount,
    gateOp: v.gateOp,
    control: v.control,
    signal: v.signal,
  };
}

function parseRing(v: unknown, length: number): number[] | null {
  if (!Array.isArray(v) || v.length !== length || !v.every(isNonNegInt)) return null;
  return v.slice() as number[];
}

function parseStats(v: unknown): HubStats | string {
  if (!isRecord(v)) return 'stats: 객체가 아닙니다.';
  if (!isRecord(v.delivered) || !isRecord(v.buckets) || !isRecord(v.history)) return 'stats 구조가 유효하지 않습니다.';
  if (!isNonNegInt(v.bucketIndex) || v.bucketIndex >= STATS_BUCKET_COUNT) return 'stats.bucketIndex가 유효하지 않습니다.';
  if (!isNonNegInt(v.historyIndex) || v.historyIndex >= STATS_HISTORY_COUNT) return 'stats.historyIndex가 유효하지 않습니다.';
  const stats = createEmptyStats();
  for (const id of ITEM_IDS) {
    const d = v.delivered[id];
    if (!isNonNegInt(d)) return `stats.delivered.${id}가 유효하지 않습니다.`;
    stats.delivered[id] = d;
    const bucket = parseRing(v.buckets[id], STATS_BUCKET_COUNT);
    if (!bucket) return `stats.buckets.${id}가 유효하지 않습니다.`;
    stats.buckets[id] = bucket;
    const hist = parseRing(v.history[id], STATS_HISTORY_COUNT);
    if (!hist) return `stats.history.${id}가 유효하지 않습니다.`;
    stats.history[id] = hist;
  }
  stats.bucketIndex = v.bucketIndex;
  stats.historyIndex = v.historyIndex;
  return stats;
}

function parseInventory(v: unknown): Record<ItemId, number> | string {
  if (!isRecord(v)) return 'inventory: 객체가 아닙니다.';
  for (const key of Object.keys(v)) if (!isItemId(key)) return `inventory: 알 수 없는 아이템 '${key}'`;
  const inv = {} as Record<ItemId, number>;
  for (const id of ITEM_IDS) {
    const n = v[id];
    if (!isNonNegInt(n)) return `inventory.${id}가 유효하지 않습니다.`;
    inv[id] = n;
  }
  return inv;
}

/** 연구 상태 검증: 완료 목록 중복·선행 미충족, 진행량 범위(0..비용), 활성 연구 유효성 */
function parseResearch(v: unknown): ResearchState | string {
  if (!isRecord(v)) return 'research: 객체가 아닙니다.';
  const state = createResearchState();
  if (!Array.isArray(v.completed)) return 'research.completed가 배열이 아닙니다.';
  for (const id of v.completed) {
    if (!isResearchId(id)) return `research.completed: 알 수 없는 연구 '${String(id)}'`;
    if (state.completed.includes(id)) return `research.completed: 중복 '${id}'`;
    for (const req of RESEARCH[id].requires) {
      if (!state.completed.includes(req)) return `research.completed: '${id}'의 선행 연구 '${req}' 미완료`;
    }
    state.completed.push(id);
  }
  if (!isRecord(v.progress)) return 'research.progress: 객체가 아닙니다.';
  for (const [key, value] of Object.entries(v.progress)) {
    if (!isResearchId(key)) return `research.progress: 알 수 없는 연구 '${key}'`;
    const stacks = parseStacks(value, `research.progress.${key}`);
    if (typeof stacks === 'string') return stacks;
    const cost = RESEARCH[key].cost;
    for (const item of ITEM_IDS) {
      const n = stacks[item];
      if (n === undefined) continue;
      const need = cost[item];
      if (need === undefined || n > need) return `research.progress.${key}.${item}가 비용 범위를 벗어났습니다.`;
    }
    state.progress[key] = stacks;
  }
  if (v.active !== null) {
    if (!isResearchId(v.active)) return 'research.active가 유효하지 않습니다.';
    if (state.completed.includes(v.active)) return 'research.active가 이미 완료된 연구입니다.';
    if (!RESEARCH[v.active].requires.every((r) => state.completed.includes(r))) return 'research.active의 선행 연구가 미완료입니다.';
    state.active = v.active;
  }
  return state;
}

/**
 * 손상 방어 역직렬화. v1 → v2 → v3 → v4 → v5 → v6 순으로 마이그레이션 후 v6 규칙으로 검증한다.
 * 스키마 버전, 좌표 범위, 레지스트리 ID, 점유 충돌, 허브 유일성, 채굴기 자원 위치, 재고·연구 상태를 검증하며
 * 실패 시 예외 대신 오류 메시지를 반환한다.
 */
export function deserializeWorld(raw: unknown): LoadResult {
  const fail = (error: string): LoadResult => ({ ok: false, error });
  if (!isRecord(raw)) return fail('세이브 데이터가 객체가 아닙니다.');
  let data = raw;
  if (data.schemaVersion === 1) data = migrateV1toV2(data);
  if (data.schemaVersion === 2) data = migrateV2toV3(data);
  if (data.schemaVersion === 3) data = migrateV3toV4(data);
  if (data.schemaVersion === 4) data = migrateV4toV5(data);
  if (data.schemaVersion === 5) data = migrateV5toV6(data);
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
  const inventory = parseInventory(data.inventory);
  if (typeof inventory === 'string') return fail(inventory);
  if (typeof data.sandbox !== 'boolean') return fail('sandbox가 유효하지 않습니다.');
  const research = parseResearch(data.research);
  if (typeof research === 'string') return fail(research);
  if (!isNonNegInt(data.nextDroneId) || data.nextDroneId < 1) return fail('nextDroneId가 유효하지 않습니다.');
  if (!isMapPresetId(data.preset)) return fail('preset이 유효하지 않습니다.');
  const preset = data.preset;
  const goals = parseGoals(data.goals, data.tick);
  if (typeof goals === 'string') return fail(goals);
  if (!isNonNegInt(data.droneDeliveries)) return fail('droneDeliveries가 유효하지 않습니다.');
  const droneDeliveries = data.droneDeliveries;

  const tiles = width * height;
  const resources = generateResources(data.seed, width, height, preset);
  const mined = new Int32Array(tiles);
  const explorations: Exploration[] = [];
  const tmp = { seed: data.seed, width, height, resources, mined, occupancy: new Int32Array(tiles) } as unknown as WorldState;
  if (!Array.isArray(data.explorations) || data.explorations.length > MAX_EXPLORATIONS) return fail('explorations가 유효하지 않습니다.');
  for (let i = 0; i < data.explorations.length; i++) {
    const e = parseExploration(data.explorations[i], width, height);
    if (typeof e === 'string') return fail(`explorations[${i}]: ${e}`);
    stampExploration(tmp, e, i);
    explorations.push(e);
  }
  const depositCap = computeDepositCaps(data.seed, width, height, preset);
  if (!Array.isArray(data.mined)) return fail('mined가 배열이 아닙니다.');
  let prevIdx = -1;
  for (let i = 0; i < data.mined.length; i++) {
    const m = data.mined[i] as unknown;
    if (!Array.isArray(m) || m.length !== 2) return fail(`mined[${i}] 형식 오류`);
    const [idx, n] = m as unknown[];
    if (!isNonNegInt(idx) || idx >= tiles || idx <= prevIdx) return fail(`mined[${i}] 타일 인덱스가 유효하지 않습니다.`);
    if (resources[idx] === 0) return fail(`mined[${i}] 자원이 없는 타일입니다.`);
    if (!isNonNegInt(n) || n === 0 || n > depositCap[idx]!) return fail(`mined[${i}] 채굴량이 용량 범위를 벗어났습니다.`);
    mined[idx] = n;
    prevIdx = idx;
  }
  const wires = new Uint8Array(tiles);
  if (!Array.isArray(data.wires)) return fail('wires가 배열이 아닙니다.');
  prevIdx = -1;
  for (let i = 0; i < data.wires.length; i++) {
    const idx = data.wires[i] as unknown;
    if (!isNonNegInt(idx) || idx >= tiles || idx <= prevIdx) return fail(`wires[${i}]가 유효하지 않습니다.`);
    wires[idx] = 1;
    prevIdx = idx;
  }

  const world: WorldState = {
    seed: data.seed,
    width,
    height,
    tick: data.tick,
    resources,
    occupancy: new Int32Array(tiles),
    buildings: new Map(),
    buildingList: [],
    nextId: data.nextId,
    hubId: data.hubId,
    stats,
    inventory,
    sandbox: data.sandbox,
    research,
    wires,
    drones: [],
    nextDroneId: data.nextDroneId,
    mined,
    explorations,
    preset,
    goals,
    droneDeliveries,
    depositCap,
    signalOff: new Uint8Array(tiles),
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

  if (!Array.isArray(data.drones)) return fail('drones가 배열이 아닙니다.');
  let prevDrone = 0;
  for (let i = 0; i < data.drones.length; i++) {
    const d = parseDrone(data.drones[i], world);
    if (typeof d === 'string') return fail(`drones[${i}]: ${d}`);
    if (d.id <= prevDrone) return fail(`drones[${i}].id가 오름차순이 아니거나 중복되었습니다.`);
    if (d.id >= world.nextDroneId) return fail(`drones[${i}].id가 nextDroneId 이상입니다.`);
    prevDrone = d.id;
    world.drones.push(d);
  }
  return { ok: true, world };
}

function isResourceType(v: unknown): v is ResourceType {
  return typeof v === 'string' && v !== '' && RESOURCE_BY_CODE.includes(v as ResourceType);
}

/** 목표 상태 검증: [목표 id, 달성 tick] 쌍, id 중복 없음, tick은 비감소·현재 tick 이하 */
function parseGoals(v: unknown, tick: number): GoalState | string {
  if (!isRecord(v) || !Array.isArray(v.completed)) return 'goals가 유효하지 않습니다.';
  const completed: Array<[GoalId, number]> = [];
  const seen = new Set<string>();
  let prevTick = 0;
  for (let i = 0; i < v.completed.length; i++) {
    const e = v.completed[i] as unknown;
    if (!Array.isArray(e) || e.length !== 2) return `goals.completed[${i}] 형식 오류`;
    const [id, t] = e as unknown[];
    if (!isGoalId(id)) return `goals.completed[${i}]: 알 수 없는 목표 '${String(id)}'`;
    if (seen.has(id)) return `goals.completed[${i}]: 중복 '${id}'`;
    if (!isNonNegInt(t) || t > tick || t < prevTick) return `goals.completed[${i}] tick이 유효하지 않습니다.`;
    seen.add(id);
    prevTick = t;
    completed.push([id, t]);
  }
  return { completed };
}

function parseExploration(v: unknown, width: number, height: number): Exploration | string {
  if (!isRecord(v)) return '객체가 아닙니다.';
  if (!isResourceType(v.resource)) return 'resource가 유효하지 않습니다.';
  if (!isNonNegInt(v.x) || !isNonNegInt(v.y) || v.x >= width || v.y >= height) return '좌표가 유효하지 않습니다.';
  if (typeof v.radius !== 'number' || !Number.isFinite(v.radius) || v.radius < 1 || v.radius > 8) return 'radius가 유효하지 않습니다.';
  return { resource: v.resource, x: v.x, y: v.y, radius: v.radius };
}

function isCoordIn(v: unknown, max: number): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max;
}

/** 드론 검증: 소속 포트 존재, 좌표·에너지 범위, 단계별 화물 일관성(대상 상자는 철거되었을 수 있어 id 범위만 검사) */
function parseDrone(v: unknown, world: WorldState): DroneState | string {
  if (!isRecord(v)) return '객체가 아닙니다.';
  if (!isNonNegInt(v.id) || v.id === 0) return 'id가 유효하지 않습니다.';
  if (!isNonNegInt(v.port) || world.buildings.get(v.port)?.kind !== 'drone_port') return '소속 드론 포트가 없습니다.';
  for (const k of ['x', 'px'] as const) if (!isCoordIn(v[k], world.width)) return `${k}가 유효하지 않습니다.`;
  for (const k of ['y', 'py'] as const) if (!isCoordIn(v[k], world.height)) return `${k}가 유효하지 않습니다.`;
  if (v.phase !== 0 && v.phase !== 1 && v.phase !== 2 && v.phase !== 3) return 'phase가 유효하지 않습니다.';
  if (!isNonNegInt(v.src) || !isNonNegInt(v.dst) || v.src >= world.nextId || v.dst >= world.nextId) return 'src/dst가 유효하지 않습니다.';
  if (v.item !== null && !isItemId(v.item)) return 'item이 유효하지 않습니다.';
  if (!isNonNegInt(v.count) || v.count > DRONE_CAPACITY) return 'count가 유효하지 않습니다.';
  if (!isCoordIn(v.energy, DRONE_ENERGY_MAX)) return 'energy가 유효하지 않습니다.';
  const phase = v.phase as DronePhase;
  const busy = phase === 1 || phase === 2;
  const validRefs = busy ? v.src > 0 && v.dst > 0 : v.src === 0 && v.dst === 0;
  if (busy !== (v.item !== null) || busy !== (v.count > 0) || !validRefs) return '단계와 화물 상태가 일치하지 않습니다.';
  return {
    id: v.id,
    port: v.port,
    x: v.x as number,
    y: v.y as number,
    px: v.px as number,
    py: v.py as number,
    phase,
    src: v.src,
    dst: v.dst,
    item: v.item as ItemId | null,
    count: v.count,
    energy: v.energy,
  };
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
