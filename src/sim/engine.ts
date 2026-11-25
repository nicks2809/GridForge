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
import {
  BUILDINGS,
  MAP_HEIGHT,
  MAP_WIDTH,
  RECIPES,
  RESOURCE_BY_CODE,
  isMachineKind,
  isMinerKind,
  isOutputKind,
  isTransportKind,
  recipeClassOf,
} from './registry';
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
  BuildingEntity,
  BuildingKind,
  Direction,
  ItemId,
  ItemStacks,
  PlaceResult,
  RecipeId,
  ResearchId,
  SaveSnapshotV3,
  WorldState,
} from './types';

export interface CreateOptions {
  /** true(기본값)면 건설 비용·해금을 무시한다. 게임 UI의 새 맵은 false(진행 모드). */
  sandbox?: boolean;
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
  /** 직전 step에서 완료된 연구(UI 알림용 파생 값, 세이브 미포함) */
  lastCompletedResearch: ResearchId | null = null;

  constructor(readonly world: WorldState) {
    this.transport = new TransportSolver(world);
    this.power = new PowerSystem(world);
  }

  static create(seed: number, options: CreateOptions = {}): SimulationEngine {
    return new SimulationEngine(createWorld(seed, MAP_WIDTH, MAP_HEIGHT, options.sandbox ?? true));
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

  /** 1틱 진행: 통계 회전 → 벨트 전진 → 이송 해석 → 전력 정산 → 생산 → 배출 → 연구 */
  step(): void {
    const w = this.world;
    rollStats(w);
    this.transport.advance();
    this.transport.resolveAll();
    this.power.settle();

    const list = w.buildingList;
    for (let i = 0; i < list.length; i++) {
      const b = list[i]!;
      switch (b.kind) {
        case 'miner':
          tickMiner(w, b);
          updateIdle(b);
          break;
        case 'electric_miner':
          tickMiner(w, b, BUILDINGS.electric_miner.speed * this.power.satisfactionOf(b));
          updateIdle(b);
          break;
        case 'furnace':
        case 'assembler':
          tickMachine(b);
          updateIdle(b);
          break;
        case 'electric_assembler':
          tickMachine(b, BUILDINGS.electric_assembler.speed * this.power.satisfactionOf(b));
          updateIdle(b);
          break;
        default:
          break;
      }
    }
    for (let i = 0; i < list.length; i++) {
      const b = list[i]!;
      if (!isOutputKind(b.kind)) continue;
      const item = peekOutput(b);
      if (item !== null && pushToFront(w, b, item)) takeOutput(b, item);
    }
    this.lastCompletedResearch = advanceResearch(w);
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

  resourceAt(x: number, y: number): ItemId | null {
    if (!this.isInBounds(x, y)) return null;
    return RESOURCE_BY_CODE[this.world.resources[y * this.world.width + x] ?? 0] ?? null;
  }

  /**
   * 배치 가능 여부 검사(단일 관문). 같은 위치의 벨트는 방향 교체(무료)로 간주한다.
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
        if (existing && !(kind === 'belt' && existing.kind === 'belt')) {
          return { ok: false, reason: '이미 건물이 있습니다.' };
        }
        if (existing) replacesBelt = true;
      }
    }
    if (isMinerKind(kind) && this.resourceAt(x, y) === null) {
      return { ok: false, reason: '채굴기는 자원 타일 위에만 설치할 수 있습니다.' };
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
    if (existing && existing.kind === 'belt' && kind === 'belt') {
      existing.dir = dir;
      return { ok: true, id: existing.id };
    }
    const w = this.world;
    pay(w, buildCostOf(kind));
    const b = createBuilding(w.nextId++, kind, x, y, BUILDINGS[kind].rotatable ? dir : 0);
    w.buildings.set(b.id, b);
    w.buildingList.push(b);
    stampOccupancy(w, b, b.id);
    this.power.markDirty();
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
    this.power.markDirty();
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
    } else if (RECIPES[recipe].machine !== recipeClassOf(b.kind)) {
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

  /** 월드 내 건물이 보관 중인 아이템 총량(허브 납품분 제외) */
  countHeldItems(): number {
    let total = 0;
    for (const b of this.world.buildingList) total += heldItemCount(b);
    return total;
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

  // ---- 병목 분석 ----

  /** 설비 대기 사유(즉시 판정) */
  statusOf(b: BuildingEntity): MachineStatusCode {
    return machineStatus(this.world, b, this.power.satisfactionOf(b));
  }

  /** 병목 표시용 사유(연속 비가동 1초 이상일 때만, 그 외 WORKING) */
  bottleneckOf(b: BuildingEntity): MachineStatusCode {
    return bottleneckStatus(this.world, b, this.power.satisfactionOf(b));
  }

  serialize(): SaveSnapshotV3 {
    return serializeWorld(this.world);
  }
}
