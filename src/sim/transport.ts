import { chestAccept, generatorAccept, hubAccept, machineAccept, peekOutput } from './production';
import { FAST_BELT_SPEED, BELT_SPEED, TUNNEL_MAX_GAP, isBeltLike, isMachineKind, isOutputKind, isSplitterKind, isTransportKind } from './registry';
import { isSignalOff } from './signals';
import { outputPort } from './footprint';
import type { PortScratch } from './footprint';
import { DX, DY, rotateCCW, rotateCW } from './types';
import type { BuildingEntity, Direction, ItemId, WorldState } from './types';

/** 에포크 카운터 상한(도달 시 배열을 0으로 초기화해 32비트 부호 정수 오버플로우 방지) */
const EPOCH_LIMIT = 0x7ffffff0;

/** 출력 포트 계산용 모듈 스크래치(핫루프 할당 방지, 단일 스레드) */
const PORT: PortScratch = { x: 0, y: 0, fromX: 0, fromY: 0 };

/** 필터 분배기의 선별 일치 여부(필터 미지정 = 전 아이템 불일치 → 일반 분배) */
export function filterMatches(b: BuildingEntity, item: ItemId): boolean {
  return b.kind === 'filter_splitter' && b.filter !== null && b.filter === item;
}

/**
 * 틱 단위 운송 해석기.
 *
 * - 각 운송 노드(belt/splitter/tunnel_in/tunnel_out)는 틱당 정확히 한 번만 해석된다(이동 1회 보장).
 * - 하류 노드를 먼저 해석하는 재귀 방식으로 한 틱 안에서 연속 체인이 함께 전진한다.
 * - 모든 칸이 가득 찬 순수 벨트 순환 루프는 동시 회전으로 처리해 교착과 복제를 방지한다.
 * - 빈 벨트/지하 입구로의 합류는 목표의 inputCursor 기준 라운드로빈으로 중재한다.
 */
export class TransportSolver {
  /** 타일 인덱스별 방문 상태(visiting = epoch, done = epoch + 1, 미방문 < epoch) */
  private marks: Int32Array = new Int32Array(0);
  private epoch = 0;
  private visiting = 0;
  private done = 0;
  private readonly stack: BuildingEntity[] = [];

  constructor(private readonly world: WorldState) {}

  /** 1단계: 운송 노드 진행도 증가(신호로 정지된 노드는 제외, 고속 벨트는 2배속) */
  advance(transports: readonly BuildingEntity[]): void {
    const w = this.world;
    const off = w.signalOff;
    const width = w.width;
    for (let i = 0; i < transports.length; i++) {
      const b = transports[i]!;
      if (b.item !== null && b.progress < 1 && (b.control === 0 || off[b.y * width + b.x] === 0)) {
        b.progress = Math.min(1, b.progress + (b.kind === 'fast_belt' ? FAST_BELT_SPEED : BELT_SPEED));
      }
    }
  }

  /** 2단계: 진행도 1에 도달한 아이템 이송 */
  resolveAll(transports: readonly BuildingEntity[]): void {
    const w = this.world;
    const tiles = w.width * w.height;
    if (this.marks.length !== tiles) {
      this.marks = new Int32Array(tiles);
      this.epoch = 0;
    } else if (this.epoch >= EPOCH_LIMIT) {
      this.marks.fill(0);
      this.epoch = 0;
    }
    this.epoch += 2;
    const visiting = this.epoch;
    this.visiting = visiting;
    this.done = visiting + 1;
    this.stack.length = 0;
    const marks = this.marks;
    const width = w.width;
    for (let i = 0; i < transports.length; i++) {
      const b = transports[i]!;
      if (marks[b.y * width + b.x]! < visiting) {
        this.resolve(b);
      }
    }
  }

