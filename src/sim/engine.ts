import { createBuilding, createWorld, stampOccupancy } from './worldGen';
import {
  bottleneckStatus,
  heldItemCount,
  machineStatus,
  peekOutput,
  rollStats,
  takeOutput,
  tickMachine,
  tickMiner,
  updateIdle,
} from './production';
import type { MachineStatusCode } from './production';
import { PowerSystem } from './power';
import type { PowerGrid, PowerStats } from './power';
import { SignalSystem } from './signals';
import { DroneSystem, droneCargo } from './drones';
import { explorationCost, minableResourceAt, planExploration, remainingAt, stampExploration } from './deposits';
import { evaluateGoals, goalProgress } from './goals';
import type { GoalContext, GoalProgress } from './goals';
import {
  BUILDINGS,
  MAP_HEIGHT,
  MAP_WIDTH,
  RECIPES,
  RESEARCH,
  RESOURCE_BY_CODE,
  WIRE_COST,
  WIRE_UNLOCKED_BY,
  buildingConfigOf,
  isInPlaceReplace,
  isMachineKind,
  isRecipeAllowed,
  isValidConfig,
  isMinerKind,
  isOutputKind,
  isTransportKind,
} from './registry';
import type { GoalSpec } from './registry';
import { buildCostOf, canAfford, pay, refund, shortageOf } from './economy';
import {
  advanceResearch,
  cancelResearch,
  isBuildingUnlocked,
  isRecipeUnlocked,
  recipeUnlockResearchName,
  startResearch,
  unlockResearchName,
} from './research';
import type { ResearchCommandResult } from './research';
import { deserializeWorld, parseSave, serializeWorld } from './save';
import { TransportSolver, acceptItem, pushToFront, tunnelEntranceOf, tunnelPartner } from './transport';
import { rotateCW } from './types';
import type {
  BuildingConfig,
  BuildingEntity,
  BuildingKind,
  Direction,
  GoalId,
  ItemId,
  ItemStacks,
  MapPresetId,
  PlaceResult,
  RecipeId,
  ResearchId,
  ResourceType,
  SaveSnapshotV6,
  WorldState,
} from './types';

export interface CreateOptions {
  /** true(기본값)면 건설 비용·해금을 무시한다. 게임 UI의 새 맵은 false(진행 모드). */
  sandbox?: boolean;
  /** 맵 크기(기본 64×64). 게임 UI는 64 또는 128을 사용한다. */
  width?: number;
  height?: number;
  /** 맵 프리셋(기본 'standard' = 기존 지형과 동일) */
  preset?: MapPresetId;
}

export type ExploreResult = { ok: true; x: number; y: number; tiles: number; cost: ItemStacks } | { ok: false; reason: string };

export interface DepositInfo {
  resource: ResourceType;
  remaining: number;
  capacity: number;
}

export interface PlaceCheckOptions {
  /** 비용 검사 생략(청사진 총비용 일괄 검사용) */
  ignoreCost?: boolean;
}

/**
 * 결정론적 고정 틱 시뮬레이션 엔진.
 * 모든 월드 변경은 이 클래스의 커맨드 API를 통해서만 수행한다.
 */
export class SimulationEngine {
  private readonly transport: TransportSolver;
  readonly power: PowerSystem;
  readonly signals: SignalSystem;
  readonly drones: DroneSystem;
  /** 직전 step에서 완료된 연구(UI 알림용 파생 값, 세이브 미포함) */
  lastCompletedResearch: ResearchId | null = null;
  /** 직전 step에서 달성한 목표(UI 알림용 파생 값, 세이브 미포함) */
  lastCompletedGoals: readonly GoalId[] = [];
  /** 목표 평가용 재사용 컨텍스트(틱당 할당 방지) */
  private readonly goalCtx: GoalContext = { powerSupply: 0, powerDemand: 0 };
  /** 틱 루프용 종류별 파생 건물 목록(id 오름차순 유지, 배치·철거 시 재구성) */
  private transports: BuildingEntity[] = [];
  private producers: BuildingEntity[] = [];
  private outputs: BuildingEntity[] = [];
  private listsDirty = true;
  private lastListLen = -1;

  constructor(readonly world: WorldState) {
    this.transport = new TransportSolver(world);
    this.signals = new SignalSystem(world);
    this.drones = new DroneSystem(world);
    this.power = new PowerSystem(world, (port) => this.drones.portNeedsCharge(port));
  }

