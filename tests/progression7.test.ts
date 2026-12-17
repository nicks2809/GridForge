import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../src/sim/engine';
import { BUILDABLE_KINDS, GOALS, ITEM_IDS, RECIPE_IDS, RESEARCH_IDS } from '../src/sim/registry';
import { isGoalCompleted } from '../src/sim/goals';
import type { BuildingKind, Direction, ResearchId } from '../src/sim/types';
import { setResource } from './helpers';

/**
 * 7주차 완료 기준: 최종 연구 티어(고속 물류 → 고급 조립 → 그리드 코어 프로젝트) 진행 루프.
 * 연구 1~6종 진행 루프는 progression.test.ts가 실제 생산으로 검증하므로, 여기서는 로보틱스까지 완료한
 * 중반 상태(연구 완료 목록·허브 재고만 지정)에서 출발해 실제 건설 비용·전력·운송 규칙으로
 * 고속 벨트·분배기·2×2 고급 조립기 공장을 짓고, 고급 회로를 생산·납품해 최종 연구를 완료한다.
 * (자원 타일 위치만 테스트 전용으로 지정)
 */
describe('progression — 최종 연구 티어(7주차)', () => {
  function mustPlace(e: SimulationEngine, kind: BuildingKind, x: number, y: number, dir: Direction): void {
    const r = e.place(kind, x, y, dir);
    if (!r.ok) throw new Error(`${kind} @${x},${y}: ${r.reason}`);
  }

  function stepUntil(e: SimulationEngine, cond: () => boolean, maxTicks: number, what: string): number {
    const start = e.tick;
    while (!cond()) {
      if (e.tick - start > maxTicks) throw new Error(`timeout: ${what} (inventory ${JSON.stringify(e.inventory)})`);
      e.stepMany(20);
      for (const id of ITEM_IDS) {
        const n = e.inventory[id];
        if (!Number.isInteger(n) || n < 0) throw new Error(`inventory.${id} = ${n}`);
      }
    }
    return e.tick - start;
  }

  function research(e: SimulationEngine, id: ResearchId, maxTicks = 2_000): number {
    const r = e.startResearch(id);
    if (!r.ok) throw new Error(r.reason);
    return stepUntil(e, () => e.world.research.completed.includes(id), maxTicks, `research ${id}`);
  }

  it('고속 물류·고급 조립 연구 → 고속 벨트·분배기·2×2 고급 조립기 공장 → 고급 회로 납품 → 그리드 코어 프로젝트 완료', () => {
    const e = SimulationEngine.create(31337, { sandbox: false });
    // 중반 상태: 연구 1~6종 완료 + 허브 재고(건설·연구 재원)
    e.world.research.completed.push('logistics', 'electronics', 'electricity', 'automation', 'circuit_network', 'robotics');
    Object.assign(e.world.inventory, { iron_plate: 230, gear: 180, circuit: 215, copper_cable: 70 });
    const week7: BuildingKind[] = ['fast_belt', 'filter_splitter', 'advanced_assembler'];
    expect(BUILDABLE_KINDS.filter((k) => !e.isUnlocked(k))).toEqual(week7);
    expect(e.startResearch('core_project').ok).toBe(false); // 선행 미충족

    // 1) 고속 물류 → 고속 벨트·필터 분배기
    research(e, 'fast_logistics');
    expect(e.isUnlocked('fast_belt')).toBe(true);
    expect(e.isUnlocked('filter_splitter')).toBe(true);
    // 2) 고급 조립 → 고급 조립기·고급 회로
    research(e, 'advanced_assembly');
    expect(e.isUnlocked('advanced_assembler')).toBe(true);
    expect(e.isRecipeUnlocked('advanced_circuit')).toBe(true);
    expect(e.isRecipeUnlocked('grid_core')).toBe(false);

    // 필터 분배기 실비용 건설(철판 5·톱니 2·회로 2)
    const before = { ...e.inventory };
    mustPlace(e, 'filter_splitter', 45, 50, 1);
    expect([before.iron_plate - e.inventory.iron_plate, before.gear - e.inventory.gear, before.circuit - e.inventory.circuit]).toEqual([5, 2, 2]);

    // 3) 북쪽 철판 라인: 채굴기 → 벨트 → 용광로(서쪽 석탄 채굴기) → 고속 벨트 7칸 → 분배기(좌: 고급 조립기, 우: 회로 조립기)
    setResource(e, 29, 19, 'iron_ore');
    setResource(e, 28, 21, 'coal');
    mustPlace(e, 'miner', 29, 19, 2);
    mustPlace(e, 'belt', 29, 20, 2);
    mustPlace(e, 'furnace', 29, 21, 2);
    mustPlace(e, 'miner', 28, 21, 1);
    for (let y = 22; y <= 28; y++) mustPlace(e, 'fast_belt', 29, y, 2);
    mustPlace(e, 'splitter', 29, 29, 2);
    mustPlace(e, 'belt', 30, 29, 2);
    mustPlace(e, 'belt', 30, 30, 2); // → 고급 조립기 북쪽 칸 (30, 31)
    mustPlace(e, 'belt', 28, 29, 2);
    mustPlace(e, 'belt', 28, 30, 2); // → 회로 조립기 (28, 31)

    // 남쪽 구리선 라인: 채굴기 → 벨트 → 용광로(서쪽 석탄) → 구리선 조립기 → 고속 벨트 3칸 → 분배기(좌: 회로 조립기, 우: 고급 조립기)
    setResource(e, 28, 40, 'copper_ore');
    setResource(e, 27, 38, 'coal');
    mustPlace(e, 'miner', 28, 40, 0);
    mustPlace(e, 'belt', 28, 39, 0);
    mustPlace(e, 'furnace', 28, 38, 0);
    mustPlace(e, 'miner', 27, 38, 1);
    mustPlace(e, 'assembler', 28, 37, 0);
    expect(e.setRecipe(28, 37, 'copper_cable')).toBe(true);
    for (let y = 36; y >= 34; y--) mustPlace(e, 'fast_belt', 28, y, 0);
    mustPlace(e, 'splitter', 28, 33, 0);
    mustPlace(e, 'belt', 29, 33, 0); // → 고급 조립기 남쪽 칸 (29, 32)
    mustPlace(e, 'belt', 27, 33, 0);
    mustPlace(e, 'belt', 27, 32, 0);
    mustPlace(e, 'belt', 27, 31, 1); // → 회로 조립기 서쪽

    // 회로 조립기(정면 = 고급 조립기) + 2×2 고급 조립기(동향, 출력 포트 = 허브 (31, 31))
    mustPlace(e, 'assembler', 28, 31, 1);
    expect(e.setRecipe(28, 31, 'circuit')).toBe(true);
    const asmCost = { ...e.costOf('advanced_assembler') };
    const inv0 = { ...e.inventory };
    mustPlace(e, 'advanced_assembler', 29, 31, 1);
    expect(inv0.iron_plate - e.inventory.iron_plate).toBe(asmCost.iron_plate);
    const adv = e.getBuildingAt(30, 32)!;
    expect(adv.kind).toBe('advanced_assembler');
    expect(adv.recipe).toBe('advanced_circuit');

    // 전력: 전신주(공급 영역이 고급 조립기 점유 칸에 닿음) + 석탄 채굴기가 직접 공급하는 발전기
    setResource(e, 32, 33, 'coal');
    mustPlace(e, 'pole', 30, 33, 0);
    mustPlace(e, 'generator', 31, 33, 0);
    mustPlace(e, 'miner', 32, 33, 3);
    e.stepMany(1);
    expect(e.powerGridOf(adv)).not.toBeNull();

    // 4) 최종 연구: 고급 회로 50개는 2×2 고급 조립기가 허브에 직접 납품해야 충족
    const startTick = e.tick;
    research(e, 'core_project', 40_000);
    const loopTicks = e.tick - startTick;
    expect(e.world.stats.delivered.advanced_circuit).toBeGreaterThanOrEqual(50);
    expect(RESEARCH_IDS.every((id) => e.world.research.completed.includes(id))).toBe(true);
    expect(BUILDABLE_KINDS.filter((k) => !e.isUnlocked(k))).toEqual([]);
    expect(RECIPE_IDS.filter((r) => !e.isRecipeUnlocked(r))).toEqual([]);
    // 고급 조립기는 전력 만족 상태로 가동했다(발전기 1기 = 수요 12)
    expect(e.power.satisfactionOf(adv)).toBe(1);

    // 목표: 6단계 연구 목표 3종이 평가 주기 안에 달성 기록
    e.stepMany(20);
    for (const id of ['fast_logistics', 'advanced_assembly', 'core_project'] as const) expect(isGoalCompleted(e.world, id)).toBe(true);
    expect(GOALS.filter((g) => g.stage === 6)).toHaveLength(6);
    console.log(`[progression7] 최종 연구 완료까지 공장 가동 ${loopTicks}틱(약 ${Math.round(loopTicks / 20 / 60)}분), 고급 회로 납품 ${e.world.stats.delivered.advanced_circuit}`);
    expect(loopTicks).toBeLessThan(40_000);
  });
});
