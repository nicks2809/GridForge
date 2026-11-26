import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../src/sim/engine';
import { BUILDABLE_KINDS, ITEM_IDS, RECIPE_IDS, RESEARCH_IDS } from '../src/sim/registry';
import type { BuildingKind, Direction, ResearchId } from '../src/sim/types';
import { setResource } from './helpers';

/**
 * 3주차 완료 기준: 신규 맵(진행 모드)에서 시작 재고만으로 공장을 건설하고,
 * 허브 납품 → 연구 4종 → 전 건물·레시피 해금까지의 진행 루프가 실제 시뮬레이션으로 성립한다.
 * (자원 타일 위치만 테스트 전용으로 지정하며, 건설 비용·해금 규칙은 실제 게임과 동일)
 */
describe('progression (완료 기준: 신규 맵 → 연구로 전 건물 해금)', () => {
  function mustPlace(e: SimulationEngine, kind: BuildingKind, x: number, y: number, dir: Direction): void {
    const r = e.place(kind, x, y, dir);
    if (!r.ok) throw new Error(`${kind} @${x},${y}: ${r.reason}`);
  }

  function assertInventoryValid(e: SimulationEngine): void {
    for (const id of ITEM_IDS) {
      const n = e.inventory[id];
      if (!Number.isInteger(n) || n < 0) throw new Error(`inventory.${id} = ${n}`);
    }
  }

  /** 조건이 참이 될 때까지 진행(상한 초과 시 실패). 소요 틱 반환. */
  function stepUntil(e: SimulationEngine, cond: () => boolean, maxTicks: number, what: string): number {
    const start = e.tick;
    while (!cond()) {
      if (e.tick - start > maxTicks) throw new Error(`timeout: ${what} (inventory ${JSON.stringify(e.inventory)})`);
      e.stepMany(20);
      assertInventoryValid(e);
    }
    return e.tick - start;
  }

  function research(e: SimulationEngine, id: ResearchId): number {
    const r = e.startResearch(id);
    if (!r.ok) throw new Error(r.reason);
    return stepUntil(e, () => e.world.research.completed.includes(id), 30_000, `research ${id}`);
  }

  it('시작 재고로 채굴·제련·조립 라인을 짓고 연구 4종을 완료해 모든 건물을 해금한다', () => {
    const e = SimulationEngine.create(31337, { sandbox: false });
    expect(BUILDABLE_KINDS.filter((k) => !e.isUnlocked(k))).toEqual([
      'splitter',
      'tunnel_in',
      'tunnel_out',
      'electric_miner',
      'electric_assembler',
      'generator',
      'pole',
    ]);

    // 자원 패치(테스트 전용 지정)
    setResource(e, 12, 31, 'iron_ore');
    setResource(e, 14, 30, 'coal');
    setResource(e, 12, 32, 'copper_ore');
    setResource(e, 14, 33, 'coal');
    setResource(e, 50, 31, 'iron_ore');
    setResource(e, 48, 30, 'coal');
    setResource(e, 40, 20, 'iron_ore');

    // 철판 라인(허브 서쪽 y=31): 채굴기 → 벨트 → 용광로(북쪽 석탄 채굴기) → 벨트 16칸 → 허브
    mustPlace(e, 'miner', 12, 31, 1);
    mustPlace(e, 'belt', 13, 31, 1);
    mustPlace(e, 'furnace', 14, 31, 1);
    mustPlace(e, 'miner', 14, 30, 2);
    for (let x = 15; x <= 30; x++) mustPlace(e, 'belt', x, 31, 1);
    // 구리판 라인(허브 서쪽 y=32)
    mustPlace(e, 'miner', 12, 32, 1);
    mustPlace(e, 'belt', 13, 32, 1);
    mustPlace(e, 'furnace', 14, 32, 1);
    mustPlace(e, 'miner', 14, 33, 0);
    for (let x = 15; x <= 30; x++) mustPlace(e, 'belt', x, 32, 1);
    // 톱니바퀴 라인(허브 동쪽 y=31, 서향)
    mustPlace(e, 'miner', 50, 31, 3);
    mustPlace(e, 'belt', 49, 31, 3);
    mustPlace(e, 'furnace', 48, 31, 3);
    mustPlace(e, 'miner', 48, 30, 2);
    mustPlace(e, 'belt', 47, 31, 3);
    mustPlace(e, 'assembler', 46, 31, 3);
    for (let x = 33; x <= 45; x++) mustPlace(e, 'belt', x, 31, 3);
    assertInventoryValid(e);
    expect(e.inventory.iron_plate).toBe(150 - 127);

    // 1) 물류
    research(e, 'logistics');
    expect(e.isUnlocked('splitter')).toBe(true);
    // 2) 전자공학
    research(e, 'electronics');
    expect(e.isRecipeUnlocked('copper_cable')).toBe(true);

    // 3) 구리선 조립기를 구리판 라인에 삽입 → 전력 연구
    const asmCost = e.costOf('assembler');
    stepUntil(e, () => e.canAfford(asmCost), 10_000, 'assembler cost (cable)');
    expect(e.remove(15, 32)).toBe(true);
    mustPlace(e, 'assembler', 15, 32, 1);
    expect(e.setRecipe(15, 32, 'copper_cable')).toBe(true);
    research(e, 'electricity');
    expect(e.isUnlocked('pole')).toBe(true);
    expect(e.isUnlocked('generator')).toBe(true);

    // 4) 회로 조립기를 철판 라인에 삽입, 구리선 벨트를 북쪽으로 돌려 합류 → 전기 자동화 연구
    stepUntil(e, () => e.canAfford(asmCost), 10_000, 'assembler cost (circuit)');
    expect(e.remove(16, 31)).toBe(true);
    mustPlace(e, 'assembler', 16, 31, 1);
    expect(e.setRecipe(16, 31, 'circuit')).toBe(true);
    mustPlace(e, 'belt', 16, 32, 0); // 방향 교체(무료)
    research(e, 'automation');
    const doneTick = e.tick;

    // 전 건물·레시피 해금
    expect(e.world.research.completed).toEqual(['logistics', 'electronics', 'electricity', 'automation']);
    expect(RESEARCH_IDS.every((id) => e.world.research.completed.includes(id))).toBe(true);
    expect(BUILDABLE_KINDS.filter((k) => !e.isUnlocked(k))).toEqual([]);
    expect(RECIPE_IDS.filter((r) => !e.isRecipeUnlocked(r))).toEqual([]);

    // 전기 채굴기용 회로를 확보한 뒤 회로 조립기를 철거(비용 환불)하고 벨트로 되돌려 철판 납품 재개
    // → 해금된 전력 설비를 실제 비용으로 건설
    const emCost = e.costOf('electric_miner');
    stepUntil(e, () => e.inventory.circuit >= emCost.circuit!, 10_000, 'circuits for electric miner');
    expect(e.remove(16, 31)).toBe(true);
    mustPlace(e, 'belt', 16, 31, 1);
    stepUntil(e, () => e.canAfford(emCost), 20_000, 'electric miner cost');
    mustPlace(e, 'electric_miner', 40, 20, 1);
    mustPlace(e, 'pole', 41, 21, 0);
    stepUntil(e, () => e.canAfford(e.costOf('generator')), 20_000, 'generator cost');
    mustPlace(e, 'generator', 42, 21, 0);
    assertInventoryValid(e);
    expect(e.world.stats.delivered.circuit).toBeGreaterThanOrEqual(20);
    // 신규 맵 기준 진행 루프 소요 시간(게임 내 약 15분 이내)
    console.log(`[progression] 연구 4종 완료 tick=${e.world.research.completed.length === 4 ? doneTick : -1}, 전력 설비 건설 완료 tick=${e.tick}`);
    expect(e.tick).toBeLessThan(15 * 60 * 20);
  });
});