  private resolve(b: BuildingEntity): void {
    const w = this.world;
    const idx = b.y * w.width + b.x;
    if (b.item === null || b.progress < 1 || (b.control !== 0 && w.signalOff[idx] === 1)) {
      this.marks[idx] = this.done;
      return;
    }
    this.marks[idx] = this.visiting;
    this.stack.push(b);
    if (b.kind === 'filter_splitter' && filterMatches(b, b.item)) {
      // 선별 일치 아이템은 정면으로만(막히면 대기, 측면 우회 없음)
      this.tryPushDir(b, b.dir);
    } else if (isSplitterKind(b.kind)) {
      const left = rotateCCW(b.dir);
      const right = rotateCW(b.dir);
      const first = b.splitterToggle === 0 ? left : right;
      const second = b.splitterToggle === 0 ? right : left;
      if (this.tryPushDir(b, first)) {
        b.splitterToggle = first === left ? 1 : 0;
      } else if (this.tryPushDir(b, second)) {
        b.splitterToggle = second === left ? 1 : 0;
      }
    } else if (b.kind === 'tunnel_in') {
      const exit = tunnelPartner(w, b);
      if (exit) this.tryPushTo(b, exit);
    } else {
      this.tryPushDir(b, b.dir);
    }
    this.stack.pop();
    this.marks[idx] = this.done;
  }

  private tryPushDir(b: BuildingEntity, dir: Direction): boolean {
    const target = buildingAt(this.world, b.x + DX[dir]!, b.y + DY[dir]!);
    return target !== null && this.tryPushTo(b, target);
  }

  private tryPushTo(b: BuildingEntity, target: BuildingEntity): boolean {
    const w = this.world;
    if (isTransportKind(target.kind)) {
      const mark = this.marks[target.y * w.width + target.x]!;
      if (mark < this.visiting) {
        this.resolve(target);
        // 하류 해석 중 b가 순환 회전에 포함되어 이미 이동한 경우
        if (this.marks[b.y * w.width + b.x] === this.done) return true;
      } else if (mark === this.visiting) {
        return this.rotateCycle(target);
      }
    }

    const item = b.item;
    if (item === null) return false;
    if (!mayFeed(w, b, b.x, b.y, target, this.marks, this.visiting)) return false;
    if (acceptItem(w, target, item, b.x, b.y)) {
      b.item = null;
      b.progress = 0;
      return true;
    }
    return false;
  }

  /**
   * 스택상 target부터 최상단까지가 하나의 순환을 이룬다.
   * 전부 벨트이며 모든 이송이 정상 진입(정면 충돌 아님)일 때만 동시 회전한다.
   */
  private rotateCycle(target: BuildingEntity): boolean {
    const start = this.stack.indexOf(target);
    if (start < 0) return false;
    const n = this.stack.length - start;
    if (n < 2) return false;
    for (let i = start; i < this.stack.length; i++) {
      const cur = this.stack[i]!;
      const next = i + 1 < this.stack.length ? this.stack[i + 1]! : target;
      if (!isBeltLike(cur.kind) || !isBeltLike(next.kind) || cur.item === null) return false;
      if (!beltAcceptsFrom(next, cur.x, cur.y)) return false;
    }
    const last = this.stack[this.stack.length - 1]!;
    const carry = last.item;
    for (let i = this.stack.length - 1; i > start; i--) {
      this.stack[i]!.item = this.stack[i - 1]!.item;
    }
    target.item = carry;
    const width = this.world.width;
    const done = this.done;
    for (let i = start; i < this.stack.length; i++) {
      const node = this.stack[i]!;
      node.progress = 0;
      this.marks[node.y * width + node.x] = done;
    }
    return true;
  }
}

function buildingAt(world: WorldState, x: number, y: number): BuildingEntity | null {
  if (x < 0 || y < 0 || x >= world.width || y >= world.height) return null;
  const id = world.occupancy[y * world.width + x]!;
  return id === 0 ? null : (world.buildings.get(id) ?? null);
}

/** 벨트형 노드가 (fromX, fromY) 타일로부터 입력을 받을 수 있는지(정면 입력 금지) */
function beltAcceptsFrom(belt: BuildingEntity, fromX: number, fromY: number): boolean {
  const frontX = belt.x + DX[belt.dir]!;
  const frontY = belt.y + DY[belt.dir]!;
  return !(fromX === frontX && fromY === frontY);
}

