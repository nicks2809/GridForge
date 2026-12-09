import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../src/sim/engine';
import { CommandHistory } from '../src/sim/history';
import { captureBlueprint, parseBlueprint, rotateBlueprint, serializeBlueprint } from '../src/sim/blueprint';
import type { Blueprint } from '../src/sim/blueprint';
import { chestSensorReading } from '../src/sim/signals';

/**
 * 5주차: 상자 재고 신호(재고 센서) 단위 테스트 + 완료 기준 통합 테스트.
 * 완료 기준: 상자 재고 신호 + 비교 게이트 + 제어 벨트로 구성된 자동 제어 모듈을 청사진 v2로 복사·회전·붙여넣어 동일 동작한다.
 */

describe('재고 센서 (chest_sensor)', () => {
  it('정면 상자의 총 보유량 또는 필터 아이템 수를 자기 칸 신호망에 출력한다', () => {
    const e = SimulationEngine.create(1);
    e.place('chest', 10, 10, 0);
    e.place('chest_sensor', 10, 11, 0); // 북향 → 정면 (10,10)
    e.placeWire(10, 11);
    for (let i = 0; i < 5; i++) e.insertItem(10, 10, 'iron_plate');
    for (let i = 0; i < 3; i++) e.insertItem(10, 10, 'gear');
    e.step();
    expect(e.signalAt(10, 11)).toBe(8);
    e.configure(10, 11, { filter: 'gear' });
    e.step();
    expect(e.signalAt(10, 11)).toBe(3);
    e.configure(10, 11, { filter: 'circuit' });
    e.step();
    expect(e.signalAt(10, 11)).toBe(0);
  });

  it('공급·요청 상자도 판독하며, 정면이 상자가 아니거나 철거되면 0', () => {
    const e = SimulationEngine.create(1);
    e.place('provider_chest', 5, 5, 0);
    e.place('chest_sensor', 6, 5, 3); // 서향 → 정면 (5,5)
    for (let i = 0; i < 4; i++) e.insertItem(5, 5, 'coal');
    expect(chestSensorReading(e.world, e.getBuildingAt(6, 5)!)).toBe(4);
    e.place('requester_chest', 8, 8, 0);
    e.getBuildingAt(8, 8)!.output.gear = 6;
    e.place('chest_sensor', 8, 9, 0);
    expect(chestSensorReading(e.world, e.getBuildingAt(8, 9)!)).toBe(6);
    e.place('belt', 12, 12, 1);
    e.place('chest_sensor', 12, 13, 0); // 정면이 벨트
    e.insertItem(12, 12, 'gear');
    expect(chestSensorReading(e.world, e.getBuildingAt(12, 13)!)).toBe(0);
    e.remove(5, 5);
    expect(chestSensorReading(e.world, e.getBuildingAt(6, 5)!)).toBe(0);
    e.place('chest_sensor', 0, 0, 0); // 정면이 맵 밖
    expect(chestSensorReading(e.world, e.getBuildingAt(0, 0)!)).toBe(0);
  });

  it('같은 네트워크의 다른 소스와 합산되고, 신호선이 없으면 출력하지 않으며, 아이템을 받지 않는다', () => {
    const e = SimulationEngine.create(1);
    e.place('chest', 10, 10, 0);
    e.place('chest_sensor', 10, 11, 0);
    e.place('chest', 12, 10, 0);
    e.place('chest_sensor', 12, 11, 0);
    for (let i = 0; i < 2; i++) e.insertItem(10, 10, 'gear');
    for (let i = 0; i < 7; i++) e.insertItem(12, 10, 'gear');
    e.step();
    expect(e.signals.networkCount).toBe(0);
    for (const x of [10, 11, 12]) e.placeWire(x, 11);
    e.step();
    expect(e.signalAt(11, 11)).toBe(9);
    e.place('belt', 9, 11, 1); // 센서를 향한 벨트
    e.insertItem(9, 11, 'gear');
    e.stepMany(30);
    expect(e.getBuildingAt(9, 11)!.item).toBe('gear'); // 막힘(센서는 입력 거부)
    expect(e.getBuildingAt(10, 11)!.item).toBeNull();
  });

  it('연구 회로망으로 해금되고 비용은 철판 2 · 회로 1', () => {
    const e = SimulationEngine.create(1, { sandbox: false });
    expect(e.isUnlocked('chest_sensor')).toBe(false);
    e.world.research.completed.push('electronics', 'circuit_network');
    expect(e.isUnlocked('chest_sensor')).toBe(true);
    expect(e.costOf('chest_sensor')).toEqual({ iron_plate: 2, circuit: 1 });
  });
});

