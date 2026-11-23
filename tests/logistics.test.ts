import { describe, expect, it } from 'vitest';
import { CHEST_CAPACITY } from '../src/sim/registry';
import { HUB_Y, beltLine, feed, itemAt, newEngine, setResource } from './helpers';

describe('지하 벨트', () => {
  it('입구-출구 사이 4칸(장애물 포함)을 통과해 출구 정면 벨트로 이어진다', () => {
    const e = newEngine();
    e.place('tunnel_in', 5, 5, 1);
    e.place('furnace', 7, 5, 1); // 지하 구간 위 건물(광석을 받을 수 있는 설비)
    e.place('assembler', 8, 5, 0);
    e.place('tunnel_out', 10, 5, 1);
    beltLine(e, 11, 5, 1, 3);
    expect(e.tunnelPartnerOf(e.getBuildingAt(5, 5)!)?.id).toBe(e.getBuildingAt(10, 5)!.id);
    expect(e.tunnelPartnerOf(e.getBuildingAt(10, 5)!)?.id).toBe(e.getBuildingAt(5, 5)!.id);
    e.insertItem(5, 5, 'iron_ore');
    e.stepMany(100);
    expect(itemAt(e, 13, 5)).toBe('iron_ore');
    expect(e.getBuildingAt(7, 5)!.input.iron_ore ?? 0).toBe(0);
    expect(e.countHeldItems()).toBe(1);
  });

  it('사이 5칸(최대 초과)이면 연결되지 않고 아이템은 입구에 머문다', () => {
    const e = newEngine();
    e.place('tunnel_in', 5, 5, 1);
    e.place('tunnel_out', 11, 5, 1);
    expect(e.tunnelPartnerOf(e.getBuildingAt(5, 5)!)).toBeNull();
    e.insertItem(5, 5, 'coal');
    e.stepMany(60);
    expect(itemAt(e, 5, 5)).toBe('coal');
    expect(itemAt(e, 11, 5)).toBeNull();
  });

  it('반대 방향 출구와는 연결되지 않는다', () => {
    const e = newEngine();
    e.place('tunnel_in', 5, 5, 1);
    e.place('tunnel_out', 8, 5, 3);
    expect(e.tunnelPartnerOf(e.getBuildingAt(5, 5)!)).toBeNull();
  });

  it('같은 방향 입구가 사이에 있으면 앞쪽 입구는 연결되지 않는다(출구 공유 방지)', () => {
    const e = newEngine();
    e.place('tunnel_in', 5, 5, 1);
    e.place('tunnel_in', 7, 5, 1);
    e.place('tunnel_out', 9, 5, 1);
    expect(e.tunnelPartnerOf(e.getBuildingAt(5, 5)!)).toBeNull();
    expect(e.tunnelPartnerOf(e.getBuildingAt(7, 5)!)?.id).toBe(e.getBuildingAt(9, 5)!.id);
    expect(e.tunnelPartnerOf(e.getBuildingAt(9, 5)!)?.id).toBe(e.getBuildingAt(7, 5)!.id);
  });

  it('출구는 연결된 입구 외의 입력(측면 벨트)을 거부한다', () => {
    const e = newEngine();
    e.place('tunnel_in', 5, 5, 1);
    e.place('tunnel_out', 8, 5, 1);
    e.place('belt', 8, 4, 2);
    e.insertItem(8, 4, 'gear');
    e.stepMany(50);
    expect(itemAt(e, 8, 4)).toBe('gear');
    expect(itemAt(e, 8, 5)).toBeNull();
  });

  it('연속 공급 시 처리량을 유지하며 아이템이 보존된다', () => {
    const e = newEngine();
    beltLine(e, 2, 8, 1, 3); // (2..4, 8)
    e.place('tunnel_in', 5, 8, 1);
    e.place('tunnel_out', 9, 8, 1);
    beltLine(e, 10, 8, 1, 25); // (10..34, 8) 끝에서 정지
    const inserted = feed(e, 2, 8, 'iron_plate', 20, 1000);
    expect(inserted).toBe(20);
    e.stepMany(400);
    expect(e.countHeldItems()).toBe(20);
    for (let x = 15; x < 35; x++) expect(itemAt(e, x, 8)).toBe('iron_plate');
  });
});

