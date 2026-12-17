import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../src/sim/engine';
import { CommandHistory } from '../src/sim/history';
import { captureBlueprint, parseBlueprint, rotateBlueprint, serializeBlueprint } from '../src/sim/blueprint';
import { outputPort } from '../src/sim/footprint';
import { MachineStatus } from '../src/sim/production';
import type { Direction, ItemId } from '../src/sim/types';
import { itemAt, newEngine } from './helpers';

/** 7주차 2×2 고급 조립기: 다중 타일 점유·입출력 포트·전력·신호·레시피·청사진 */

const AX = 10;
const AY = 10;

/** 전신주 + 발전기(석탄 5) — 고급 조립기(수요 12)를 만족도 1로 가동 */
function powerAt(e: SimulationEngine, px: number, py: number): void {
  expect(e.place('pole', px, py, 0).ok).toBe(true);
  expect(e.place('generator', px + 1, py, 0).ok).toBe(true);
  for (let i = 0; i < 5; i++) e.insertItem(px + 1, py, 'coal');
}

function feedMachine(e: SimulationEngine, x: number, y: number, item: ItemId, n: number): number {
  let ok = 0;
  for (let i = 0; i < n; i++) if (e.insertItem(x, y, item)) ok++;
  return ok;
}

describe('고급 조립기 — 배치·점유', () => {
  it('2×2 영역을 점유하고 어느 칸에서든 같은 건물로 조회·철거된다', () => {
    const e = newEngine(70);
    const r = e.place('advanced_assembler', AX, AY, 1);
    expect(r.ok).toBe(true);
    for (const [x, y] of [
      [AX, AY],
      [AX + 1, AY],
      [AX, AY + 1],
      [AX + 1, AY + 1],
    ] as const) {
      expect(e.getBuildingAt(x, y)?.id).toBe(r.ok ? r.id : -1);
    }
    expect(e.getBuildingAt(AX + 2, AY)).toBeNull();
    expect(e.place('belt', AX + 1, AY + 1, 0).ok).toBe(false);
    expect(e.place('advanced_assembler', AX + 1, AY + 1, 0).ok).toBe(false);
    expect(e.place('advanced_assembler', 63, 5, 0).ok).toBe(false);
    expect(e.getBuildingAt(AX, AY)!.recipe).toBe('advanced_circuit');
    expect(e.remove(AX + 1, AY + 1)).toBe(true);
    expect(e.getBuildingAt(AX, AY)).toBeNull();
  });

  it('진행 모드에서는 고급 조립 연구 전 잠겨 있고, 해금 후 비용을 차감·환불한다', () => {
    const e = SimulationEngine.create(71, { sandbox: false });
    expect(e.canPlace('advanced_assembler', AX, AY).ok).toBe(false);
    e.world.research.completed.push('electronics', 'electricity', 'automation', 'circuit_network', 'advanced_assembly');
    e.world.inventory.iron_plate = 100;
    e.world.inventory.gear = 50;
    e.world.inventory.circuit = 50;
    expect(e.place('advanced_assembler', AX, AY, 0).ok).toBe(true);
    expect([e.inventory.iron_plate, e.inventory.gear, e.inventory.circuit]).toEqual([70, 35, 35]);
    expect(e.remove(AX, AY + 1)).toBe(true);
    expect([e.inventory.iron_plate, e.inventory.gear, e.inventory.circuit]).toEqual([100, 50, 50]);
  });
});