/** 분배기류는 후면 타일에서만 입력을 받는다. */
function splitterAcceptsFrom(s: BuildingEntity, fromX: number, fromY: number): boolean {
  const backX = s.x - DX[s.dir]!;
  const backY = s.y - DY[s.dir]!;
  return fromX === backX && fromY === backY;
}

/** target 기준 (x, y)가 인접한 방향(0..3), 인접하지 않으면 -1 */
function sideOf(target: BuildingEntity, x: number, y: number): number {
  for (let d = 0; d < 4; d++) {
    if (target.x + DX[d]! === x && target.y + DY[d]! === y) return d;
  }
  return -1;
}

/**
 * 지하 벨트 입구의 연결 출구: 진행 방향 1..(TUNNEL_MAX_GAP+1)칸 내 같은 방향의 첫 출구.
 * 같은 방향 입구를 먼저 만나면 연결하지 않는다(출구 공유 방지).
 */
export function tunnelPartner(world: WorldState, entrance: BuildingEntity): BuildingEntity | null {
  for (let d = 1; d <= TUNNEL_MAX_GAP + 1; d++) {
    const b = buildingAt(world, entrance.x + DX[entrance.dir]! * d, entrance.y + DY[entrance.dir]! * d);
    if (!b || b.dir !== entrance.dir) continue;
    if (b.kind === 'tunnel_out') return b;
    if (b.kind === 'tunnel_in') return null;
  }
  return null;
}

/** 지하 벨트 출구의 연결 입구(tunnelPartner와 대칭 규칙) */
export function tunnelEntranceOf(world: WorldState, exit: BuildingEntity): BuildingEntity | null {
  for (let d = 1; d <= TUNNEL_MAX_GAP + 1; d++) {
    const b = buildingAt(world, exit.x - DX[exit.dir]! * d, exit.y - DY[exit.dir]! * d);
    if (!b || b.dir !== exit.dir) continue;
    if (b.kind === 'tunnel_in') return b;
    if (b.kind === 'tunnel_out') return null;
  }
  return null;
}

/** n이 target 타일로 아이템을 내보내는 위치/방향인지(필터 분배기는 운반 아이템의 실제 출력 방향, 다중 타일 설비는 출력 포트 기준) */
function outputsInto(n: BuildingEntity, target: BuildingEntity): boolean {
  if (n.kind === 'filter_splitter' && n.item !== null && filterMatches(n, n.item)) {
    return n.x + DX[n.dir]! === target.x && n.y + DY[n.dir]! === target.y;
  }
  if (isSplitterKind(n.kind)) {
    const l = rotateCCW(n.dir);
    const r = rotateCW(n.dir);
    return (n.x + DX[l]! === target.x && n.y + DY[l]! === target.y) || (n.x + DX[r]! === target.x && n.y + DY[r]! === target.y);
  }
  if (n.kind === 'tunnel_in' || n.kind === 'hub') return false;
  if (isTransportKind(n.kind)) return n.x + DX[n.dir]! === target.x && n.y + DY[n.dir]! === target.y;
  outputPort(n, PORT);
  return PORT.x === target.x && PORT.y === target.y;
}

/**
 * 합류 중재 대상 공급원 판정.
 * - 운송 단계(marks 존재): 아직 해석되지 않은 준비된 운송 노드 + 출력 버퍼 보유 설비
 * - 배출 단계(marks = null): 출력 버퍼 보유 설비만
 */
function isReadyFeeder(world: WorldState, n: BuildingEntity, target: BuildingEntity, marks: Int32Array | null, visiting: number): boolean {
  if (!outputsInto(n, target)) return false;
  if (isSignalOff(world, n)) return false; // 정지된 공급원은 이번 틱 이송하지 않으므로 양보 대상 아님
  if (isTransportKind(n.kind)) {
    if (marks === null || marks[n.y * world.width + n.x]! >= visiting) return false;
    return n.item !== null && n.progress >= 1;
  }
  return isOutputKind(n.kind) && peekOutput(n) !== null;
}

