import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../src/sim/engine';
import { DRONE_ENERGY_MAX, DRONE_LAUNCH_ENERGY, DRONE_PORT_RANGE } from '../src/sim/registry';
import { newEngine } from './helpers';

function mustPlace(e: SimulationEngine, kind: Parameters<SimulationEngine['place']>[0], x: number, y: number, dir: 0 | 1 | 2 | 3 = 0): void {
  const r = e.place(kind, x, y, dir);
  if (!r.ok) throw new Error(`${kind} @${x},${y}: ${r.reason}`);
}

/** 드론 포트(20,20) + 전신주·발전기(석탄 5) + 공급 상자(26,20, 철판 n) + 요청 상자(14,22, 철판 amount) */
function setup(seed: number, plates = 20, amount = 10): SimulationEngine {
  const e = newEngine(seed);
  mustPlace(e, 'drone_port', 20, 20);
  mustPlace(e, 'pole', 21, 21);
  mustPlace(e, 'generator', 22, 21);
  for (let i = 0; i < 5; i++) e.insertItem(22, 21, 'coal');
  mustPlace(e, 'provider_chest', 26, 20);
  for (let i = 0; i < plates; i++) expect(e.insertItem(26, 20, 'iron_plate')).toBe(true);
  mustPlace(e, 'requester_chest', 14, 22, 2);
  expect(e.configure(14, 22, { filter: 'iron_plate', amount })).toBe(true);
  return e;
}

