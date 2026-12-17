import {
  BOTTLENECK_IDLE_TICKS,
  CHEST_CAPACITY,
  FUEL_CAP,
  FUEL_TICKS_PER_COAL,
  GENERATOR_FUEL_CAP,
  GENERATOR_TICKS_PER_COAL,
  IDLE_TICKS_CAP,
  ITEM_IDS,
  MACHINE_INPUT_CAP,
  MACHINE_OUTPUT_CAP,
  MINER_INTERVAL,
  MINER_OUTPUT_CAP,
  RECIPES,
  STATS_BUCKET_COUNT,
  STATS_BUCKET_TICKS,
  STATS_HISTORY_COUNT,
  STATS_HISTORY_TICKS,
} from './registry';
import type { RecipeSpec } from './registry';
import { minableResourceAt, recordMining } from './deposits';
import { isSignalOff } from './signals';
import type { BuildingEntity, ItemId, ItemStacks, WorldState } from './types';

/** 로컬 참조 캐시(핫루프 내 모듈 getter 접근 제거) */
const IDS = ITEM_IDS;
const IDS_LEN = IDS.length;

function count(stacks: ItemStacks, id: ItemId): number {
  return stacks[id] ?? 0;
}

function add(stacks: ItemStacks, id: ItemId, n: number): void {
  const next = (stacks[id] ?? 0) + n;
  if (next <= 0) delete stacks[id];
  else stacks[id] = next;
}

export function stackTotal(stacks: ItemStacks): number {
  let total = 0;
  for (const k in stacks) {
    const n = stacks[k as ItemId];
    if (n !== undefined) total += n;
  }
  return total;
}

function recipeOf(b: BuildingEntity): RecipeSpec | null {
  return b.recipe ? RECIPES[b.recipe] : null;
}

/** 용광로가 광석으로부터 자동 선택하는 레시피 */
function furnaceRecipeForOre(item: ItemId): RecipeSpec | null {
  if (item === 'iron_ore') return RECIPES.smelt_iron;
  if (item === 'copper_ore') return RECIPES.smelt_copper;
  return null;
}

/**
 * 생산 설비(용광로/조립기) 입력 수락 판정 및 적재.
 * 수락 시 true를 반환하며 아이템은 버퍼에 적재된다.
 */
export function machineAccept(b: BuildingEntity, item: ItemId): boolean {
  if (b.kind === 'furnace') {
    if (item === 'coal') {
      if (count(b.input, 'coal') >= FUEL_CAP) return false;
      add(b.input, 'coal', 1);
      return true;
    }
    let recipe = recipeOf(b);
    if (!recipe) {
      // 레시피 미지정: 처음 들어온 광석으로 자동 고정
      recipe = furnaceRecipeForOre(item);
      if (!recipe) return false;
      b.recipe = recipe.id;
    }
    if (recipe.inputs[item] === undefined) return false;
    if (count(b.input, item) >= MACHINE_INPUT_CAP) return false;
    add(b.input, item, 1);
    return true;
  }
  if (b.kind === 'assembler' || b.kind === 'electric_assembler' || b.kind === 'advanced_assembler') {
    const recipe = recipeOf(b);
    if (!recipe || recipe.inputs[item] === undefined) return false;
    if (count(b.input, item) >= MACHINE_INPUT_CAP) return false;
    add(b.input, item, 1);
    return true;
  }
  return false;
}

/** 저장 상자 수락: 총량 상한 내 모든 아이템 */
export function chestAccept(b: BuildingEntity, item: ItemId): boolean {
  if (stackTotal(b.output) >= CHEST_CAPACITY) return false;
  add(b.output, item, 1);
  return true;
}

/** 발전기 수락: 석탄만, 버퍼 상한 내 */
export function generatorAccept(b: BuildingEntity, item: ItemId): boolean {
  if (item !== 'coal' || count(b.input, 'coal') >= GENERATOR_FUEL_CAP) return false;
  add(b.input, 'coal', 1);
  return true;
}

/**
 * 발전기 1틱 연소 시도. 잔여 연소 틱이 없으면 석탄 1개를 점화한다.
 * 연소했으면 true(이번 틱 전력 공급).
 */
export function burnGenerator(b: BuildingEntity): boolean {
  if (b.fuelTicks <= 0) {
    if (count(b.input, 'coal') <= 0) return false;
    add(b.input, 'coal', -1);
    b.fuelTicks += GENERATOR_TICKS_PER_COAL;
  }
  b.fuelTicks -= 1;
  return true;
}

/** 발전기가 이번 틱 전력을 낼 수 있는 상태인지(연소 틱 또는 석탄 보유) */
export function generatorHasFuel(b: BuildingEntity): boolean {
  return b.fuelTicks > 0 || count(b.input, 'coal') > 0;
}

/** 허브 납품 처리(항상 수락): 누적·분당 통계·10분 이력·재고 증가 */
export function hubAccept(world: WorldState, item: ItemId): boolean {
  const stats = world.stats;
  stats.delivered[item] += 1;
  const bucket = stats.buckets[item];
  bucket[stats.bucketIndex] = (bucket[stats.bucketIndex] ?? 0) + 1;
  const hist = stats.history[item];
  hist[stats.historyIndex] = (hist[stats.historyIndex] ?? 0) + 1;
  world.inventory[item] += 1;
  return true;
}

