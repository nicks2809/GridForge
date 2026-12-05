import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../src/sim/engine';
import { MachineStatus } from '../src/sim/production';
import { gateOutput } from '../src/sim/signals';
import { beltLine, newEngine, setResource } from './helpers';

function wire(e: SimulationEngine, cells: Array<[number, number]>): void {
  for (const [x, y] of cells) {
    const r = e.placeWire(x, y);
    if (!r.ok) throw new Error(`wire @${x},${y}: ${r.reason}`);
  }
}

describe('signals (신호 시스템)', () => {
  it('게이트 연산 진리표', () => {
    expect([gateOutput('and', 1, 1, 0), gateOutput('and', 1, 0, 0), gateOutput('and', 0, 0, 0)]).toEqual([1, 0, 0]);
    expect([gateOutput('or', 0, 2, 0), gateOutput('or', 0, 0, 0)]).toEqual([1, 0]);
    expect([gateOutput('not', 0, 5, 0), gateOutput('not', 3, 0, 0)]).toEqual([1, 0]);
    expect([gateOutput('gt', 3, 0, 2), gateOutput('gt', 2, 0, 2)]).toEqual([1, 0]);
    expect([gateOutput('lt', 1, 0, 2), gateOutput('lt', 2, 0, 2)]).toEqual([1, 0]);
    expect([gateOutput('eq', 2, 0, 2), gateOutput('eq', 1, 0, 2)]).toEqual([1, 0]);
  });

  it('신호선은 4방향 인접으로 네트워크를 이루고 조건 게이트 칸은 절연된다', () => {
    const e = newEngine(1);
    wire(e, [
      [5, 5],
      [6, 5],
      [7, 5],
      [6, 6],
      [9, 5], // 분리
      [6, 8], // 대각선 비연결
    ]);
    expect(e.signals.networkCount).toBe(3);
    expect(e.signals.networkAt(5, 5)).toBe(e.signals.networkAt(6, 6));
    expect(e.signals.networkAt(9, 5)).not.toBe(e.signals.networkAt(7, 5));
    // 중간 칸에 게이트를 놓으면 절연 → 분할
    expect(e.place('logic_gate', 6, 5, 2).ok).toBe(true);
    expect(e.signals.networkAt(6, 5)).toBe(-1);
    expect(e.signals.networkAt(5, 5)).not.toBe(e.signals.networkAt(7, 5));
    // 신호선 철거로 분할
    expect(e.remove(6, 5)).toBe(true);
    expect(e.removeWire(6, 5)).toBe(true);
    expect(e.signals.networkAt(5, 5)).not.toBe(e.signals.networkAt(6, 6));
    expect(e.hasWire(6, 5)).toBe(false);
  });

  it('벨트 센서가 막힘을 감지하면 제어 모드 2(값 = 0일 때 가동) 채굴기가 정지한다', () => {
    const e = newEngine(2);
    setResource(e, 20, 30, 'iron_ore');
    expect(e.place('miner', 20, 30, 1).ok).toBe(true);
    beltLine(e, 21, 30, 1, 2);
    expect(e.place('belt_sensor', 23, 30, 1).ok).toBe(true); // 정면(24,30) 비어 있음 → 막힘
    wire(e, [
      [23, 30],
      [23, 31],
      [22, 31],
      [21, 31],
      [20, 31],
      [20, 30],
    ]);
    expect(e.configure(20, 30, { control: 2 })).toBe(true);
    const miner = e.getBuildingAt(20, 30)!;
    const sensor = e.getBuildingAt(23, 30)!;
    e.stepMany(200);
    expect(sensor.item).toBe('iron_ore');
    expect(e.signalAt(20, 30)).toBe(1);
    expect(miner.active).toBe(false);
    expect(e.statusOf(miner)).toBe(MachineStatus.DISABLED);
    const held = e.countHeldItems();
    e.stepMany(300);
    expect(e.countHeldItems()).toBe(held); // 정지 상태 유지(채굴 없음)
    // 센서 필터를 다른 아이템으로 바꾸면 값 0 → 채굴 재개
    expect(e.configure(23, 30, { filter: 'copper_ore' })).toBe(true);
    e.stepMany(40);
    expect(e.signalAt(20, 30)).toBe(0);
    expect(e.statusOf(miner)).not.toBe(MachineStatus.DISABLED);
  });

  it('제어 모드 1 벨트는 신호가 없으면 정지하고 신호가 들어오면 다시 운송한다', () => {
    const e = newEngine(3);
    beltLine(e, 5, 20, 1, 5); // x=5..9
    expect(e.configure(7, 20, { control: 1 })).toBe(true);
    e.insertItem(5, 20, 'gear');
    e.stepMany(80);
    expect(e.getBuildingAt(7, 20)!.item).toBe('gear'); // 정지 벨트에 진입 후 멈춤
    expect(e.getBuildingAt(9, 20)!.item).toBeNull();
    // 막힌 센서(아이템 보유)를 신호원으로 연결
    expect(e.place('belt_sensor', 7, 22, 1).ok).toBe(true);
    e.insertItem(7, 22, 'coal');
    wire(e, [
      [7, 22],
      [7, 21],
      [7, 20],
    ]);
    e.stepMany(80);
    expect(e.getBuildingAt(9, 20)!.item).toBe('gear');
  });

  it('조건 게이트(AND)는 두 센서가 모두 켜졌을 때만 정면 네트워크로 1을 출력한다(1틱 지연)', () => {
    const e = newEngine(4);
    // 게이트(10,10) 북향: 좌 = (9,10), 우 = (11,10), 정면 = (10,9)
    expect(e.place('logic_gate', 10, 10, 0).ok).toBe(true);
    expect(e.configure(10, 10, { gateOp: 'and' })).toBe(true);
    expect(e.place('belt_sensor', 9, 12, 2).ok).toBe(true);
    expect(e.place('belt_sensor', 11, 12, 2).ok).toBe(true);
    wire(e, [
      [9, 12],
      [9, 11],
      [9, 10],
      [11, 12],
      [11, 11],
      [11, 10],
      [10, 9],
    ]);
    e.insertItem(9, 12, 'coal');
    e.step();
    e.step();
    expect(e.signalAt(10, 9)).toBe(0);
    e.insertItem(11, 12, 'coal');
    e.step(); // 이번 틱: 게이트가 A=1, B=1을 읽고 출력 1 저장
    expect(e.getBuildingAt(10, 10)!.signal).toBe(1);
    expect(e.signalAt(10, 9)).toBe(0); // 네트워크 반영은 다음 틱
    e.step();
    expect(e.signalAt(10, 9)).toBe(1);
  });

  it('순환 회로(NOT 자기 귀환)는 틱마다 진동하며 저장/로드 후에도 동일하게 진행한다', () => {
    const a = newEngine(5);
    expect(a.place('logic_gate', 10, 10, 0).ok).toBe(true);
    expect(a.configure(10, 10, { gateOp: 'not' })).toBe(true);
    wire(a, [
      [10, 9],
      [9, 9],
      [9, 10],
    ]);
    beltLine(a, 12, 9, 1, 3);
    wire(a, [
      [11, 9],
      [12, 9],
    ]);
    expect(a.configure(12, 9, { control: 1 })).toBe(true);
    const seq: number[] = [];
    for (let i = 0; i < 6; i++) {
      a.step();
      seq.push(a.getBuildingAt(10, 10)!.signal);
    }
    expect(seq).toEqual([1, 0, 1, 0, 1, 0]);
    a.stepMany(7);
    const json = JSON.stringify(a.serialize());
    const r = SimulationEngine.fromJSON(json);
    if (!r.ok) throw new Error(r.error);
    expect(JSON.stringify(r.engine.serialize())).toBe(json);
    a.stepMany(101);
    r.engine.stepMany(101);
    expect(JSON.stringify(r.engine.serialize())).toBe(JSON.stringify(a.serialize()));
  });

  it('신호로 정지된 측면 공급원은 합류 라운드로빈에서 양보 대상이 아니다(본선 기아 없음)', () => {
    const e = newEngine(6);
    beltLine(e, 10, 40, 1, 11); // x=10..20
    expect(e.place('chest', 21, 40, 1).ok).toBe(true);
    expect(e.place('belt', 15, 39, 2).ok).toBe(true); // 측면 합류(15,40)
    expect(e.configure(15, 39, { control: 1 })).toBe(true); // 신호 없음 → 정지
    e.insertItem(15, 39, 'coal');
    e.getBuildingAt(15, 39)!.progress = 1; // 정지 직전 타일 끝에 도달한 상태(테스트 전용 지정)
    let fed = 0;
    for (let t = 0; t < 600; t++) {
      if (e.insertItem(10, 40, 'iron_plate')) fed++;
      e.step();
    }
    const chest = e.getBuildingAt(21, 40)!;
    // 투입 주기 약 10틱 기준 600틱 ≈ 60개(기아 시 본선 5칸만 채우고 멈춤) → 본선이 정상 흐름
    expect(fed).toBeGreaterThanOrEqual(50);
    expect(chest.output.iron_plate ?? 0).toBeGreaterThanOrEqual(fed - 12);
    expect(chest.output.coal ?? 0).toBe(0);
  });

  it('진행 모드: 신호선은 회로망 연구가 필요하며 구리선 1을 소모하고 철거 시 환불된다', () => {
    const e = SimulationEngine.create(7, { sandbox: false });
    expect(e.placeWire(3, 3).ok).toBe(false);
    expect(e.isUnlocked('belt_sensor')).toBe(false);
    e.world.research.completed.push('electronics', 'circuit_network');
    e.world.inventory.copper_cable = 2;
    expect(e.placeWire(3, 3).ok).toBe(true);
    expect(e.placeWire(4, 3).ok).toBe(true);
    const r = e.placeWire(5, 3);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('재고 부족');
    expect(e.inventory.copper_cable).toBe(0);
    expect(e.removeWire(3, 3)).toBe(true);
    expect(e.inventory.copper_cable).toBe(1);
    expect(e.isUnlocked('logic_gate')).toBe(true);
  });

  it('설정 검증: 종류에 맞지 않거나 범위를 벗어난 값은 거부하고 아무것도 바꾸지 않는다', () => {
    const e = newEngine(8);
    e.place('logic_gate', 2, 2, 0);
    e.place('belt', 3, 2, 1);
    e.place('pole', 4, 2, 0);
    e.place('requester_chest', 5, 2, 1);
    expect(e.configure(2, 2, { gateOp: 'xor' as never })).toBe(false);
    expect(e.configure(2, 2, { amount: -1 })).toBe(false);
    expect(e.configure(2, 2, { amount: 1.5 })).toBe(false);
    expect(e.configure(2, 2, { control: 1 })).toBe(false); // 게이트는 제어 대상 아님
    expect(e.configure(3, 2, { filter: 'gear' })).toBe(false); // 일반 벨트 필터 불가
    expect(e.configure(4, 2, { control: 1 })).toBe(false);
    expect(e.configure(5, 2, { amount: 49 })).toBe(false); // 상자 용량 초과
    expect(e.configure(5, 2, { filter: 'gear', amount: 20 })).toBe(true);
    expect(e.configure(2, 2, { gateOp: 'eq', amount: 3, control: 1 })).toBe(false); // 하나라도 무효면 전체 거부
    expect(e.getBuildingAt(2, 2)!.gateOp).toBe('gt');
    expect(e.getBuildingAt(5, 2)!.filter).toBe('gear');
  });

  it('신호선이 없어도 NOT·비교 게이트 출력은 진리표대로 계산되고, 재구성 시 이전 네트워크 값이 잔존하지 않는다', () => {
    const e = newEngine(9);
    expect(e.place('logic_gate', 10, 10, 0).ok).toBe(true);
    expect(e.configure(10, 10, { gateOp: 'not' })).toBe(true);
    expect(e.place('logic_gate', 12, 10, 0).ok).toBe(true);
    expect(e.configure(12, 10, { gateOp: 'lt', amount: 1 })).toBe(true);
    expect(e.place('logic_gate', 14, 10, 0).ok).toBe(true);
    expect(e.configure(14, 10, { gateOp: 'eq', amount: 0 })).toBe(true);
    e.step();
    expect(e.getBuildingAt(10, 10)!.signal).toBe(1);
    expect(e.getBuildingAt(12, 10)!.signal).toBe(1);
    expect(e.getBuildingAt(14, 10)!.signal).toBe(1);

    // 센서로 값 1을 낸 네트워크를 지우고 다른 위치에 같은 개수의 네트워크를 만들 때 직전 값이 남지 않아야 한다(일시정지 조회)
    expect(e.place('belt_sensor', 5, 5, 1).ok).toBe(true);
    e.insertItem(5, 5, 'coal');
    wire(e, [[5, 5]]);
    e.step();
    expect(e.signalAt(5, 5)).toBe(1);
    expect(e.removeWire(5, 5)).toBe(true);
    wire(e, [[20, 20]]);
    expect(e.signalAt(20, 20)).toBe(0);
  });
});
