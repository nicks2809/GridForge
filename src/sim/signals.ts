import { BUILDINGS, isChestKind, isControllable } from './registry';
import { DX, DY, rotateCCW, rotateCW } from './types';
import type { BuildingEntity, GateOp, ItemId, WorldState } from './types';

/** 재구성 중 신호선 칸 임시 표식 */
const WIRED = -2;

/**
 * 신호 시스템(헤드리스, 결정론).
 *
 * - 신호선은 점유 맵과 독립된 타일 오버레이(`world.wires`). 4방향으로 인접한 신호선 칸은 하나의 네트워크를 이룬다
 *   (유니온-파인드, 루트 = 최소 타일 인덱스). 조건 게이트가 놓인 칸은 절연(연결에서 제외)된다.
 * - 네트워크 값 = 소스 출력의 합. 소스: 벨트 센서(필터 일치 아이템 보유 시 1), 조건 게이트(저장된 `signal`).
 * - 게이트는 이번 틱 네트워크 값으로 새 출력을 계산해 `signal`에 저장한다 → 다음 틱 네트워크 값에 반영(1틱 지연).
 *   따라서 순환 회로도 평가 순서와 무관하게 결정론적이며, 세이브/로드 후에도 동일하게 진행한다.
 * - 제어(`control`)가 설정된 건물은 자기 칸(다중 타일 = 점유 칸들의 서로 다른 네트워크 합) 값으로 이번 틱 가동 여부가 정해진다(`world.signalOff`, 원점 칸에 기록).
 * - 네트워크 구조는 파생 상태(세이브 미포함). 신호선·건물 배치/철거·설정 변경 시 dirty → 다음 평가에서 재구성.
 */
export class SignalSystem {
  private dirty = true;
  /** 타일 → 네트워크 번호(-1 = 없음) */
  private netOfTile: Int32Array = new Int32Array(0);
  private values: Int32Array = new Int32Array(0);
  private netCount = 0;
  private wireCount = 0;
  private sensors: BuildingEntity[] = [];
  private chestSensors: BuildingEntity[] = [];
  private gates: BuildingEntity[] = [];
  private controlled: BuildingEntity[] = [];
  /** 직전 평가에서 signalOff를 1로 설정한 타일(다음 평가 시 초기화) */
  private offTiles: number[] = [];

  constructor(private readonly world: WorldState) {}

  markDirty(): void {
    this.dirty = true;
  }

  get networkCount(): number {
    this.ensureBuilt();
    return this.netCount;
  }

  get wireTiles(): number {
    this.ensureBuilt();
    return this.wireCount;
  }

  /** 타일의 네트워크 번호(-1 = 신호선 없음 또는 절연 칸) */
  networkAt(x: number, y: number): number {
    this.ensureBuilt();
    const w = this.world;
    if (x < 0 || y < 0 || x >= w.width || y >= w.height) return -1;
    return this.netOfTile[y * w.width + x]!;
  }

  /** 직전 평가 기준 타일의 네트워크 값(신호선 없으면 0) */
  valueAt(x: number, y: number): number {
    const net = this.networkAt(x, y);
    return net >= 0 && net < this.values.length ? this.values[net]! : 0;
  }

  private ensureBuilt(): void {
    if (this.dirty) this.rebuild();
  }