/** 링 버퍼 회전: 초 단위(매 STATS_BUCKET_TICKS) + 10초 단위 이력(매 STATS_HISTORY_TICKS) */
export function rollStats(world: WorldState): void {
  if (world.tick === 0) return;
  const stats = world.stats;
  if (world.tick % STATS_BUCKET_TICKS === 0) {
    stats.bucketIndex = (stats.bucketIndex + 1) % STATS_BUCKET_COUNT;
    for (let i = 0; i < IDS_LEN; i++) stats.buckets[IDS[i]!][stats.bucketIndex] = 0;
  }
  if (world.tick % STATS_HISTORY_TICKS === 0) {
    stats.historyIndex = (stats.historyIndex + 1) % STATS_HISTORY_COUNT;
    for (let i = 0; i < IDS_LEN; i++) stats.history[IDS[i]!][stats.historyIndex] = 0;
  }
}

/** 최근 60초 기준 분당 납품량 */
export function deliveryRatePerMinute(world: WorldState, item: ItemId): number {
  const bucket = world.stats.buckets[item];
  let sum = 0;
  for (let i = 0; i < bucket.length; i++) sum += bucket[i] ?? 0;
  return sum;
}

function ensureFuel(b: BuildingEntity): boolean {
  if (b.fuelTicks > 0) return true;
  if (count(b.input, 'coal') > 0) {
    add(b.input, 'coal', -1);
    b.fuelTicks += FUEL_TICKS_PER_COAL;
    return true;
  }
  return false;
}

function canStart(b: BuildingEntity, recipe: RecipeSpec): boolean {
  const inp = b.input;
  const outp = b.output;
  const rIn = recipe.inputs;
  const rOut = recipe.outputs;
  for (let i = 0; i < IDS_LEN; i++) {
    const id = IDS[i]!;
    const need = rIn[id];
    if (need !== undefined && (inp[id] ?? 0) < need) return false;
    const out = rOut[id];
    if (out !== undefined && (outp[id] ?? 0) + out > MACHINE_OUTPUT_CAP) return false;
  }
  return true;
}

/**
 * 전력 수요 판정: 이번 틱 작업을 진행할 수 있는 상태인지(입력·출력 공간 기준).
 * 전력 소비 설비만 호출한다.
 */
export function wantsToWork(world: WorldState, b: BuildingEntity): boolean {
  if (isSignalOff(world, b)) return false;
  if (b.kind === 'electric_miner') {
    return resourceUnder(world, b) !== null && stackTotal(b.output) < MINER_OUTPUT_CAP;
  }
  const recipe = recipeOf(b);
  if (!recipe) return false;
  return b.progress > 0 || canStart(b, recipe);
}

/**
 * 생산 설비 1틱 진행.
 * @param speed 이번 틱 진행 배율(기본 속도 × 전력 만족도). 0 이하이면 정지하며 제작을 시작하지 않는다.
 */
export function tickMachine(b: BuildingEntity, speed = 1): void {
  const recipe = recipeOf(b);
  if (!recipe || speed <= 0) {
    b.active = false;
    return;
  }
  const needsFuel = b.kind === 'furnace';
  if (b.progress === 0) {
    if (!canStart(b, recipe)) {
      b.active = false;
      return;
    }
    if (needsFuel && !ensureFuel(b)) {
      b.active = false;
      return;
    }
    for (let i = 0; i < IDS_LEN; i++) {
      const id = IDS[i]!;
      const need = recipe.inputs[id];
      if (need !== undefined) add(b.input, id, -need);
    }
  } else if (needsFuel && !ensureFuel(b)) {
    b.active = false;
    return;
  }
  if (needsFuel) b.fuelTicks -= 1;
  b.progress += speed;
  b.active = true;
  if (b.progress >= recipe.ticks) {
    for (let i = 0; i < IDS_LEN; i++) {
      const id = IDS[i]!;
      const out = recipe.outputs[id];
      if (out !== undefined) add(b.output, id, out);
    }
    b.progress = 0;
  }
}

function resourceUnder(world: WorldState, b: BuildingEntity): ItemId | null {
  return minableResourceAt(world, b.y * world.width + b.x);
}

/**
 * 채굴기 1틱 진행(하부 자원 타일 채굴, 유한 매장량 — 샌드박스는 무한).
 * @param speed 이번 틱 진행 배율(전기 채굴기 = 기본 속도 × 전력 만족도)
 */
export function tickMiner(world: WorldState, b: BuildingEntity, speed = 1): void {
  const idx = b.y * world.width + b.x;
  const resource = minableResourceAt(world, idx);
  if (!resource || speed <= 0) {
    b.active = false;
    return;
  }
  if (stackTotal(b.output) >= MINER_OUTPUT_CAP) {
    b.active = false;
    return;
  }
  b.active = true;
  b.cooldown += speed;
  if (b.cooldown >= MINER_INTERVAL) {
    b.cooldown = 0;
    add(b.output, resource, 1);
    recordMining(world, idx);
  }
}