/**
 * 라운드로빈 합류 중재: 빈 벨트/지하 입구에 대해 inputCursor부터 순회하여
 * src보다 앞선 순번의 준비된 공급원이 있으면 양보(false)한다.
 * (fromX, fromY) = src가 아이템을 내보내는 자기 점유 칸(1×1 = 자기 칸, 다중 타일 = 출력 포트 인접 칸).
 */
function mayFeed(
  world: WorldState,
  src: BuildingEntity,
  fromX: number,
  fromY: number,
  target: BuildingEntity,
  marks: Int32Array | null,
  visiting: number,
): boolean {
  if ((!isBeltLike(target.kind) && target.kind !== 'tunnel_in') || target.item !== null) return true;
  const srcSide = sideOf(target, fromX, fromY);
  if (srcSide < 0) return true;
  for (let k = 0; k < 4; k++) {
    const side = (target.inputCursor + k) & 3;
    if (side === target.dir) continue;
    if (side === srcSide) return true;
    const n = buildingAt(world, target.x + DX[side]!, target.y + DY[side]!);
    if (n && n !== src && isReadyFeeder(world, n, target, marks, visiting)) return false;
  }
  return true;
}

/** 수락 성공 시 다음 우선 입력 측을 갱신한다. */
function advanceCursor(target: BuildingEntity, fromX: number, fromY: number): void {
  const side = sideOf(target, fromX, fromY);
  if (side >= 0) target.inputCursor = ((side + 1) & 3) as Direction;
}

/**
 * (fromX, fromY) 타일에서 target 건물로 아이템 1개 이송을 시도한다.
 * 성공 시 target에 아이템이 적재되고 true를 반환한다.
 */
export function acceptItem(
  world: WorldState,
  target: BuildingEntity,
  item: ItemId,
  fromX: number,
  fromY: number,
): boolean {
  switch (target.kind) {
    case 'belt':
    case 'fast_belt':
    case 'belt_sensor':
    case 'tunnel_in':
      if (target.item !== null || !beltAcceptsFrom(target, fromX, fromY)) return false;
      target.item = item;
      target.progress = 0;
      advanceCursor(target, fromX, fromY);
      return true;
    case 'tunnel_out': {
      if (target.item !== null) return false;
      const entrance = tunnelEntranceOf(world, target);
      if (!entrance || entrance.x !== fromX || entrance.y !== fromY) return false;
      target.item = item;
      target.progress = 0;
      return true;
    }
    case 'splitter':
    case 'filter_splitter':
      if (target.item !== null || !splitterAcceptsFrom(target, fromX, fromY)) return false;
      target.item = item;
      target.progress = 0;
      return true;
    case 'hub':
      return hubAccept(world, item);
    case 'chest':
    case 'provider_chest':
      return chestAccept(target, item);
    case 'generator':
      return generatorAccept(target, item);
    case 'miner':
    case 'electric_miner':
    case 'pole':
    case 'requester_chest':
    case 'logic_gate':
    case 'chest_sensor':
    case 'drone_port':
      return false;
    default:
      return isMachineKind(target.kind) ? machineAccept(target, item) : false;
  }
}

/** 채굴기/생산 설비/상자의 출력 포트(1×1 = 정면 타일)로 아이템 배출을 시도한다(합류 라운드로빈 적용). */
export function pushToFront(world: WorldState, b: BuildingEntity, item: ItemId): boolean {
  outputPort(b, PORT);
  const fromX = PORT.fromX;
  const fromY = PORT.fromY;
  const target = buildingAt(world, PORT.x, PORT.y);
  if (!target) return false;
  if (!mayFeed(world, b, fromX, fromY, target, null, 0)) return false;
  return acceptItem(world, target, item, fromX, fromY);
}