  static create(seed: number, options: CreateOptions = {}): SimulationEngine {
    return new SimulationEngine(
      createWorld(seed, options.width ?? MAP_WIDTH, options.height ?? MAP_HEIGHT, options.sandbox ?? true, options.preset ?? 'standard'),
    );
  }

  /** 스냅샷 객체로부터 복원(v1/v2는 자동 마이그레이션). 손상 데이터는 오류 메시지를 반환한다. */
  static fromSnapshot(data: unknown): { ok: true; engine: SimulationEngine } | { ok: false; error: string } {
    const r = deserializeWorld(data);
    return r.ok ? { ok: true, engine: new SimulationEngine(r.world) } : r;
  }

  /** JSON 문자열로부터 복원. */
  static fromJSON(json: string): { ok: true; engine: SimulationEngine } | { ok: false; error: string } {
    const r = parseSave(json);
    return r.ok ? { ok: true, engine: new SimulationEngine(r.world) } : r;
  }

  get tick(): number {
    return this.world.tick;
  }

  private rebuildLists(): void {
    const list = this.world.buildingList;
    this.transports.length = 0;
    this.producers.length = 0;
    this.outputs.length = 0;
    for (let i = 0; i < list.length; i++) {
      const b = list[i]!;
      const k = b.kind;
      if (isTransportKind(k)) this.transports.push(b);
      if (isMinerKind(k) || isMachineKind(k)) this.producers.push(b);
      if (isOutputKind(k)) this.outputs.push(b);
    }
    this.listsDirty = false;
    this.lastListLen = list.length;
  }

  /** 1틱 진행: 통계 회전 → 신호 평가 → 벨트 전진 → 이송 해석 → 전력 정산 → 생산 → 배출 → 드론 → 연구 */
  step(): void {
    const w = this.world;
    if (this.listsDirty || this.lastListLen !== w.buildingList.length) this.rebuildLists();
    rollStats(w);
    this.signals.evaluate();
    this.transport.advance(this.transports);
    this.transport.resolveAll(this.transports);
    this.power.settle();

    const off = w.signalOff;
    const width = w.width;
    const producers = this.producers;
    for (let i = 0; i < producers.length; i++) {
      const b = producers[i]!;
      const k = b.kind;
      if (b.control !== 0 && off[b.y * width + b.x] === 1) b.active = false;
      else if (k === 'miner') tickMiner(w, b);
      else if (k === 'electric_miner') tickMiner(w, b, BUILDINGS.electric_miner.speed * this.power.satisfactionOf(b));
      else if (k === 'electric_assembler') tickMachine(b, BUILDINGS.electric_assembler.speed * this.power.satisfactionOf(b));
      else if (k === 'advanced_assembler') tickMachine(b, BUILDINGS.advanced_assembler.speed * this.power.satisfactionOf(b));
      else tickMachine(b);
      updateIdle(b);
    }
    const outputs = this.outputs;
    for (let i = 0; i < outputs.length; i++) {
      const b = outputs[i]!;
      if (b.control !== 0 && off[b.y * width + b.x] === 1) continue;
      const item = peekOutput(b);
      if (item !== null && pushToFront(w, b, item)) takeOutput(b, item);
    }
    this.drones.step((b) => this.power.satisfactionOf(b));
    this.lastCompletedResearch = advanceResearch(w);
    const ps = this.power.stats;
    this.goalCtx.powerSupply = ps.supply;
    this.goalCtx.powerDemand = ps.demand;
    this.lastCompletedGoals = evaluateGoals(w, this.goalCtx);
    w.tick += 1;
  }

  stepMany(n: number): void {
    for (let i = 0; i < n; i++) this.step();
  }

  isInBounds(x: number, y: number): boolean {
    return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < this.world.width && y < this.world.height;
  }

  getBuildingAt(x: number, y: number): BuildingEntity | null {
    if (!this.isInBounds(x, y)) return null;
    const id = this.world.occupancy[y * this.world.width + x]!;
    return id === 0 ? null : (this.world.buildings.get(id) ?? null);
  }

  getBuilding(id: number): BuildingEntity | null {
    return this.world.buildings.get(id) ?? null;
  }

  /** 채굴 가능한 자원(없거나 고갈이면 null) */
  resourceAt(x: number, y: number): ItemId | null {
    if (!this.isInBounds(x, y)) return null;
    return minableResourceAt(this.world, y * this.world.width + x);
  }

