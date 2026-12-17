import { burnGenerator, generatorHasFuel, wantsToWork } from './production';
import { BUILDINGS, POLE_SUPPLY_RADIUS, POLE_WIRE_RANGE, isPowerConsumer } from './registry';
import type { BuildingEntity, WorldState } from './types';

/** 전력망(전신주 연결 요소) 1개의 틱별 상태 */
export interface PowerGrid {
  /** 망 식별자 = 소속 전신주 중 최소 id */
  readonly id: number;
  readonly poles: BuildingEntity[];
  readonly generators: BuildingEntity[];
  readonly consumers: BuildingEntity[];
  /** 이번 틱 실제 공급량(연소한 발전기 출력 합) 또는 무수요 시 공급 가능량 */
  supply: number;
  /** 이번 틱 수요(작업 가능한 소비 설비의 소비량 합) */
  demand: number;
  /** 만족도 0..1 */
  satisfaction: number;
}

/** HUD용 전체 전력 요약 */
export interface PowerStats {
  /** 전력망 수 */
  grids: number;
  /** 발전 공급량 합(연소 중 또는 연소 가능 발전기) */
  supply: number;
  /** 수요 합(미연결 소비 설비 포함) */
  demand: number;
  /** 충족된 수요 / 전체 수요(수요 0이면 1) */
  satisfaction: number;
  /** 전신주 공급 영역 밖 전력 설비 수 */
  unpowered: number;
}

/**
 * 전력 시스템(헤드리스, 결정론).
 *
 * - 전신주끼리 유클리드 거리 POLE_WIRE_RANGE 이내면 연결(유니온-파인드, 루트 = 최소 id).
 * - 발전기/소비 설비는 Chebyshev 반경 POLE_SUPPLY_RADIUS 안의 전신주 중 최소 id 전신주의 망에 귀속(다중 타일 설비는 점유 칸 중 하나라도 영역 안이면 연결).
 * - 망 구조는 파생 상태로 세이브하지 않으며, 배치/철거 시 dirty 처리 후 다음 정산에서 재구성한다.
 */
export class PowerSystem {
  private dirty = true;
  private gridList: PowerGrid[] = [];
  private readonly gridByBuilding = new Map<number, PowerGrid>();
  /** 타일 인덱스 → gridList 인덱스(-1 = 미연결, satisfactionOf 핫패스용) */
  private gridIndexByTile: Int32Array = new Int32Array(0);
  private readonly parent = new Map<number, number>();
  private unconnected: BuildingEntity[] = [];
  /** 망에 연결되지 않은 발전기(연소하지 않음) */
  private idleGenerators: BuildingEntity[] = [];
  /** 전선 목록(렌더링용): [a0, b0, a1, b1, ...] 전신주 쌍 */
  private wireList: BuildingEntity[] = [];
  readonly stats: PowerStats = { grids: 0, supply: 0, demand: 0, satisfaction: 1, unpowered: 0 };

  /**
   * @param chargeQuery 드론 포트 수요 판정(충전 중인 대기 드론 존재 여부). 미지정 시 포트 수요 0.
   */
  constructor(
    private readonly world: WorldState,
    private readonly chargeQuery: (port: BuildingEntity) => boolean = () => false,
  ) {}

  /** 이번 틱 전력 수요 여부(드론 포트 = 충전 필요, 그 외 = 작업 가능) */
  private wants(c: BuildingEntity): boolean {
    return c.kind === 'drone_port' ? this.chargeQuery(c) : wantsToWork(this.world, c);
  }

  markDirty(): void {
    this.dirty = true;
  }

  get grids(): readonly PowerGrid[] {
    this.ensureBuilt();
    return this.gridList;
  }

  /** 전신주 간 전선(렌더링용, 2개씩 쌍) */
  get wires(): readonly BuildingEntity[] {
    this.ensureBuilt();
    return this.wireList;
  }

  /** 건물이 속한 전력망(전신주·발전기·소비 설비), 없으면 null */
  gridOf(b: BuildingEntity): PowerGrid | null {
    this.ensureBuilt();
    return this.gridByBuilding.get(b.id) ?? null;
  }

  /** 소비 설비의 현재 만족도(미연결 = 0) */
  satisfactionOf(b: BuildingEntity): number {
    const gi = this.gridIndexByTile[b.y * this.world.width + b.x];
    return gi !== undefined && gi >= 0 ? this.gridList[gi]!.satisfaction : 0;
  }

  private ensureBuilt(): void {
    if (this.dirty) this.rebuild();
  }

  private find(id: number): number {
    let root = id;
    while (this.parent.get(root)! !== root) root = this.parent.get(root)!;
    let cur = id;
    while (cur !== root) {
      const next = this.parent.get(cur)!;
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }

  private union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    if (ra < rb) this.parent.set(rb, ra);
    else this.parent.set(ra, rb);
  }

