import { machineAccept, hubAccept } from './production';
import { BELT_SPEED, isMachineKind } from './registry';
import { DX, DY, rotateCCW, rotateCW } from './types';
import type { BuildingEntity, Direction, ItemId, WorldState } from './types';

const VISITING = 1;
const DONE = 2;

/**
 * 틱 단위 운송 해석기.
 *
 * - 각 운송 노드(belt/splitter)는 틱당 정확히 한 번만 해석된다(이동 1회 보장).
 * - 하류 노드를 먼저 해석하는 재귀 방식으로 한 틱 안에서 연속 체인이 함께 전진한다.
 * - 모든 칸이 가득 찬 순수 벨트 순환 루프는 동시 회전으로 처리해 교착과 복제를 방지한다.
 */
export class TransportSolver {
  private readonly marks = new Map<number, number>();
  private readonly stack: BuildingEntity[] = [];

  constructor(private readonly world: WorldState) {}

  /** 1단계: 운송 노드 진행도 증가 */
  advance(): void {
    const list = this.world.buildingList;
    for (let i = 0; i < list.length; i++) {
      const b = list[i]!;
      if ((b.kind === 'belt' || b.kind === 'splitter') && b.item !== null && b.progress < 1) {
        b.progress = Math.min(1, b.progress + BELT_SPEED);
      }
    }
  }

  /** 2단계: 진행도 1에 도달한 아이템 이송 */
  resolveAll(): void {
    this.marks.clear();
    this.stack.length = 0;
    const list = this.world.buildingList;
    for (let i = 0; i < list.length; i++) {
      const b = list[i]!;
      if ((b.kind === 'belt' || b.kind === 'splitter') && !this.marks.has(b.id)) {
        this.resolve(b);
      }
    }
  }

  private resolve(b: BuildingEntity): void {
    if (b.item === null || b.progress < 1) {
      this.marks.set(b.id, DONE);
      return;
    }
    this.marks.set(b.id, VISITING);
    this.stack.push(b);
    if (b.kind === 'belt') {
      this.tryPush(b, b.dir);
    } else {
      const left = rotateCCW(b.dir);
      const right = rotateCW(b.dir);
      const first = b.splitterToggle === 0 ? left : right;
      const second = b.splitterToggle === 0 ? right : left;
      if (this.tryPush(b, first)) {
        b.splitterToggle = first === left ? 1 : 0;
      } else if (this.tryPush(b, second)) {
        b.splitterToggle = second === left ? 1 : 0;
      }
    }
    this.stack.pop();
    this.marks.set(b.id, DONE);
  }

  private tryPush(b: BuildingEntity, dir: Direction): boolean {
    const w = this.world;
    const tx = b.x + DX[dir]!;
    const ty = b.y + DY[dir]!;
    if (tx < 0 || ty < 0 || tx >= w.width || ty >= w.height) return false;
    const tid = w.occupancy[ty * w.width + tx]!;
    if (tid === 0) return false;
    const target = w.buildings.get(tid);
    if (!target) return false;

    if (target.kind === 'belt' || target.kind === 'splitter') {
      const mark = this.marks.get(target.id);
      if (mark === undefined) {
        this.resolve(target);
        // 하류 해석 중 b가 순환 회전에 포함되어 이미 이동한 경우
        if (this.marks.get(b.id) === DONE) return true;
      } else if (mark === VISITING) {
        return this.rotateCycle(target);
      }
    }

    const item = b.item;
    if (item === null) return false;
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
      if (cur.kind !== 'belt' || cur.item === null) return false;
      if (!beltAcceptsFrom(next, cur.x, cur.y)) return false;
    }
    const last = this.stack[this.stack.length - 1]!;
    const carry = last.item;
    for (let i = this.stack.length - 1; i > start; i--) {
      this.stack[i]!.item = this.stack[i - 1]!.item;
    }
    target.item = carry;
    for (let i = start; i < this.stack.length; i++) {
      const node = this.stack[i]!;
      node.progress = 0;
      this.marks.set(node.id, DONE);
    }
    return true;
  }
}

/** 벨트가 (fromX, fromY) 타일로부터 입력을 받을 수 있는지(정면 입력 금지) */
function beltAcceptsFrom(belt: BuildingEntity, fromX: number, fromY: number): boolean {
  const frontX = belt.x + DX[belt.dir]!;
  const frontY = belt.y + DY[belt.dir]!;
  return !(fromX === frontX && fromY === frontY);
}

/** 분배기는 후면 타일에서만 입력을 받는다. */
function splitterAcceptsFrom(s: BuildingEntity, fromX: number, fromY: number): boolean {
  const backX = s.x - DX[s.dir]!;
  const backY = s.y - DY[s.dir]!;
  return fromX === backX && fromY === backY;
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
      if (target.item !== null || !beltAcceptsFrom(target, fromX, fromY)) return false;
      target.item = item;
      target.progress = 0;
      return true;
    case 'splitter':
      if (target.item !== null || !splitterAcceptsFrom(target, fromX, fromY)) return false;
      target.item = item;
      target.progress = 0;
      return true;
    case 'hub':
      return hubAccept(world, item);
    case 'miner':
      return false;
    default:
      return isMachineKind(target.kind) ? machineAccept(target, item) : false;
  }
}

/** 채굴기/생산 설비의 정면 타일로 아이템 배출을 시도한다. */
export function pushToFront(world: WorldState, b: BuildingEntity, item: ItemId): boolean {
  const tx = b.x + DX[b.dir]!;
  const ty = b.y + DY[b.dir]!;
  if (tx < 0 || ty < 0 || tx >= world.width || ty >= world.height) return false;
  const tid = world.occupancy[ty * world.width + tx]!;
  if (tid === 0) return false;
  const target = world.buildings.get(tid);
  if (!target) return false;
  return acceptItem(world, target, item, b.x, b.y);
}