  /** 타일 매장 정보(자원 타일이 아니면 null, 고갈 타일은 remaining 0) */
  depositAt(x: number, y: number): DepositInfo | null {
    if (!this.isInBounds(x, y)) return null;
    const idx = y * this.world.width + x;
    const resource = RESOURCE_BY_CODE[this.world.resources[idx] ?? 0] ?? null;
    if (!resource) return null;
    return { resource, remaining: remainingAt(this.world, idx), capacity: this.world.depositCap[idx]! };
  }

  /**
   * 배치 가능 여부 검사(단일 관문). 같은 위치의 같은 종류 벨트(벨트·고속 벨트)는 방향 교체(무료)로 간주한다.
   * 진행 모드에서는 해금·허브 재고도 검사한다.
   */
  canPlace(kind: BuildingKind, x: number, y: number, opts?: PlaceCheckOptions): PlaceResult {
    const spec = BUILDINGS[kind];
    if (!spec || !spec.placeable) return { ok: false, reason: '배치할 수 없는 건물입니다.' };
    if (!isBuildingUnlocked(this.world, kind)) {
      return { ok: false, reason: `연구 필요: ${unlockResearchName(kind) ?? '?'}` };
    }
    let replacesBelt = false;
    for (let dy = 0; dy < spec.height; dy++) {
      for (let dx = 0; dx < spec.width; dx++) {
        if (!this.isInBounds(x + dx, y + dy)) return { ok: false, reason: '맵 범위를 벗어났습니다.' };
        const existing = this.getBuildingAt(x + dx, y + dy);
        if (existing && !isInPlaceReplace(existing.kind, kind)) {
          return { ok: false, reason: '이미 건물이 있습니다.' };
        }
        if (existing) replacesBelt = true;
      }
    }
    if (isMinerKind(kind) && this.resourceAt(x, y) === null) {
      const dep = this.depositAt(x, y);
      return {
        ok: false,
        reason: dep && dep.remaining <= 0 ? '고갈된 자원 타일에는 채굴기를 설치할 수 없습니다.' : '채굴기는 자원 타일 위에만 설치할 수 있습니다.',
      };
    }
    if (!replacesBelt && !opts?.ignoreCost) {
      const shortage = shortageOf(this.world, buildCostOf(kind));
      if (shortage !== null) return { ok: false, reason: shortage };
    }
    return { ok: true, id: 0 };
  }

  place(kind: BuildingKind, x: number, y: number, dir: Direction): PlaceResult {
    const check = this.canPlace(kind, x, y);
    if (!check.ok) return check;
    const existing = this.getBuildingAt(x, y);
    if (existing && isInPlaceReplace(existing.kind, kind)) {
      existing.dir = dir;
      return { ok: true, id: existing.id };
    }
    const w = this.world;
    pay(w, buildCostOf(kind));
    const b = createBuilding(w.nextId++, kind, x, y, BUILDINGS[kind].rotatable ? dir : 0);
    w.buildings.set(b.id, b);
    w.buildingList.push(b);
    stampOccupancy(w, b, b.id);
    this.listsDirty = true;
    this.power.markDirty();
    this.signals.markDirty();
    if (kind === 'drone_port') this.drones.spawnFor(b);
    return { ok: true, id: b.id };
  }

  /** 철거(보관 중인 아이템은 소멸, 진행 모드에서는 건설 비용 100% 환불). 허브는 보호된다. */
  remove(x: number, y: number): boolean {
    const b = this.getBuildingAt(x, y);
    if (!b || !BUILDINGS[b.kind].removable) return false;
    const w = this.world;
    stampOccupancy(w, b, 0);
    w.buildings.delete(b.id);
    const idx = w.buildingList.indexOf(b);
    if (idx >= 0) w.buildingList.splice(idx, 1);
    refund(w, buildCostOf(b.kind));
    this.listsDirty = true;
    this.power.markDirty();
    this.signals.markDirty();
    if (b.kind === 'drone_port') this.drones.removeFor(b.id);
    return true;
  }

  rotate(x: number, y: number): boolean {
    const b = this.getBuildingAt(x, y);
    if (!b || !BUILDINGS[b.kind].rotatable) return false;
    b.dir = rotateCW(b.dir);
    return true;
  }