  private rebuild(): void {
    const w = this.world;
    this.dirty = false;
    const n = w.width * w.height;
    if (this.netOfTile.length !== n) this.netOfTile = new Int32Array(n);
    const net = this.netOfTile;
    net.fill(-1);
    this.sensors = [];
    this.chestSensors = [];
    this.gates = [];
    this.controlled = [];
    for (const b of w.buildingList) {
      if (b.kind === 'belt_sensor') this.sensors.push(b);
      else if (b.kind === 'chest_sensor') this.chestSensors.push(b);
      else if (b.kind === 'logic_gate') this.gates.push(b);
      if (b.control !== 0 && isControllable(b.kind)) this.controlled.push(b);
    }

    const wires = w.wires;
    const insulated = (i: number): boolean => {
      const id = w.occupancy[i]!;
      return id !== 0 && w.buildings.get(id)?.kind === 'logic_gate';
    };
    // 유니온-파인드(루트 = 최소 인덱스). 신호선 칸만 parent를 사용한다.
    const parent = new Int32Array(n);
    const find = (i: number): number => {
      let r = i;
      while (parent[r] !== r) r = parent[r]!;
      while (parent[i] !== r) {
        const next = parent[i]!;
        parent[i] = r;
        i = next;
      }
      return r;
    };
    let count = 0;
    for (let i = 0; i < n; i++) {
      parent[i] = i;
      if (wires[i] === 1 && !insulated(i)) {
        count++;
        net[i] = WIRED; // 임시 표식: 연결 대상
      }
    }
    this.wireCount = count;
    const union = (a: number, b: number): void => {
      const ra = find(a);
      const rb = find(b);
      if (ra === rb) return;
      if (ra < rb) parent[rb] = ra;
      else parent[ra] = rb;
    };
    for (let y = 0; y < w.height; y++) {
      for (let x = 0; x < w.width; x++) {
        const i = y * w.width + x;
        if (net[i] !== WIRED) continue;
        if (x + 1 < w.width && net[i + 1] === WIRED) union(i, i + 1);
        if (y + 1 < w.height && net[i + w.width] === WIRED) union(i, i + w.width);
      }
    }
    // 루트 첫 등장 순서(타일 인덱스 오름차순)로 네트워크 번호 부여(루트 = 최소 인덱스이므로 루트가 먼저 방문됨)
    let nets = 0;
    for (let i = 0; i < n; i++) {
      if (net[i] !== WIRED) continue;
      const r = find(i);
      net[i] = r === i ? nets++ : net[r]!;
    }
    this.netCount = nets;
    if (this.values.length !== nets) this.values = new Int32Array(nets);
    else this.values.fill(0);
  }

  private netAtIdx(x: number, y: number): number {
    const w = this.world;
    if (x < 0 || y < 0 || x >= w.width || y >= w.height) return -1;
    return this.netOfTile[y * w.width + x]!;
  }

  /**
   * 제어 건물이 읽는 값: 점유 칸들의 서로 다른 네트워크 값 합(1×1 = 자기 칸 네트워크).
   * 다중 타일 설비는 회전·청사진 회전과 무관하게 어느 칸의 신호선으로도 제어된다(최대 4개 네트워크, 할당 없음).
   */
  private controlValue(b: BuildingEntity): number {
    const values = this.values;
    const spec = BUILDINGS[b.kind];
    if (spec.width === 1 && spec.height === 1) {
      const net = this.netAtIdx(b.x, b.y);
      return net >= 0 ? values[net]! : 0;
    }
    let n0 = -1;
    let n1 = -1;
    let n2 = -1;
    let sum = 0;
    for (let dy = 0; dy < spec.height; dy++) {
      for (let dx = 0; dx < spec.width; dx++) {
        const net = this.netAtIdx(b.x + dx, b.y + dy);
        if (net < 0 || net === n0 || net === n1 || net === n2) continue;
        if (n0 < 0) n0 = net;
        else if (n1 < 0) n1 = net;
        else n2 = net;
        sum += values[net]!;
      }
    }
    return sum;
  }