describe('고급 조립기 — 출력 포트(정면 앞-왼쪽 칸, 회전 대칭)', () => {
  const expected: Record<Direction, [number, number, number, number]> = {
    // [포트 x, y, 같은 정면 가장자리의 다른 칸 x, y]
    0: [AX, AY - 1, AX + 1, AY - 1],
    1: [AX + 2, AY, AX + 2, AY + 1],
    2: [AX + 1, AY + 2, AX, AY + 2],
    3: [AX - 1, AY + 1, AX - 1, AY],
  };

  for (const dir of [0, 1, 2, 3] as Direction[]) {
    it(`방향 ${dir}: 포트 칸 상자로만 배출한다`, () => {
      const e = newEngine(72);
      e.place('advanced_assembler', AX, AY, dir);
      const b = e.getBuildingAt(AX, AY)!;
      expect(e.setRecipe(AX, AY, 'gear')).toBe(true);
      const [px, py, ox, oy] = expected[dir];
      const port = outputPort(b, { x: 0, y: 0, fromX: 0, fromY: 0 });
      expect([port.x, port.y]).toEqual([px, py]);
      // 포트 출처 칸은 자기 점유 칸이며 포트와 인접
      expect(e.getBuildingAt(port.fromX, port.fromY)).toBe(b);
      expect(Math.abs(port.fromX - px) + Math.abs(port.fromY - py)).toBe(1);
      // 배출하지 않는 공급 상자로 수집(저장 상자는 정면으로 다시 내보내므로 부적합)
      e.place('provider_chest', px, py, 0);
      e.place('provider_chest', ox, oy, 0);
      powerAt(e, AX + 3, AY + 3);
      expect(feedMachine(e, AX, AY, 'iron_plate', 8)).toBe(8);
      e.stepMany(200);
      expect(e.getBuildingAt(px, py)!.output.gear).toBe(4);
      expect(e.getBuildingAt(ox, oy)!.output.gear ?? 0).toBe(0);
    });
  }

  it('1×1 건물의 포트는 기존 정면 규칙과 같다', () => {
    const e = newEngine(73);
    e.place('assembler', 5, 5, 2);
    const p = outputPort(e.getBuildingAt(5, 5)!, { x: 0, y: 0, fromX: 0, fromY: 0 });
    expect(p).toEqual({ x: 5, y: 6, fromX: 5, fromY: 5 });
  });

  it('포트 벨트에 측면 공급원이 있어도 라운드로빈으로 함께 합류한다(결정론)', () => {
    const run = () => {
      const e = newEngine(74);
      e.place('advanced_assembler', AX, AY, 1); // 포트 (12,10)
      e.setRecipe(AX, AY, 'gear');
      powerAt(e, AX, AY + 3);
      e.place('belt', AX + 2, AY, 1);
      e.place('belt', AX + 3, AY, 1);
      e.place('chest', AX + 4, AY, 1);
      e.place('belt', AX + 2, AY - 1, 2); // 북쪽에서 남향 측면 합류
      let side = 0;
      for (let t = 0; t < 400; t++) {
        if (t % 4 === 0) feedMachine(e, AX, AY, 'iron_plate', 1);
        if (e.insertItem(AX + 2, AY - 1, 'coal')) side++;
        e.step();
      }
      e.stepMany(100);
      return { e, side };
    };
    const a = run();
    const b = run();
    expect(JSON.stringify(a.e.serialize())).toBe(JSON.stringify(b.e.serialize()));
    const out = a.e.getBuildingAt(AX + 4, AY)!.output;
    expect(out.gear ?? 0).toBeGreaterThan(5);
    expect(out.coal ?? 0).toBeGreaterThan(5);
  });
});