  private poleAt(x: number, y: number): BuildingEntity | null {
    const w = this.world;
    if (x < 0 || y < 0 || x >= w.width || y >= w.height) return null;
    const id = w.occupancy[y * w.width + x]!;
    if (id === 0) return null;
    const b = w.buildings.get(id);
    return b && b.kind === 'pole' ? b : null;
  }

  private rebuild(): void {
    const w = this.world;
    this.dirty = false;
    this.parent.clear();
    this.gridByBuilding.clear();
    const tiles = w.width * w.height;
    if (this.gridIndexByTile.length !== tiles) this.gridIndexByTile = new Int32Array(tiles);
    this.gridIndexByTile.fill(-1);
    this.gridList = [];
    this.unconnected = [];
    this.idleGenerators = [];
    this.wireList = [];

    const poles: BuildingEntity[] = [];
    for (const b of w.buildingList) {
      if (b.kind === 'pole') {
        poles.push(b);
        this.parent.set(b.id, b.id);
      }
    }
    const r = POLE_WIRE_RANGE;
    const r2 = r * r;
    for (const p of poles) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy > r2) continue;
          const q = this.poleAt(p.x + dx, p.y + dy);
          if (!q || q.id <= p.id) continue;
          this.union(p.id, q.id);
          this.wireList.push(p, q);
        }
      }
    }
    const byRoot = new Map<number, PowerGrid>();
    const idxByRoot = new Map<number, number>();
    for (const p of poles) {
      const root = this.find(p.id);
      let g = byRoot.get(root);
      let gi = idxByRoot.get(root);
      if (!g || gi === undefined) {
        gi = this.gridList.length;
        g = { id: root, poles: [], generators: [], consumers: [], supply: 0, demand: 0, satisfaction: 1 };
        byRoot.set(root, g);
        idxByRoot.set(root, gi);
        this.gridList.push(g);
      }
      g.poles.push(p);
      this.gridByBuilding.set(p.id, g);
      this.gridIndexByTile[p.y * w.width + p.x] = gi;
    }

    const sr = POLE_SUPPLY_RADIUS;
    for (const b of w.buildingList) {
      const isGen = b.kind === 'generator';
      if (!isGen && !isPowerConsumer(b.kind)) continue;
      let best: BuildingEntity | null = null;
      // 다중 타일 설비: 점유 칸 중 하나라도 공급 영역 안이면 연결
      const spec = BUILDINGS[b.kind];
      for (let dy = -sr; dy <= sr + spec.height - 1; dy++) {
        for (let dx = -sr; dx <= sr + spec.width - 1; dx++) {
          const p = this.poleAt(b.x + dx, b.y + dy);
          if (p && (best === null || p.id < best.id)) best = p;
        }
      }
      const root = best ? this.find(best.id) : -1;
      const g = root >= 0 ? byRoot.get(root) : undefined;
      const gi = root >= 0 ? idxByRoot.get(root) : undefined;
      if (!g || gi === undefined) {
        if (isGen) this.idleGenerators.push(b);
        else this.unconnected.push(b);
        continue;
      }
      if (isGen) g.generators.push(b);
      else g.consumers.push(b);
      this.gridByBuilding.set(b.id, g);
      this.gridIndexByTile[b.y * w.width + b.x] = gi;
    }
  }

  /**
   * 틱별 전력 정산(생산 단계 직전).
   * 수요가 있는 망의 발전기만 연소하며, 만족도 = min(1, 공급 / 수요).
   */
  settle(): void {
    this.ensureBuilt();
    let totalSupply = 0;
    let totalDemand = 0;
    let met = 0;
    for (const g of this.gridList) {
      let demand = 0;
      for (const c of g.consumers) {
        if (this.wants(c)) demand += BUILDINGS[c.kind].powerDemand;
      }
      let supply = 0;
      for (const gen of g.generators) {
        const out = BUILDINGS[gen.kind].powerSupply;
        if (demand > 0) {
          gen.active = burnGenerator(gen);
          if (gen.active) supply += out;
        } else {
          gen.active = false;
          if (generatorHasFuel(gen)) supply += out;
        }
      }
      g.demand = demand;
      g.supply = supply;
      g.satisfaction = demand === 0 ? 1 : Math.min(1, supply / demand);
      totalSupply += supply;
      totalDemand += demand;
      met += Math.min(supply, demand);
    }
    let unpowered = 0;
    for (const gen of this.idleGenerators) gen.active = false;
    for (const c of this.unconnected) {
      unpowered++;
      if (this.wants(c)) totalDemand += BUILDINGS[c.kind].powerDemand;
    }
    const s = this.stats;
    s.grids = this.gridList.length;
    s.supply = totalSupply;
    s.demand = totalDemand;
    s.satisfaction = totalDemand === 0 ? 1 : met / totalDemand;
    s.unpowered = unpowered;
  }
}