  /**
   * 레시피 변경. 입력 버퍼에 새 레시피와 무관한 재료가 남아 있으면 아이템 소실 방지를 위해 거부한다.
   * 용광로는 null(자동 선택)을 허용한다. 진행 모드에서는 미해금 레시피를 거부한다.
   */
  setRecipe(x: number, y: number, recipe: RecipeId | null): boolean {
    const b = this.getBuildingAt(x, y);
    if (!b || !isMachineKind(b.kind)) return false;
    if (recipe === null) {
      if (b.kind !== 'furnace') return false;
    } else if (!isRecipeAllowed(b.kind, recipe)) {
      return false;
    }
    if (b.recipe === recipe) return true;
    if (recipe !== null && !isRecipeUnlocked(this.world, recipe)) return false;
    if (b.progress > 0) return false;
    const spec = recipe ? RECIPES[recipe] : null;
    for (const key of Object.keys(b.input) as ItemId[]) {
      if (key === 'coal' && b.kind === 'furnace') continue;
      if ((b.input[key] ?? 0) > 0 && (!spec || spec.inputs[key] === undefined)) return false;
    }
    b.recipe = recipe;
    return true;
  }

  /** 지정 타일 건물에 아이템 1개를 직접 투입(테스트·디버그용). */
  insertItem(x: number, y: number, item: ItemId): boolean {
    const b = this.getBuildingAt(x, y);
    if (!b) return false;
    if (isTransportKind(b.kind)) {
      if (b.item !== null) return false;
      b.item = item;
      b.progress = 0;
      return true;
    }
    // 측면 출처를 가정한 일반 수락 경로 사용
    return acceptItem(this.world, b, item, b.x - 1, b.y);
  }

  /** 월드 내 건물이 보관 중인 아이템 총량 + 드론 운반분(허브 납품분 제외) */
  countHeldItems(): number {
    let total = 0;
    for (const b of this.world.buildingList) total += heldItemCount(b);
    return total + droneCargo(this.world);
  }

  /** 지하 벨트 입구/출구의 연결 상대(없으면 null) */
  tunnelPartnerOf(b: BuildingEntity): BuildingEntity | null {
    if (b.kind === 'tunnel_in') return tunnelPartner(this.world, b);
    if (b.kind === 'tunnel_out') return tunnelEntranceOf(this.world, b);
    return null;
  }

  /** 건물이 속한 전력망(없으면 null) */
  powerGridOf(b: BuildingEntity): PowerGrid | null {
    return this.power.gridOf(b);
  }

  /** 직전 정산 기준 전체 전력 요약 */
  get powerStats(): Readonly<PowerStats> {
    return this.power.stats;
  }

  // ---- 신호 ----

  hasWire(x: number, y: number): boolean {
    return this.isInBounds(x, y) && this.world.wires[y * this.world.width + x] === 1;
  }

  isWireUnlocked(): boolean {
    return this.world.sandbox || this.world.research.completed.includes(WIRE_UNLOCKED_BY);
  }

  /** 신호선 잠금 사유(해금 연구 이름) */
  wireLockReason(): string {
    return `연구 필요: ${RESEARCH[WIRE_UNLOCKED_BY].name}`;
  }

  canPlaceWire(x: number, y: number): PlaceResult {
    if (!this.isWireUnlocked()) return { ok: false, reason: this.wireLockReason() };
    if (!this.isInBounds(x, y)) return { ok: false, reason: '맵 범위를 벗어났습니다.' };
    if (this.hasWire(x, y)) return { ok: false, reason: '이미 신호선이 있습니다.' };
    const shortage = shortageOf(this.world, WIRE_COST);
    if (shortage !== null) return { ok: false, reason: shortage };
    return { ok: true, id: 0 };
  }

  /** 신호선 설치(점유 맵과 독립된 오버레이, 진행 모드에서 구리선 1 차감) */
  placeWire(x: number, y: number): PlaceResult {
    const check = this.canPlaceWire(x, y);
    if (!check.ok) return check;
    pay(this.world, WIRE_COST);
    this.world.wires[y * this.world.width + x] = 1;
    this.signals.markDirty();
    return { ok: true, id: 0 };
  }

  /** 신호선 철거(비용 100% 환불) */
  removeWire(x: number, y: number): boolean {
    if (!this.hasWire(x, y)) return false;
    this.world.wires[y * this.world.width + x] = 0;
    refund(this.world, WIRE_COST);
    this.signals.markDirty();
    return true;
  }

  /** 직전 신호 평가 기준 타일 네트워크 값 */
  signalAt(x: number, y: number): number {
    return this.signals.valueAt(x, y);
  }

  /** 건물 설정의 현재값(설정 가능한 항목만) */
  configOf(b: BuildingEntity): BuildingConfig {
    return buildingConfigOf(b);
  }

