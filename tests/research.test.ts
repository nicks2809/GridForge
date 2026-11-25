import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../src/sim/engine';
import { BUILDABLE_KINDS, RECIPE_IDS, RESEARCH, RESEARCH_IDS } from '../src/sim/registry';
import { advanceResearch, researchFraction, researchStatus } from '../src/sim/research';

function progression(): SimulationEngine {
  return SimulationEngine.create(777, { sandbox: false });
}

describe('research (연구 트리)', () => {
  it('트리 데이터: 선행 연구는 모두 존재하고 순환이 없으며, 모든 배치 건물·레시피가 초기 또는 연구로 해금된다', () => {
    const e = progression();
    // 테이블 순서대로 완료해도 선행 조건이 항상 충족(위상 정렬 순서)
    for (const id of RESEARCH_IDS) {
      for (const req of RESEARCH[id].requires) expect(e.world.research.completed).toContain(req);
      e.world.research.completed.push(id);
    }
    for (const k of BUILDABLE_KINDS) expect(e.isUnlocked(k)).toBe(true);
    for (const r of RECIPE_IDS) expect(e.isRecipeUnlocked(r)).toBe(true);
  });

  it('선행 연구가 없으면 시작할 수 없다', () => {
    const e = progression();
    const r = e.startResearch('electricity');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('전자공학');
    expect(researchStatus(e.world.research, 'electricity')).toBe('locked');
    expect(researchStatus(e.world.research, 'electronics')).toBe('available');
  });

  it('활성 연구는 허브 재고에서 필요한 만큼만 가져가고, 충족 시 완료·해금된다', () => {
    const e = progression();
    e.world.inventory.copper_plate = 25;
    e.world.inventory.iron_plate = 100;
    expect(e.startResearch('electronics').ok).toBe(true);
    e.step();
    expect(e.world.research.progress.electronics).toEqual({ copper_plate: 25, iron_plate: 20 });
    expect(e.inventory.copper_plate).toBe(0);
    expect(e.inventory.iron_plate).toBe(80);
    expect(e.world.research.active).toBe('electronics');
    expect(researchFraction(e.world.research, 'electronics')).toBeCloseTo(45 / 50);
    expect(e.isRecipeUnlocked('circuit')).toBe(false);

    e.world.inventory.copper_plate = 10;
    e.step();
    expect(e.lastCompletedResearch).toBe('electronics');
    expect(e.world.research.completed).toEqual(['electronics']);
    expect(e.world.research.active).toBeNull();
    expect(e.inventory.copper_plate).toBe(5);
    expect(e.isRecipeUnlocked('circuit')).toBe(true);
    expect(researchStatus(e.world.research, 'electronics')).toBe('done');
    e.step();
    expect(e.lastCompletedResearch).toBeNull();
  });

  it('연구를 전환해도 이전 연구의 진행분은 보존되며, 중지 시 재고를 소모하지 않는다', () => {
    const e = progression();
    e.world.inventory.iron_plate = 10;
    e.world.inventory.gear = 0;
    e.startResearch('logistics');
    e.step();
    expect(e.world.research.progress.logistics.iron_plate).toBe(10);
    e.startResearch('electronics');
    e.world.inventory.iron_plate = 5;
    e.step();
    expect(e.world.research.progress.electronics.iron_plate).toBe(5);
    expect(e.world.research.progress.logistics.iron_plate).toBe(10);
    e.cancelResearch();
    e.world.inventory.iron_plate = 50;
    e.stepMany(5);
    expect(e.inventory.iron_plate).toBe(50);
  });

  it('완료한 연구는 다시 시작할 수 없다', () => {
    const e = progression();
    e.world.research.completed.push('logistics');
    const r = e.startResearch('logistics');
    expect(r.ok).toBe(false);
  });

  it('advanceResearch는 활성 연구가 없으면 아무것도 하지 않는다', () => {
    const e = progression();
    const before = JSON.stringify(e.serialize());
    expect(advanceResearch(e.world)).toBeNull();
    expect(JSON.stringify(e.serialize())).toBe(before);
  });
});