describe('고급 조립기 — 입력·전력·속도', () => {
  it('둘레 8칸 어디서든 벨트 입력을 받는다', () => {
    const e = newEngine(75);
    e.place('advanced_assembler', AX, AY, 0);
    e.setRecipe(AX, AY, 'gear');
    const feeders: Array<[number, number, Direction]> = [
      [AX, AY - 1, 2],
      [AX + 1, AY - 1, 2],
      [AX + 2, AY, 3],
      [AX + 2, AY + 1, 3],
      [AX, AY + 2, 0],
      [AX + 1, AY + 2, 0],
      [AX - 1, AY, 1],
      [AX - 1, AY + 1, 1],
    ];
    for (const [x, y, d] of feeders) {
      expect(e.place('belt', x, y, d).ok).toBe(true);
      expect(e.insertItem(x, y, 'iron_plate')).toBe(true);
    }
    e.stepMany(12);
    for (const [x, y] of feeders) expect(itemAt(e, x, y)).toBeNull();
    expect(e.getBuildingAt(AX, AY)!.input.iron_plate).toBe(8); // 무전력 → 제작 시작 안 함
  });

  it('점유 칸 중 하나라도 전신주 공급 영역(Chebyshev 2) 안이면 전력망에 연결된다', () => {
    const e = newEngine(76);
    e.place('advanced_assembler', AX, AY, 0);
    const b = e.getBuildingAt(AX, AY)!;
    e.place('pole', AX + 4, AY + 4, 0); // 우하단 칸(11,11)에서 거리 3 → 미연결
    e.stepMany(1);
    expect(e.powerGridOf(b)).toBeNull();
    e.remove(AX + 4, AY + 4);
    e.place('pole', AX + 3, AY + 3, 0); // 거리 2 → 연결
    e.stepMany(1);
    expect(e.powerGridOf(b)).not.toBeNull();
    expect(e.power.satisfactionOf(b)).toBe(1); // 수요 0 → 1
  });

  it('만족도 1에서 2배 속도(기본 틱 / 2)로 제작하고 무전력이면 NO_POWER로 정지한다', () => {
    const e = newEngine(77);
    e.place('advanced_assembler', AX, AY, 1);
    e.setRecipe(AX, AY, 'gear'); // 40틱 → 20틱
    e.place('chest', AX + 2, AY, 0);
    feedMachine(e, AX, AY, 'iron_plate', 10);
    e.stepMany(40);
    const b = e.getBuildingAt(AX, AY)!;
    expect(e.statusOf(b)).toBe(MachineStatus.NO_POWER);
    expect(b.input.iron_plate).toBe(10);
    powerAt(e, AX + 3, AY + 2);
    e.stepMany(1);
    const start = e.tick;
    let produced = 0;
    while (produced < 5 && e.tick - start < 500) {
      e.step();
      produced = e.getBuildingAt(AX + 2, AY)!.output.gear ?? 0;
    }
    expect(produced).toBe(5);
    // 5개 × 20틱(+ 시작/배출 지연 수 틱)
    expect(e.tick - start).toBeLessThanOrEqual(5 * 20 + 4);
    expect(e.tick - start).toBeGreaterThanOrEqual(5 * 20 - 1);
  });

  it('고급 레시피는 고급 조립기만 실행하며 고급 회로·그리드 코어를 생산한다', () => {
    const e = newEngine(78);
    e.place('assembler', 3, 3, 1);
    e.place('electric_assembler', 3, 5, 1);
    expect(e.setRecipe(3, 3, 'advanced_circuit')).toBe(false);
    expect(e.setRecipe(3, 5, 'grid_core')).toBe(false);
    e.place('advanced_assembler', AX, AY, 1);
    expect(e.setRecipe(AX, AY, 'smelt_iron')).toBe(false);
    expect(e.setRecipe(AX, AY, 'circuit')).toBe(true);
    expect(e.setRecipe(AX, AY, 'advanced_circuit')).toBe(true);
    powerAt(e, AX + 3, AY + 2);
    e.place('chest', AX + 2, AY, 0);
    feedMachine(e, AX, AY, 'iron_plate', 2);
    feedMachine(e, AX, AY, 'copper_cable', 4);
    feedMachine(e, AX, AY, 'circuit', 2);
    e.stepMany(70);
    expect(e.getBuildingAt(AX + 2, AY)!.output.advanced_circuit).toBe(1);

    expect(e.setRecipe(AX, AY, 'grid_core')).toBe(true);
    feedMachine(e, AX, AY, 'gear', 6);
    feedMachine(e, AX, AY, 'circuit', 4);
    feedMachine(e, AX, AY, 'advanced_circuit', 2);
    e.stepMany(110);
    expect(e.getBuildingAt(AX + 2, AY)!.output.grid_core).toBe(1);
  });

  it('출력 포트가 허브 칸이면 허브에 직접 납품한다', () => {
    const e = newEngine(79);
    // 허브(31..32, 31..32) 남쪽, 북향 → 포트 (31, 32) = 허브
    expect(e.place('advanced_assembler', 31, 33, 0).ok).toBe(true);
    e.setRecipe(31, 33, 'gear');
    powerAt(e, 34, 34);
    feedMachine(e, 31, 33, 'iron_plate', 4);
    e.stepMany(80);
    expect(e.world.stats.delivered.gear).toBe(2);
  });
});

describe('고급 조립기 — 신호 제어(점유 칸 네트워크 합)', () => {
  it('점유 칸 어느 칸의 신호선으로도 제어되며 회전해도 같은 규칙이 적용된다', () => {
    for (const [wx, wy] of [
      [AX, AY],
      [AX + 1, AY + 1],
    ] as const) {
      const e = newEngine(80);
      e.place('advanced_assembler', AX, AY, 1);
      e.setRecipe(AX, AY, 'gear');
      e.configure(AX, AY, { control: 1 }); // 값 > 0일 때 가동
      powerAt(e, AX + 3, AY + 3);
      e.place('chest', AX + 2, AY, 0);
      feedMachine(e, AX, AY, 'iron_plate', 10);
      e.stepMany(60);
      const b = e.getBuildingAt(AX, AY)!;
      expect(e.statusOf(b)).toBe(MachineStatus.DISABLED);
      expect(e.getBuildingAt(AX + 2, AY)!.output.gear ?? 0).toBe(0);
      // NOT 게이트(A 미연결 = 0 → 출력 1)를 점유 칸 아래 신호선에 연결
      e.place('logic_gate', AX - 2, wy, 1);
      e.configure(AX - 2, wy, { gateOp: 'not' });
      for (let x = AX - 1; x <= wx; x++) e.placeWire(x, wy);
      e.stepMany(80);
      expect(e.getBuildingAt(AX + 2, AY)!.output.gear ?? 0).toBeGreaterThan(0);
      // 회전 후에도(포트 이동) 제어 유지
      e.rotate(AX, AY);
      expect(e.world.signalOff[AY * e.world.width + AX]).toBe(0);
    }
  });
});