// ---- 완료 기준 통합 테스트 ----

const THRESHOLD = 10;
const SOURCE_ITEMS = 30;

/**
 * 재고 임계치 자동 제어 모듈(4×4, 원점 기준 상대 좌표).
 *   (0,0) 공급 저장 상자(동향) → (1,0) 제어 벨트(control 1 = 신호 > 0일 때 가동) → (2,0) 벨트 → (3,0) 대상 저장 상자(북향 = 모듈 밖 빈칸으로 배출 불가)
 *   (3,1) 재고 센서(북향, 대상 상자 판독) ─ 신호선 (3,1)(3,2) → (2,2) 비교 게이트(남향: 좌 = 동 (3,2), A < K=10)
 *   게이트 정면 (2,3) ─ 신호선 (2,3)(1,3)(0,3)(0,2)(0,1)(1,1)(1,0) → 제어 벨트
 */
function buildModule(e: SimulationEngine, ox: number, oy: number): void {
  const ok = (r: { ok: boolean; reason?: string }) => {
    if (!r.ok) throw new Error(r.reason);
  };
  ok(e.place('chest', ox, oy, 1));
  ok(e.place('belt', ox + 1, oy, 1));
  ok(e.place('belt', ox + 2, oy, 1));
  ok(e.place('chest', ox + 3, oy, 0));
  ok(e.place('chest_sensor', ox + 3, oy + 1, 0));
  ok(e.place('logic_gate', ox + 2, oy + 2, 2));
  expect(e.configure(ox + 1, oy, { control: 1 })).toBe(true);
  expect(e.configure(ox + 2, oy + 2, { gateOp: 'lt', amount: THRESHOLD })).toBe(true);
  const wires: Array<[number, number]> = [
    [3, 1],
    [3, 2],
    [2, 3],
    [1, 3],
    [0, 3],
    [0, 2],
    [0, 1],
    [1, 1],
    [1, 0],
  ];
  for (const [dx, dy] of wires) ok(e.placeWire(ox + dx, oy + dy));
}

/** 청사진 회전과 동일한 좌표 변환을 rot회 적용(모듈 내 지점 추적용) */
function rotatePoint(x: number, y: number, w: number, h: number, rot: number): [number, number] {
  let px = x;
  let py = y;
  let cw = w;
  let ch = h;
  for (let i = 0; i < rot; i++) {
    const nx = ch - 1 - py;
    py = px;
    px = nx;
    [cw, ch] = [ch, cw];
  }
  return [px, py];
}

function chestCount(e: SimulationEngine, x: number, y: number): number {
  const b = e.getBuildingAt(x, y)!;
  expect(b.kind).toBe('chest');
  return Object.values(b.output).reduce((s, n) => s + (n ?? 0), 0);
}