describe('벨트 합류 라운드로빈', () => {
  /** y = HUB_Y 행: 후면 공급(3..9) → 합류 타일(10) → 허브까지 벨트, 북쪽 측면 공급 열(10, 25..30) */
  function mergeLayout() {
    const e = newEngine();
    beltLine(e, 3, HUB_Y, 1, 28); // (3..30, 31) → 허브(31)
    beltLine(e, 10, HUB_Y - 6, 2, 6); // (10, 25..30) 남향 → (10,31) 측면 합류
    return e;
  }

  it('후면·측면 연속 공급이 50:50으로 공정하게 합류한다', () => {
    const e = mergeLayout();
    for (let t = 0; t < 3000; t++) {
      e.insertItem(3, HUB_Y, 'iron_plate');
      e.insertItem(10, HUB_Y - 6, 'copper_plate');
      e.step();
    }
    const iron = e.world.stats.delivered.iron_plate;
    const copper = e.world.stats.delivered.copper_plate;
    expect(iron + copper).toBeGreaterThan(330); // 8틱/개 상한 375에서 지연 감안
    expect(Math.abs(iron - copper)).toBeLessThanOrEqual(2);
  });

  it('포화된 벨트 측면의 채굴기도 기아 없이 배출한다', () => {
    const e = newEngine();
    beltLine(e, 3, HUB_Y, 1, 28);
    setResource(e, 10, HUB_Y - 1, 'coal');
    e.place('miner', 10, HUB_Y - 1, 2); // (10,30) 남향 → (10,31)
    for (let t = 0; t < 2000; t++) {
      e.insertItem(3, HUB_Y, 'iron_plate');
      e.step();
    }
    // 채굴기는 출력 버퍼 1개라 배출 대기 중 채굴이 멈춘다: 주기 ≈ 20틱 + 합류 슬롯 대기(최대 8틱) → 약 70~100개.
    // (이전 규칙에서는 운송 단계의 벨트가 빈 합류 타일을 항상 먼저 채워 배출 단계의 채굴기가 기아 상태였다.)
    expect(e.world.stats.delivered.coal).toBeGreaterThanOrEqual(60);
    expect(e.world.stats.delivered.iron_plate).toBeGreaterThanOrEqual(100);
  });

  it('공급원이 하나뿐이면 중재로 인한 손실이 없다', () => {
    const e = mergeLayout();
    for (let t = 0; t < 2000; t++) {
      e.insertItem(3, HUB_Y, 'iron_plate');
      e.step();
    }
    // 8틱/개, 이송 지연(28칸 × 8틱) 감안
    expect(e.world.stats.delivered.iron_plate).toBeGreaterThanOrEqual(220);
  });
});

describe('저장 상자', () => {
  it(`출력이 막히면 최대 ${CHEST_CAPACITY}개까지 보관하고 이후 배압이 걸린다(보존)`, () => {
    const e = newEngine();
    beltLine(e, 3, 5, 1, 5); // (3..7, 5)
    e.place('chest', 8, 5, 1); // 정면 (9,5) 비어 있음
    const inserted = feed(e, 3, 5, 'iron_ore', 100, 1500);
    e.stepMany(100);
    const chest = e.getBuildingAt(8, 5)!;
    expect(chest.output.iron_ore).toBe(CHEST_CAPACITY);
    expect(inserted).toBe(CHEST_CAPACITY + 5);
    expect(e.countHeldItems()).toBe(inserted);
  });

  it('정면에 벨트를 놓으면 보관품을 배출한다', () => {
    const e = newEngine();
    e.place('chest', 8, 5, 1);
    for (let i = 0; i < 6; i++) e.insertItem(8, 5, i % 2 === 0 ? 'iron_plate' : 'gear');
    beltLine(e, 9, 5, 1, 10);
    e.stepMany(200);
    expect(e.countHeldItems()).toBe(6);
    expect(Object.keys(e.getBuildingAt(8, 5)!.output)).toHaveLength(0);
    let onBelt = 0;
    for (let x = 9; x < 19; x++) if (itemAt(e, x, 5)) onBelt++;
    expect(onBelt).toBe(6);
  });

  it('여러 면에서 동시에 입력받는다', () => {
    const e = newEngine();
    e.place('chest', 10, 10, 1);
    e.place('belt', 9, 10, 1);
    e.place('belt', 10, 9, 2);
    e.place('belt', 10, 11, 0);
    e.insertItem(9, 10, 'coal');
    e.insertItem(10, 9, 'coal');
    e.insertItem(10, 11, 'coal');
    e.stepMany(8);
    expect(e.getBuildingAt(10, 10)!.output.coal).toBe(3);
  });
});
