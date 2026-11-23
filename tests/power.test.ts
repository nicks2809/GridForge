import { describe, expect, it } from 'vitest';
import { GENERATOR_TICKS_PER_COAL } from '../src/sim/registry';
import { buildPoweredHubLine, newEngine, setResource } from './helpers';

describe('power', () => {
  it('완료 기준: 전력 부족(만족도 0.5) 시 처리량이 충분 전력 대비 절반으로 감소한다', () => {
    const full = newEngine();
    buildPoweredHubLine(full, 2);
    const half = newEngine();
    buildPoweredHubLine(half, 1);
    full.stepMany(2400);
    half.stepMany(2400);

    expect(full.powerStats.demand).toBe(24);
    expect(full.powerStats.satisfaction).toBe(1);
    expect(half.powerStats.supply).toBe(12);
    expect(half.powerStats.satisfaction).toBeCloseTo(0.5, 10);

    const fullOre = full.world.stats.delivered.iron_ore;
    const halfOre = half.world.stats.delivered.iron_ore;
    expect(fullOre).toBeGreaterThan(1000);
    expect(halfOre / fullOre).toBeGreaterThan(0.45);
    expect(halfOre / fullOre).toBeLessThan(0.55);
  });

  it('전기 채굴기는 충분 전력에서 일반 채굴기의 2배 속도로 채굴한다', () => {
    const e = newEngine();
    buildPoweredHubLine(e, 2);
    // 비교용 일반 채굴기(허브 남쪽)
    setResource(e, 31, 33, 'iron_ore');
    setResource(e, 32, 33, 'copper_ore');
    e.place('miner', 31, 33, 0);
    e.place('electric_miner', 32, 33, 0); // 전신주 공급 영역 밖 → 정지
    e.stepMany(2000);
    // 전기 채굴기 6기: 기당 10틱/개 ≈ 1200, 일반 채굴기 1기: 20틱/개 ≈ 100
    expect(e.world.stats.delivered.iron_ore).toBeGreaterThan(1250);
    expect(e.world.stats.delivered.copper_ore).toBe(0);
    expect(e.powerStats.unpowered).toBe(1);
  });

  it('전신주 공급 영역 밖 또는 발전기 없는 망의 전기 설비는 동작하지 않는다', () => {
    const e = newEngine();
    setResource(e, 5, 5, 'iron_ore');
    e.place('electric_miner', 5, 5, 1);
    e.place('chest', 6, 5, 1);
    e.stepMany(200);
    expect(e.getBuildingAt(6, 5)!.output.iron_ore ?? 0).toBe(0);
    expect(e.powerStats.satisfaction).toBe(0);

    e.place('pole', 5, 7, 0); // Chebyshev 거리 2 → 공급 영역 내, 발전기 없음
    e.stepMany(200);
    expect(e.getBuildingAt(6, 5)!.output.iron_ore ?? 0).toBe(0);
    expect(e.powerGridOf(e.getBuildingAt(5, 5)!)?.satisfaction).toBe(0);

    e.place('generator', 4, 7, 0);
    for (let i = 0; i < 3; i++) e.insertItem(4, 7, 'coal'); // 3 × 160틱 > 200틱
    e.stepMany(200);
    expect(e.getBuildingAt(6, 5)!.output.iron_ore ?? 0).toBeGreaterThan(15);
    expect(e.powerStats.satisfaction).toBe(1);
  });

  it('전신주는 배선 반경 6 이내에서만 연결되며 철거 시 망이 분리된다', () => {
    const e = newEngine();
    e.place('pole', 5, 5, 0);
    e.place('pole', 11, 5, 0); // 거리 6 → 연결
    e.place('pole', 11, 12, 0); // 거리 7 → 미연결
    expect(e.power.grids.length).toBe(2);
    expect(e.power.wires.length).toBe(2);
    e.place('pole', 11, 9, 0); // (11,5)-(11,9) 4, (11,9)-(11,12) 3 → 전부 연결
    expect(e.power.grids.length).toBe(1);
    expect(e.power.grids[0]!.id).toBe(e.getBuildingAt(5, 5)!.id);
    e.remove(11, 9);
    expect(e.power.grids.length).toBe(2);
  });

  it('분리된 망은 독립적으로 정산된다(원격 발전기는 공유되지 않음)', () => {
    const e = newEngine();
    // 망 A: 발전기 + 전기 조립기(가동 가능) / 망 B: 전기 조립기만
    e.place('pole', 5, 5, 0);
    e.place('generator', 4, 5, 0);
    for (let i = 0; i < 5; i++) e.insertItem(4, 5, 'coal');
    e.place('electric_assembler', 6, 5, 1);
    e.place('pole', 20, 5, 0);
    e.place('electric_assembler', 21, 5, 1);
    for (let i = 0; i < 4; i++) {
      e.insertItem(6, 5, 'iron_plate');
      e.insertItem(21, 5, 'iron_plate');
    }
    e.stepMany(60);
    expect(e.getBuildingAt(6, 5)!.output.gear ?? 0).toBeGreaterThan(0);
    expect(e.getBuildingAt(21, 5)!.output.gear ?? 0).toBe(0);
    expect(e.power.grids.length).toBe(2);
  });

  it('발전기는 수요가 있을 때만 석탄을 소비한다', () => {
    const e = newEngine();
    e.place('pole', 5, 5, 0);
    e.place('generator', 4, 5, 0);
    for (let i = 0; i < 2; i++) e.insertItem(4, 5, 'coal');
    e.stepMany(500); // 소비 설비 없음
    const gen = e.getBuildingAt(4, 5)!;
    expect(gen.input.coal).toBe(2);
    expect(gen.fuelTicks).toBe(0);

    setResource(e, 6, 5, 'iron_ore');
    e.place('electric_miner', 6, 5, 1);
    e.place('chest', 7, 5, 1);
    e.stepMany(10);
    expect(gen.input.coal).toBe(1);
    expect(gen.fuelTicks).toBe(GENERATOR_TICKS_PER_COAL - 10);
    // 석탄 2개 = 320틱 후 연료 고갈 → 채굴 정지
    e.stepMany(400);
    const mined = e.getBuildingAt(7, 5)!.output.iron_ore ?? 0;
    e.stepMany(200);
    expect(e.getBuildingAt(7, 5)!.output.iron_ore ?? 0).toBe(mined);
    expect(e.powerStats.satisfaction).toBe(0);
  });

  it('발전기는 석탄만 받는다', () => {
    const e = newEngine();
    e.place('generator', 4, 5, 0);
    expect(e.insertItem(4, 5, 'iron_ore')).toBe(false);
    expect(e.insertItem(4, 5, 'coal')).toBe(true);
  });

  it('전력 부족 시 전기 조립기 진행 속도가 만족도에 비례한다', () => {
    const run = (gens: number): number => {
      const e = newEngine();
      e.place('pole', 10, 10, 0);
      for (let g = 0; g < gens; g++) {
        e.place('generator', 8 + g, 9, 0);
        for (let i = 0; i < 5; i++) e.insertItem(8 + g, 9, 'coal');
      }
      // 전기 조립기 4기 = 수요 24
      for (let k = 0; k < 4; k++) e.place('electric_assembler', 9 + k, 11, 2);
      for (let k = 0; k < 4; k++) for (let i = 0; i < 10; i++) e.insertItem(9 + k, 11, 'iron_plate');
      e.stepMany(100);
      return e.world.buildingList.reduce((s, b) => s + (b.output.gear ?? 0), 0);
    };
    // 만족도 1: 기당 40/1.5 ≈ 27틱 → 100틱에 3개 × 4 = 12, 만족도 0.5: 54틱 → 1개 × 4 = 4
    expect(run(2)).toBe(12);
    expect(run(1)).toBe(4);
  });
});