  /** 틱 단계: 네트워크 값 산출 → 제어 대상 정지 여부 확정 → 게이트 출력 갱신(다음 틱 반영) */
  evaluate(): void {
    this.ensureBuilt();
    const w = this.world;
    const off = w.signalOff;
    for (let i = 0; i < this.offTiles.length; i++) off[this.offTiles[i]!] = 0;
    this.offTiles.length = 0;
    if (this.netCount === 0 && this.controlled.length === 0 && this.gates.length === 0) return;
    const values = this.values;
    values.fill(0);
    for (let i = 0; i < this.sensors.length; i++) {
      const s = this.sensors[i]!;
      if (!sensorReads(s)) continue;
      const net = this.netAtIdx(s.x, s.y);
      if (net >= 0) values[net] = values[net]! + 1;
    }
    for (let i = 0; i < this.chestSensors.length; i++) {
      const s = this.chestSensors[i]!;
      const net = this.netAtIdx(s.x, s.y);
      if (net < 0) continue;
      const v = chestSensorReading(w, s);
      if (v !== 0) values[net] = values[net]! + v;
    }
    for (let i = 0; i < this.gates.length; i++) {
      const g = this.gates[i]!;
      if (g.signal === 0) continue;
      const net = this.netAtIdx(g.x + DX[g.dir]!, g.y + DY[g.dir]!);
      if (net >= 0) values[net] = values[net]! + g.signal;
    }
    for (let i = 0; i < this.controlled.length; i++) {
      const b = this.controlled[i]!;
      const v = this.controlValue(b);
      const run = b.control === 1 ? v > 0 : v === 0;
      if (!run) {
        const idx = b.y * w.width + b.x;
        off[idx] = 1;
        this.offTiles.push(idx);
      }
    }
    for (let i = 0; i < this.gates.length; i++) {
      const g = this.gates[i]!;
      const l = rotateCCW(g.dir);
      const r = rotateCW(g.dir);
      const na = this.netAtIdx(g.x + DX[l]!, g.y + DY[l]!);
      const nb = this.netAtIdx(g.x + DX[r]!, g.y + DY[r]!);
      const a = na >= 0 ? values[na]! : 0;
      const b = nb >= 0 ? values[nb]! : 0;
      g.signal = gateOutput(g.gateOp, a, b, g.amount);
    }
  }
}

/** 벨트 센서 판독: 필터(null = 전체)와 일치하는 아이템을 싣고 있으면 true */
export function sensorReads(s: BuildingEntity): boolean {
  return s.item !== null && (s.filter === null || s.filter === s.item);
}

/**
 * 재고 센서 판독: 정면 칸 상자(저장·공급·요청)의 보유량(필터 null = 총량, 지정 시 해당 아이템 수).
 * 정면이 상자가 아니거나 맵 밖이면 0. 구조 캐시 없이 매 평가 점유 맵을 조회한다(철거·재배치 즉시 반영).
 */
export function chestSensorReading(world: WorldState, s: BuildingEntity): number {
  const fx = s.x + DX[s.dir]!;
  const fy = s.y + DY[s.dir]!;
  if (fx < 0 || fy < 0 || fx >= world.width || fy >= world.height) return 0;
  const id = world.occupancy[fy * world.width + fx]!;
  if (id === 0) return 0;
  const chest = world.buildings.get(id);
  if (!chest || !isChestKind(chest.kind)) return 0;
  if (s.filter !== null) return chest.output[s.filter] ?? 0;
  let total = 0;
  for (const k in chest.output) total += chest.output[k as ItemId] ?? 0;
  return total;
}

export function gateOutput(op: GateOp, a: number, b: number, k: number): number {
  switch (op) {
    case 'and':
      return a > 0 && b > 0 ? 1 : 0;
    case 'or':
      return a > 0 || b > 0 ? 1 : 0;
    case 'not':
      return a === 0 ? 1 : 0;
    case 'gt':
      return a > k ? 1 : 0;
    case 'lt':
      return a < k ? 1 : 0;
    case 'eq':
      return a === k ? 1 : 0;
  }
}

/** 이번 틱 신호로 정지된 건물인지(제어 미설정 건물은 항상 false) */
export function isSignalOff(world: WorldState, b: BuildingEntity): boolean {
  return b.control !== 0 && world.signalOff[b.y * world.width + b.x] === 1;
}