describe('고급 조립기 — 실행 취소·청사진', () => {
  it('철거 실행 취소는 원점·방향·레시피·설정을 복원한다', () => {
    const e = newEngine(81);
    const h = new CommandHistory(e);
    h.place('advanced_assembler', AX, AY, 2);
    h.setRecipe(AX + 1, AY + 1, 'grid_core');
    h.configure(AX, AY + 1, { control: 2 });
    expect(h.remove(AX + 1, AY)).toBe(true);
    expect(e.getBuildingAt(AX, AY)).toBeNull();
    h.undo();
    const b = e.getBuildingAt(AX + 1, AY + 1)!;
    expect([b.x, b.y, b.dir, b.recipe, b.control]).toEqual([AX, AY, 2, 'grid_core', 2]);
    h.undo(); // 설정
    h.undo(); // 레시피
    h.undo(); // 배치
    expect(e.getBuildingAt(AX, AY)).toBeNull();
    h.redo();
    expect(e.getBuildingAt(AX + 1, AY + 1)?.kind).toBe('advanced_assembler');
  });

  it('청사진 캡처는 점유 영역을 경계 상자에 포함하고 회전 4회 사본이 모두 같은 점유·방향 규칙으로 붙는다', () => {
    const e = newEngine(82);
    e.place('advanced_assembler', 5, 5, 1);
    e.setRecipe(5, 5, 'grid_core');
    e.place('fast_belt', 7, 5, 1); // 포트(7,5)
    e.place('filter_splitter', 4, 6, 1);
    e.configure(4, 6, { filter: 'gear' });
    const bp = captureBlueprint(e.world, 4, 5, 7, 6)!;
    expect(bp).not.toBeNull();
    // 원점 (4,5) 기준: 고급 조립기 (1,0) 2×2 → 높이 2, 필터 분배기 (0,1)
    expect([bp.width, bp.height]).toEqual([4, 2]);
    const text = serializeBlueprint(bp);
    const parsed = parseBlueprint(text);
    if (!parsed.ok) throw new Error(parsed.error);
    let cur = parsed.blueprint;
    for (let r = 0; r < 4; r++) {
      const ox = 20 + r * 8;
      const oy = 20;
      const h = new CommandHistory(e);
      const res = h.pasteBlueprint(cur, ox, oy);
      if (!res.ok) throw new Error(res.reason);
      const asm = cur.entries.find((en) => en.kind === 'advanced_assembler')!;
      const belt = cur.entries.find((en) => en.kind === 'fast_belt')!;
      const b = e.getBuildingAt(ox + asm.dx, oy + asm.dy)!;
      expect([b.kind, b.x, b.y, b.dir, b.recipe]).toEqual(['advanced_assembler', ox + asm.dx, oy + asm.dy, ((1 + r) & 3) as Direction, 'grid_core']);
      // 포트는 회전 후에도 고속 벨트 칸을 가리킨다
      const port = outputPort(b, { x: 0, y: 0, fromX: 0, fromY: 0 });
      expect([port.x, port.y]).toEqual([ox + belt.dx, oy + belt.dy]);
      const fs = cur.entries.find((en) => en.kind === 'filter_splitter')!;
      expect(e.getBuildingAt(ox + fs.dx, oy + fs.dy)!.filter).toBe('gear');
      // 경계 상자 안에 모든 점유 칸이 들어간다
      for (const en of cur.entries) {
        const w = en.kind === 'advanced_assembler' ? 2 : 1;
        expect(en.dx + w).toBeLessThanOrEqual(cur.width);
        expect(en.dy + w).toBeLessThanOrEqual(cur.height);
      }
      cur = rotateBlueprint(cur);
    }
  });

  it('청사진 파서는 2×2 범위 초과·점유 칸 중복을 거부한다', () => {
    const mk = (entries: unknown[], w = 3, h = 3) => JSON.stringify({ format: 'gridforge-blueprint', version: 2, width: w, height: h, entries, wires: [] });
    expect(parseBlueprint(mk([['advanced_assembler', 2, 0, 0, null, null]])).ok).toBe(false);
    expect(parseBlueprint(mk([['advanced_assembler', 0, 0, 0, null, null], ['belt', 1, 1, 0, null, null]])).ok).toBe(false);
    expect(parseBlueprint(mk([['assembler', 0, 0, 0, 'advanced_circuit', null]])).ok).toBe(false);
    expect(parseBlueprint(mk([['advanced_assembler', 1, 1, 0, 'grid_core', { control: 1 }], ['belt', 0, 0, 0, null, null]])).ok).toBe(true);
  });
});