  /**
   * 건물 설정 변경(센서/요청 필터, 게이트 연산·상수, 요청 수량, 신호 제어).
   * 건물 종류에 맞지 않거나 범위를 벗어난 값이 하나라도 있으면 아무것도 바꾸지 않고 false.
   */
  configure(x: number, y: number, patch: BuildingConfig): boolean {
    const b = this.getBuildingAt(x, y);
    if (!b || !isValidConfig(b.kind, patch)) return false;
    if (patch.filter !== undefined) b.filter = patch.filter;
    if (patch.amount !== undefined) b.amount = patch.amount;
    if (patch.gateOp !== undefined) b.gateOp = patch.gateOp;
    if (patch.control !== undefined) b.control = patch.control;
    this.signals.markDirty();
    return true;
  }

  // ---- 매장량 / 탐사 ----

  explorationCost(resource: ResourceType, remaining?: number): ItemStacks {
    return explorationCost(this.world, resource, remaining);
  }

  /**
   * 신규 자원 패치 탐사. 비용(해당 자원 고갈 시 무료)을 차감하고 결정론적 위치에 패치를 찍는다.
   * 실행 취소 대상이 아니다(연구와 동일).
   */
  explore(resource: ResourceType): ExploreResult {
    if (RESOURCE_BY_CODE.indexOf(resource) <= 0) return { ok: false, reason: '알 수 없는 자원입니다.' };
    const w = this.world;
    const cost = explorationCost(w, resource);
    const shortage = shortageOf(w, cost);
    if (shortage !== null) return { ok: false, reason: shortage };
    const plan = planExploration(w, resource);
    if (!plan) return { ok: false, reason: '탐사할 빈 땅이 없습니다.' };
    pay(w, cost);
    const tiles = stampExploration(w, plan, w.explorations.length);
    w.explorations.push(plan);
    return { ok: true, x: plan.x, y: plan.y, tiles, cost };
  }

  // ---- 경제 / 연구 ----

  get sandbox(): boolean {
    return this.world.sandbox;
  }

  /** 샌드박스 모드 전환(건설 비용·해금 무시 여부). 재고·연구 진행은 유지된다. */
  setSandbox(on: boolean): void {
    this.world.sandbox = on;
  }

  get inventory(): Readonly<Record<ItemId, number>> {
    return this.world.inventory;
  }

  isUnlocked(kind: BuildingKind): boolean {
    return isBuildingUnlocked(this.world, kind);
  }

  isRecipeUnlocked(recipe: RecipeId): boolean {
    return isRecipeUnlocked(this.world, recipe);
  }

  /** 미해금 레시피를 해금하는 연구 이름 */
  recipeLockReason(recipe: RecipeId): string | null {
    return isRecipeUnlocked(this.world, recipe) ? null : `연구 필요: ${recipeUnlockResearchName(recipe) ?? '?'}`;
  }

  costOf(kind: BuildingKind): Readonly<ItemStacks> {
    return buildCostOf(kind);
  }

  canAfford(cost: Readonly<ItemStacks>): boolean {
    return canAfford(this.world, cost);
  }

  shortageOf(cost: Readonly<ItemStacks>): string | null {
    return shortageOf(this.world, cost);
  }

  startResearch(id: ResearchId): ResearchCommandResult {
    return startResearch(this.world.research, id);
  }

  cancelResearch(): void {
    cancelResearch(this.world.research);
  }

  // ---- 목표·프리셋 ----

  get preset(): MapPresetId {
    return this.world.preset;
  }

  /** 목표 진행도(직전 전력 정산 기준) */
  goalProgress(goal: GoalSpec): GoalProgress {
    const ps = this.power.stats;
    return goalProgress(this.world, goal, { powerSupply: ps.supply, powerDemand: ps.demand });
  }

  // ---- 병목 분석 ----

  /** 설비 대기 사유(즉시 판정) */
  statusOf(b: BuildingEntity): MachineStatusCode {
    return machineStatus(this.world, b, this.power.satisfactionOf(b));
  }

  /** 병목 표시용 사유(연속 비가동 1초 이상일 때만, 그 외 WORKING) */
  bottleneckOf(b: BuildingEntity): MachineStatusCode {
    return bottleneckStatus(this.world, b, this.power.satisfactionOf(b));
  }

  serialize(): SaveSnapshotV6 {
    return serializeWorld(this.world);
  }
}