/** 출력 버퍼에서 다음 배출 대상 아이템(레지스트리 순서 우선) */
export function peekOutput(b: BuildingEntity): ItemId | null {
  const out = b.output;
  for (let i = 0; i < IDS_LEN; i++) {
    const id = IDS[i]!;
    const n = out[id];
    if (n !== undefined && n > 0) return id;
  }
  return null;
}

export function takeOutput(b: BuildingEntity, id: ItemId): void {
  add(b.output, id, -1);
}

/** 설비 내부에 보관 중인 전체 아이템 수(보존 법칙 검증용) */
export function heldItemCount(b: BuildingEntity): number {
  return stackTotal(b.input) + stackTotal(b.output) + (b.item ? 1 : 0);
}

/** 채굴기/생산 설비의 연속 비가동 틱 갱신(생산 단계 직후 호출) */
export function updateIdle(b: BuildingEntity): void {
  b.idleTicks = b.active ? 0 : Math.min(b.idleTicks + 1, IDLE_TICKS_CAP);
}

/** 설비 상태 코드(병목 분석). 할당 없는 정수 상수. */
export const MachineStatus = {
  WORKING: 0,
  OUTPUT_BLOCKED: 1,
  INPUT_STARVED: 2,
  NO_POWER: 3,
  NO_FUEL: 4,
  NO_RECIPE: 5,
  NO_RESOURCE: 6,
  DISABLED: 7,
} as const;
export type MachineStatusCode = (typeof MachineStatus)[keyof typeof MachineStatus];

export const MACHINE_STATUS_LABELS: readonly string[] = ['가동 중', '출력 막힘', '입력 부족', '전력 없음', '연료 없음', '레시피 없음', '자원 없음(고갈)', '신호 정지'];

/**
 * 채굴기/생산 설비가 대기 중인 사유(가동 중이거나 대상이 아니면 WORKING).
 * @param satisfaction 전력 만족도(비전력 설비는 1)
 */
export function machineStatus(world: WorldState, b: BuildingEntity, satisfaction: number): MachineStatusCode {
  if (b.active) return MachineStatus.WORKING;
  if (b.kind === 'miner' || b.kind === 'electric_miner') {
    if (isSignalOff(world, b)) return MachineStatus.DISABLED;
    if (resourceUnder(world, b) === null) return MachineStatus.NO_RESOURCE;
    if (stackTotal(b.output) >= MINER_OUTPUT_CAP) return MachineStatus.OUTPUT_BLOCKED;
    if (b.kind === 'electric_miner' && satisfaction <= 0) return MachineStatus.NO_POWER;
    return MachineStatus.WORKING;
  }
  if (b.kind !== 'furnace' && b.kind !== 'assembler' && b.kind !== 'electric_assembler' && b.kind !== 'advanced_assembler') return MachineStatus.WORKING;
  if (isSignalOff(world, b)) return MachineStatus.DISABLED;
  const recipe = recipeOf(b);
  if (!recipe) return b.kind === 'furnace' ? MachineStatus.INPUT_STARVED : MachineStatus.NO_RECIPE;
  if (b.progress === 0) {
    let blocked = false;
    let starved = false;
    for (const id of ITEM_IDS) {
      const out = recipe.outputs[id];
      if (out !== undefined && count(b.output, id) + out > MACHINE_OUTPUT_CAP) blocked = true;
      const need = recipe.inputs[id];
      if (need !== undefined && count(b.input, id) < need) starved = true;
    }
    if (blocked) return MachineStatus.OUTPUT_BLOCKED;
    if (starved) return MachineStatus.INPUT_STARVED;
  }
  if ((b.kind === 'electric_assembler' || b.kind === 'advanced_assembler') && satisfaction <= 0) return MachineStatus.NO_POWER;
  if (b.kind === 'furnace' && b.fuelTicks <= 0 && count(b.input, 'coal') <= 0) return MachineStatus.NO_FUEL;
  return MachineStatus.WORKING;
}

/** 병목 표시 대상 상태: 연속 비가동 BOTTLENECK_IDLE_TICKS 이상일 때만 사유를 반환(1틱 깜박임 억제). */
export function bottleneckStatus(world: WorldState, b: BuildingEntity, satisfaction: number): MachineStatusCode {
  if (b.idleTicks < BOTTLENECK_IDLE_TICKS) return MachineStatus.WORKING;
  return machineStatus(world, b, satisfaction);
}

/** 최근 10분 이력(오래된 칸 → 최신 칸 순서로 out에 기록, 10초당 개수) */
export function deliveryHistory(world: WorldState, item: ItemId, out: number[]): number[] {
  const hist = world.stats.history[item];
  const n = hist.length;
  out.length = n;
  for (let i = 0; i < n; i++) out[i] = hist[(world.stats.historyIndex + 1 + i) % n] ?? 0;
  return out;
}