describe('완료 기준: 재고 신호 자동 제어 모듈 × 청사진 v2', () => {
  it('제어가 없으면 대상 상자로 전량 이동한다(기준선)', () => {
    const e = SimulationEngine.create(5);
    buildModule(e, 10, 10);
    e.configure(11, 10, { control: 0 });
    for (let i = 0; i < SOURCE_ITEMS; i++) expect(e.insertItem(10, 10, 'iron_plate')).toBe(true);
    e.stepMany(600);
    expect(chestCount(e, 13, 10)).toBe(SOURCE_ITEMS);
  });

  it('복사·회전(0~3회)·JSON 공유·붙여넣기한 모듈이 원본과 틱 단위로 동일하게 임계치에서 정지한다', () => {
    const e = SimulationEngine.create(5);
    const origin: [number, number] = [6, 6];
    buildModule(e, ...origin);
    const bp = captureBlueprint(e.world, origin[0], origin[1], origin[0] + 3, origin[1] + 3)!;
    expect([bp.width, bp.height, bp.entries.length, bp.wires.length]).toEqual([4, 4, 6, 9]);

    const h = new CommandHistory(e);
    const modules: Array<{ ox: number; oy: number; rot: number }> = [{ ox: origin[0], oy: origin[1], rot: 0 }];
    const targets: Array<[number, number]> = [
      [20, 6],
      [6, 44],
      [44, 44],
      [48, 10],
    ];
    let shared: Blueprint = bp;
    for (let rot = 0; rot < 4; rot++) {
      // 공유 문자열 왕복(v2) 후 붙여넣기
      const parsed = parseBlueprint(serializeBlueprint(shared));
      if (!parsed.ok) throw new Error(parsed.error);
      const [ox, oy] = targets[rot]!;
      const res = h.pasteBlueprint(parsed.blueprint, ox, oy);
      if (!res.ok) throw new Error(res.reason);
      expect(res).toEqual({ ok: true, placed: 6, wires: 9 });
      modules.push({ ox, oy, rot });
      shared = rotateBlueprint(shared);
    }
    // 원본 + 사본 4개 = 신호망 10개(모듈당 센서망·게이트 출력망)
    expect(e.signals.networkCount).toBe(10);

    const at = (m: { ox: number; oy: number; rot: number }, x: number, y: number): [number, number] => {
      const [px, py] = rotatePoint(x, y, 4, 4, m.rot);
      return [m.ox + px, m.oy + py];
    };
    for (const m of modules) {
      const [sx, sy] = at(m, 0, 0);
      for (let i = 0; i < SOURCE_ITEMS; i++) expect(e.insertItem(sx, sy, 'iron_plate')).toBe(true);
      const [gx, gy] = at(m, 2, 2);
      expect(e.getBuildingAt(gx, gy)!.gateOp).toBe('lt');
      expect(e.getBuildingAt(...at(m, 1, 0))!.control).toBe(1);
    }

    const traces: number[][] = modules.map(() => []);
    for (let t = 0; t < 600; t++) {
      e.step();
      modules.forEach((m, i) => traces[i]!.push(chestCount(e, ...at(m, 3, 0))));
    }
    const final = traces[0]![traces[0]!.length - 1]!;
    // 임계치 도달 후 정지: 게이트 1틱 지연·벨트 위 재고만큼 소폭 초과 가능
    expect(final).toBeGreaterThanOrEqual(THRESHOLD);
    expect(final).toBeLessThanOrEqual(THRESHOLD + 3);
    expect(chestCount(e, ...at(modules[0]!, 0, 0))).toBeGreaterThan(0); // 공급 상자에 재고가 남음
    for (let i = 1; i < modules.length; i++) expect(traces[i], `rot ${modules[i]!.rot}`).toEqual(traces[0]);

    // 대상 상자를 비우면 다시 가동해 임계치까지 채운다(모든 사본 동일)
    for (const m of modules) e.getBuildingAt(...at(m, 3, 0))!.output = {};
    e.stepMany(400);
    const refill = modules.map((m) => chestCount(e, ...at(m, 3, 0)));
    expect(refill[0]).toBeGreaterThanOrEqual(THRESHOLD);
    expect(new Set(refill).size).toBe(1);

    // 붙여넣기 1회분 실행 취소 → 해당 모듈(건물 6 + 신호선 9)만 사라진다
    const before = e.world.buildingList.length;
    expect(h.undo().ok).toBe(true);
    expect(e.world.buildingList.length).toBe(before - 6);
    expect(e.signals.networkCount).toBe(8);
  });
});