describe('drones (물류 드론)', () => {
  it('드론 포트 배치 시 드론 2기가 생성되고 철거 시 소멸한다', () => {
    const e = newEngine(1);
    mustPlace(e, 'drone_port', 10, 10);
    expect(e.world.drones.map((d) => d.port)).toEqual([e.getBuildingAt(10, 10)!.id, e.getBuildingAt(10, 10)!.id]);
    expect(e.world.drones.every((d) => d.phase === 0 && d.energy === DRONE_ENERGY_MAX)).toBe(true);
    expect(e.remove(10, 10)).toBe(true);
    expect(e.world.drones).toEqual([]);
  });

  it('요청 상자가 요청량까지 공급 상자에서 아이템을 받는다(아이템 보존)', () => {
    const e = setup(2);
    const held = e.countHeldItems();
    const provider = e.getBuildingAt(26, 20)!;
    const requester = e.getBuildingAt(14, 22)!;
    let sawCargo = false;
    for (let t = 0; t < 600; t++) {
      e.step();
      if (e.world.drones.some((d) => d.phase === 2)) sawCargo = true;
      expect(e.countHeldItems()).toBe(held - 0 - (5 - (e.getBuildingAt(22, 21)!.input.coal ?? 0)));
    }
    expect(sawCargo).toBe(true);
    expect(requester.output.iron_plate).toBe(10);
    expect(provider.output.iron_plate).toBe(10);
    // 요청 충족 후에는 추가 배정 없이 전부 귀환·대기
    expect(e.world.drones.every((d) => d.phase === 0)).toBe(true);
  });

  it('요청 상자는 정면으로 배출하고 드론이 계속 보충한다', () => {
    const e = setup(3, 40, 4);
    mustPlace(e, 'chest', 14, 23); // 요청 상자 정면(남쪽)
    e.stepMany(1500);
    const sink = e.getBuildingAt(14, 23)!;
    expect(sink.output.iron_plate ?? 0).toBeGreaterThan(20);
  });

  it('요청 상자는 벨트 입력을 받지 않는다', () => {
    const e = newEngine(4);
    mustPlace(e, 'requester_chest', 5, 5);
    expect(e.insertItem(5, 5, 'iron_plate')).toBe(false);
  });

  it('포트 반경 밖의 공급 상자는 배정되지 않는다', () => {
    const e = newEngine(5);
    mustPlace(e, 'drone_port', 10, 10);
    mustPlace(e, 'provider_chest', 10 + DRONE_PORT_RANGE + 1, 10);
    e.insertItem(10 + DRONE_PORT_RANGE + 1, 10, 'gear');
    mustPlace(e, 'requester_chest', 12, 10);
    e.configure(12, 10, { filter: 'gear', amount: 5 });
    e.stepMany(200);
    expect(e.world.drones.every((d) => d.phase === 0)).toBe(true);
    expect(e.getBuildingAt(12, 10)!.output.gear ?? 0).toBe(0);
  });

  it('충전 중인 드론은 포트 전력 수요를 만들고 전력이 없으면 충전되지 않는다', () => {
    const e = setup(6, 48, 48);
    e.stepMany(400);
    // 비행으로 에너지 소모 → 귀환 후 충전(전력 수요 발생)
    const charging = () => e.world.drones.some((d) => d.phase === 0 && d.energy < DRONE_ENERGY_MAX);
    let sawDemand = false;
    for (let t = 0; t < 600; t++) {
      e.step();
      if (charging() && e.powerStats.demand >= 5) sawDemand = true;
    }
    expect(sawDemand).toBe(true);

    // 전력 없는 포트: 소모만 되고 충전되지 않아 결국 발진 불가
    const u = newEngine(7);
    mustPlace(u, 'drone_port', 20, 20);
    mustPlace(u, 'provider_chest', 30, 20);
    for (let i = 0; i < 48; i++) u.insertItem(30, 20, 'iron_plate');
    mustPlace(u, 'requester_chest', 10, 20, 2);
    mustPlace(u, 'chest', 10, 21);
    u.configure(10, 20, { filter: 'iron_plate', amount: 4 });
    u.stepMany(6000);
    expect(u.world.drones.every((d) => d.energy < DRONE_LAUNCH_ENERGY || d.phase !== 0)).toBe(true);
    const moved = u.getBuildingAt(10, 21)!.output.iron_plate ?? 0;
    u.stepMany(2000);
    expect((u.getBuildingAt(10, 21)!.output.iron_plate ?? 0) - moved).toBeLessThanOrEqual(4);
    expect(u.powerStats.unpowered).toBe(1);
  });

  it('대상 상자 철거 시 작업을 취소하고 귀환한다(운반 중 화물은 소멸)', () => {
    const e = setup(8);
    // 적재 이동 중 공급 상자 철거 → 취소·귀환
    let guard = 0;
    while (!e.world.drones.some((d) => d.phase === 1) && guard++ < 50) e.step();
    expect(e.remove(26, 20)).toBe(true);
    e.stepMany(200);
    expect(e.world.drones.every((d) => d.phase === 0)).toBe(true);
    expect(e.getBuildingAt(14, 22)!.output.iron_plate ?? 0).toBe(0);

    // 하역 이동 중 요청 상자 철거 → 화물 소멸
    const f = setup(9);
    guard = 0;
    while (!f.world.drones.some((d) => d.phase === 2) && guard++ < 400) f.step();
    const cargo = f.world.drones.reduce((s, d) => s + (d.phase === 2 ? d.count : 0), 0);
    expect(cargo).toBeGreaterThan(0);
    const before = f.countHeldItems();
    expect(f.remove(14, 22)).toBe(true);
    f.step();
    expect(f.world.drones.some((d) => d.phase === 2)).toBe(false);
    expect(f.countHeldItems()).toBeLessThanOrEqual(before - cargo);
  });

  it('비행 중 저장/로드 후에도 동일하게 진행한다', () => {
    const a = setup(10, 48, 30);
    a.stepMany(57);
    expect(a.world.drones.some((d) => d.phase === 1 || d.phase === 2)).toBe(true);
    const json = JSON.stringify(a.serialize());
    const r = SimulationEngine.fromJSON(json);
    if (!r.ok) throw new Error(r.error);
    expect(JSON.stringify(r.engine.serialize())).toBe(json);
    a.stepMany(700);
    r.engine.stepMany(700);
    expect(JSON.stringify(r.engine.serialize())).toBe(JSON.stringify(a.serialize()));
    expect(a.getBuildingAt(14, 22)!.output.iron_plate).toBe(30);
  });

  it('적재 이동(phase 1) 중 요청 상자가 철거되면 공급 상자 재고를 건드리지 않고 귀환한다', () => {
    const e = setup(11, 20, 10);
    let guard = 0;
    while (!e.world.drones.some((d) => d.phase === 1) && guard++ < 50) e.step();
    expect(e.world.drones.some((d) => d.phase === 1)).toBe(true);
    expect(e.remove(14, 22)).toBe(true);
    e.stepMany(200);
    expect(e.getBuildingAt(26, 20)!.output.iron_plate).toBe(20);
    expect(e.world.drones.every((d) => d.phase === 0)).toBe(true);
  });

  it('요청 상자 필터 변경 시 이동 중인 이전 아이템 수량이 새 아이템 요청량을 차감하지 않는다', () => {
    const e = setup(12, 4, 4);
    for (let i = 0; i < 4; i++) expect(e.insertItem(26, 20, 'gear')).toBe(true);
    let guard = 0;
    while (!e.world.drones.some((d) => d.phase === 2 && d.item === 'iron_plate') && guard++ < 300) e.step();
    expect(e.world.drones.some((d) => d.phase === 2 && d.item === 'iron_plate' && d.count === 4)).toBe(true);
    expect(e.configure(14, 22, { filter: 'gear', amount: 4 })).toBe(true);
    e.stepMany(10); // 다음 배정 주기: 유휴 2번 드론이 즉시 gear 4개에 배정되어야 한다
    expect(e.world.drones.some((d) => (d.phase === 1 || d.phase === 2) && d.item === 'gear' && d.count === 4)).toBe(true);
    e.stepMany(400);
    const req = e.getBuildingAt(14, 22)!;
    expect(req.output.iron_plate).toBe(4);
    expect(req.output.gear).toBe(4);
  });
});
