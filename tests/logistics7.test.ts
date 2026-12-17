import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../src/sim/engine';
import { CommandHistory } from '../src/sim/history';
import { BELT_SPEED, FAST_BELT_SPEED } from '../src/sim/registry';
import type { BuildingKind, Direction, ItemId } from '../src/sim/types';
import { itemAt, newEngine } from './helpers';

/** 7주차 심화 물류: 고속 벨트(2배속)·필터 분배기(아이템 선별 분기) */

function line(e: SimulationEngine, kind: BuildingKind, x0: number, y: number, len: number, dir: Direction = 1): void {
  for (let i = 0; i < len; i++) {
    const r = e.place(kind, x0 + i, y, dir);
    if (!r.ok) throw new Error(`${kind}@${x0 + i},${y}: ${r.reason}`);
  }
}

/** (x, y) 벨트 시작점에 매 틱 아이템을 공급하고 끝의 상자가 받은 개수를 센다. */
function throughput(kind: BuildingKind, ticks: number): number {
  const e = newEngine(7);
  line(e, kind, 2, 5, 10);
  e.place('chest', 12, 5, 1);
  // 상자가 가득 차지 않도록 측정 구간을 상자 용량(48) 안으로 제한
  for (let t = 0; t < ticks; t++) {
    e.insertItem(2, 5, 'iron_plate');
    e.step();
  }
  return e.getBuildingAt(12, 5)!.output.iron_plate ?? 0;
}

describe('고속 벨트', () => {
  it('진행 속도는 일반 벨트의 2배(4틱/타일)이다', () => {
    expect(FAST_BELT_SPEED).toBe(BELT_SPEED * 2);
    const e = newEngine(1);
    line(e, 'fast_belt', 2, 5, 3);
    e.insertItem(2, 5, 'gear');
    e.stepMany(4);
    expect(itemAt(e, 3, 5)).toBe('gear');
    e.stepMany(4);
    expect(itemAt(e, 4, 5)).toBe('gear');
  });

  it('완전 공급 시 처리량이 일반 벨트의 약 2배다(분당 300 vs 150)', () => {
    const slow = throughput('belt', 220);
    const fast = throughput('fast_belt', 220);
    // 일반: 첫 도착(약 80틱) 후 8틱당 1개, 고속: 첫 도착(약 40틱) 후 4틱당 1개(상자 48 상한 이전)
    expect(slow).toBeGreaterThan(12);
    expect(fast).toBeGreaterThanOrEqual(slow * 2 - 2);
    expect(fast).toBeLessThan(48);
  });

  it('일반 벨트와 혼합 연결·측면 합류·순환 회전이 동작한다(아이템 보존)', () => {
    const e = newEngine(2);
    // 고속 → 일반 → 고속 직선
    line(e, 'fast_belt', 2, 5, 3);
    line(e, 'belt', 5, 5, 3);
    line(e, 'fast_belt', 8, 5, 3);
    e.place('chest', 11, 5, 1);
    // 측면 합류(남쪽에서 북향 고속 벨트)
    e.place('fast_belt', 6, 6, 0);
    let inserted = 0;
    for (let i = 0; i < 10; i++) {
      if (e.insertItem(2, 5, 'iron_plate')) inserted++;
      if (e.insertItem(6, 6, 'copper_plate')) inserted++;
      e.stepMany(10);
    }
    e.stepMany(200);
    const chest = e.getBuildingAt(11, 5)!.output;
    expect(inserted).toBeGreaterThanOrEqual(16);
    expect((chest.iron_plate ?? 0) + (chest.copper_plate ?? 0)).toBe(inserted);
    expect(chest.copper_plate ?? 0).toBeGreaterThan(5);
    expect(e.countHeldItems()).toBe(inserted);
  });

  it('가득 찬 고속/일반 혼합 순수 벨트 순환은 동시 회전한다(교착·복제 없음)', () => {
    const e = newEngine(3);
    const loop: Array<[number, number, Direction, BuildingKind]> = [
      [2, 2, 1, 'fast_belt'],
      [3, 2, 2, 'belt'],
      [3, 3, 3, 'fast_belt'],
      [2, 3, 0, 'belt'],
    ];
    for (const [x, y, d, k] of loop) e.place(k, x, y, d);
    const items: ItemId[] = ['iron_plate', 'gear', 'coal', 'circuit'];
    loop.forEach(([x, y], i) => e.insertItem(x, y, items[i]!));
    e.stepMany(37);
    expect(e.countHeldItems()).toBe(4);
    const after = loop.map(([x, y]) => itemAt(e, x, y));
    expect([...after].sort()).toEqual([...items].sort());
  });

  it('같은 종류 위 배치는 방향 교체(무료)이고 이종 벨트 교체는 거부된다', () => {
    const e = SimulationEngine.create(4, { sandbox: false });
    e.world.research.completed.push('logistics', 'electronics', 'electricity', 'automation', 'fast_logistics');
    e.world.inventory.gear = 10;
    const h = new CommandHistory(e);
    expect(h.place('fast_belt', 5, 5, 1).ok).toBe(true);
    const iron = e.inventory.iron_plate;
    const gear = e.inventory.gear;
    expect(h.place('fast_belt', 5, 5, 2).ok).toBe(true);
    expect(e.getBuildingAt(5, 5)!.dir).toBe(2);
    expect([e.inventory.iron_plate, e.inventory.gear]).toEqual([iron, gear]);
    expect(e.place('belt', 5, 5, 1).ok).toBe(false);
    h.undo();
    expect(e.getBuildingAt(5, 5)!.dir).toBe(1);
    h.redo();
    expect(e.getBuildingAt(5, 5)!.dir).toBe(2);
  });
});

describe('필터 분배기', () => {
  /** 후면 입력(서쪽) → 정면(동쪽)·좌(북)·우(남) 출력 상자 */
  function setup(filter: ItemId | null): SimulationEngine {
    const e = newEngine(11);
    e.place('belt', 4, 5, 1);
    e.place('filter_splitter', 5, 5, 1);
    e.configure(5, 5, { filter });
    e.place('chest', 6, 5, 1); // 정면
    e.place('chest', 5, 4, 0); // 좌
    e.place('chest', 5, 6, 2); // 우
    return e;
  }
  const chest = (e: SimulationEngine, x: number, y: number) => e.getBuildingAt(x, y)!.output;

  it('선별 아이템은 정면으로만, 나머지는 좌/우로 교대 분배한다', () => {
    const e = setup('gear');
    const seq: ItemId[] = ['gear', 'iron_plate', 'gear', 'copper_plate', 'iron_plate', 'gear', 'coal', 'circuit'];
    for (const it of seq) {
      expect(e.insertItem(4, 5, it)).toBe(true);
      e.stepMany(20);
    }
    expect(chest(e, 6, 5)).toEqual({ gear: 3 });
    const left = chest(e, 5, 4);
    const right = chest(e, 5, 6);
    const total = (o: Record<string, number | undefined>) => Object.values(o).reduce((s: number, n) => s + (n ?? 0), 0);
    expect(total(left) + total(right)).toBe(5);
    expect(Math.abs(total(left) - total(right))).toBeLessThanOrEqual(1);
    expect(left.gear ?? 0).toBe(0);
    expect(right.gear ?? 0).toBe(0);
  });

  it('필터 미지정이면 일반 분배기처럼 좌/우 교대로만 분배한다(정면 출력 없음)', () => {
    const e = setup(null);
    for (let i = 0; i < 6; i++) {
      e.insertItem(4, 5, 'gear');
      e.stepMany(20);
    }
    expect(chest(e, 6, 5)).toEqual({});
    expect(chest(e, 5, 4).gear).toBe(3);
    expect(chest(e, 5, 6).gear).toBe(3);
  });

  it('정면이 막히면 선별 아이템은 측면으로 우회하지 않고 대기한다(순도 보장)', () => {
    const e = newEngine(12);
    e.place('belt', 4, 5, 1);
    e.place('filter_splitter', 5, 5, 1);
    e.configure(5, 5, { filter: 'gear' });
    e.place('chest', 5, 4, 0);
    e.place('chest', 5, 6, 2);
    // 정면 비어 있음(건물 없음) → 톱니는 대기, 뒤의 철판도 막힘
    e.insertItem(4, 5, 'gear');
    e.stepMany(30);
    expect(itemAt(e, 5, 5)).toBe('gear');
    expect(e.getBuildingAt(5, 4)!.output.gear ?? 0).toBe(0);
    expect(e.getBuildingAt(5, 6)!.output.gear ?? 0).toBe(0);
    // 정면 벨트 설치 후 진행
    e.place('belt', 6, 5, 1);
    e.stepMany(5);
    expect(itemAt(e, 5, 5)).toBeNull();
  });

  it('측면 한쪽이 막히면 불일치 아이템은 반대쪽으로 보낸다', () => {
    const e = newEngine(13);
    e.place('belt', 4, 5, 1);
    e.place('filter_splitter', 5, 5, 1);
    e.configure(5, 5, { filter: 'gear' });
    e.place('chest', 5, 6, 2);
    for (let i = 0; i < 4; i++) {
      e.insertItem(4, 5, 'iron_plate');
      e.stepMany(20);
    }
    expect(e.getBuildingAt(5, 6)!.output.iron_plate).toBe(4);
  });

  it('후면 이외의 입력은 거부한다', () => {
    const e = newEngine(14);
    e.place('filter_splitter', 5, 5, 1);
    e.place('belt', 5, 4, 2); // 북쪽에서 남향(측면 입력)
    e.insertItem(5, 4, 'gear');
    e.stepMany(30);
    expect(itemAt(e, 5, 4)).toBe('gear');
    expect(itemAt(e, 5, 5)).toBeNull();
  });

  it('합류 중재는 운반 아이템의 실제 출력 방향만 고려한다(교착 없음, 결정론)', () => {
    // 필터 분배기 정면 벨트에 측면 공급원이 함께 합류
    const run = () => {
      const e = newEngine(15);
      e.place('belt', 4, 5, 1);
      e.place('filter_splitter', 5, 5, 1);
      e.configure(5, 5, { filter: 'gear' });
      e.place('belt', 6, 5, 1);
      e.place('belt', 7, 5, 1);
      e.place('chest', 8, 5, 1);
      e.place('belt', 6, 6, 0); // 남쪽 측면 합류
      e.place('chest', 5, 4, 0);
      e.place('chest', 5, 6, 2);
      let gears = 0;
      let irons = 0;
      let coppers = 0;
      for (let i = 0; i < 12; i++) {
        const item: ItemId = i % 2 === 0 ? 'gear' : 'iron_plate';
        if (e.insertItem(4, 5, item)) {
          if (item === 'gear') gears++;
          else irons++;
        }
        if (e.insertItem(6, 6, 'copper_plate')) coppers++;
        e.stepMany(9);
      }
      e.stepMany(200);
      return { e, gears, irons, coppers };
    };
    const a = run();
    const b = run();
    expect(JSON.stringify(a.e.serialize())).toBe(JSON.stringify(b.e.serialize()));
    const front = a.e.getBuildingAt(8, 5)!.output;
    expect(a.gears).toBeGreaterThan(3);
    expect(a.coppers).toBeGreaterThan(6);
    expect(front.gear).toBe(a.gears);
    expect(front.copper_plate).toBe(a.coppers);
    expect(front.iron_plate ?? 0).toBe(0);
    expect(a.e.countHeldItems()).toBe(a.gears + a.irons + a.coppers);
  });

  it('신호 제어(값 = 0일 때 정지)로 분배를 멈출 수 있다', () => {
    const e = setup('gear');
    e.configure(5, 5, { control: 1 });
    e.placeWire(5, 5);
    e.insertItem(4, 5, 'gear');
    e.stepMany(40);
    expect(itemAt(e, 5, 5)).toBe('gear');
    expect(e.getBuildingAt(6, 5)!.output.gear ?? 0).toBe(0);
  });
});
