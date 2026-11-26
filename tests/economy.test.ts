import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../src/sim/engine';
import { BUILD_COSTS, INITIAL_BUILDINGS, START_INVENTORY } from '../src/sim/registry';
import { HUB_Y, beltLine, setResource } from './helpers';

function progression(seed = 12345): SimulationEngine {
  return SimulationEngine.create(seed, { sandbox: false });
}

describe('economy (건설 비용 · 허브 재고)', () => {
  it('진행 모드 신규 맵은 시작 재고를 가진다', () => {
    const e = progression();
    expect(e.sandbox).toBe(false);
    expect(e.inventory.iron_plate).toBe(START_INVENTORY.iron_plate);
    expect(e.inventory.gear).toBe(START_INVENTORY.gear);
    expect(e.inventory.circuit).toBe(0);
  });

  it('배치 시 비용을 차감하고 철거 시 100% 환불한다', () => {
    const e = progression();
    const iron0 = e.inventory.iron_plate;
    const gear0 = e.inventory.gear;
    expect(e.place('assembler', 5, 5, 1).ok).toBe(true);
    expect(e.inventory.iron_plate).toBe(iron0 - BUILD_COSTS.assembler.iron_plate!);
    expect(e.inventory.gear).toBe(gear0 - (BUILD_COSTS.assembler.gear ?? 0));
    expect(e.remove(5, 5)).toBe(true);
    expect(e.inventory.iron_plate).toBe(iron0);
    expect(e.inventory.gear).toBe(gear0);
  });

  it('벨트 위 벨트(방향 교체)는 무료다', () => {
    const e = progression();
    e.place('belt', 5, 5, 1);
    const iron = e.inventory.iron_plate;
    expect(e.place('belt', 5, 5, 2).ok).toBe(true);
    expect(e.getBuildingAt(5, 5)!.dir).toBe(2);
    expect(e.inventory.iron_plate).toBe(iron);
  });

  it('재고가 부족하면 배치를 거부하고 아무것도 차감하지 않는다', () => {
    const e = progression();
    e.world.inventory.iron_plate = 5;
    const r = e.canPlace('furnace', 5, 5);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('재고 부족');
    expect(e.place('furnace', 5, 5, 1).ok).toBe(false);
    expect(e.getBuildingAt(5, 5)).toBeNull();
    expect(e.inventory.iron_plate).toBe(5);
    // 비용 무시 검사(청사진 일괄 검사용)는 통과
    expect(e.canPlace('furnace', 5, 5, { ignoreCost: true }).ok).toBe(true);
  });

  it('미해금 건물은 연구 이름과 함께 거부된다', () => {
    const e = progression();
    const r = e.canPlace('splitter', 5, 5);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('연구 필요: 물류');
    expect(e.isUnlocked('belt')).toBe(true);
    expect(e.isUnlocked('electric_miner')).toBe(false);
    expect(e.isUnlocked('hub')).toBe(false);
  });

  it('샌드박스는 비용·해금을 무시하고, 전환 시 재고는 유지된다', () => {
    const e = progression();
    const iron = e.inventory.iron_plate;
    e.setSandbox(true);
    expect(e.place('splitter', 5, 5, 1).ok).toBe(true);
    expect(e.place('pole', 6, 5, 0).ok).toBe(true);
    expect(e.inventory.iron_plate).toBe(iron);
    expect(e.remove(5, 5)).toBe(true);
    expect(e.inventory.iron_plate).toBe(iron); // 샌드박스 철거는 환불 없음
    e.setSandbox(false);
    expect(e.isUnlocked('splitter')).toBe(false);
    expect(e.getBuildingAt(6, 5)?.kind).toBe('pole'); // 이미 지은 건물은 유지
  });

  it('허브 납품은 재고를 증가시킨다', () => {
    const e = progression();
    beltLine(e, 25, HUB_Y, 1, 6);
    const before = e.inventory.copper_ore;
    for (let i = 0; i < 3; i++) {
      e.insertItem(25, HUB_Y, 'copper_ore');
      e.stepMany(10);
    }
    e.stepMany(60);
    expect(e.inventory.copper_ore).toBe(before + 3);
    expect(e.world.stats.delivered.copper_ore).toBe(3);
  });

  it('미해금 레시피는 설정할 수 없고, 연구 완료 후 설정할 수 있다', () => {
    const e = progression();
    e.place('assembler', 5, 5, 1);
    expect(e.isRecipeUnlocked('copper_cable')).toBe(false);
    expect(e.recipeLockReason('copper_cable')).toBe('연구 필요: 전자공학');
    expect(e.setRecipe(5, 5, 'copper_cable')).toBe(false);
    expect(e.getBuildingAt(5, 5)!.recipe).toBe('gear');
    e.world.research.completed.push('electronics');
    expect(e.setRecipe(5, 5, 'copper_cable')).toBe(true);
  });

  it('채굴기는 비용과 자원 타일을 모두 만족해야 한다', () => {
    const e = progression();
    setResource(e, 3, 3, 'iron_ore');
    expect(e.place('miner', 4, 4, 1).ok).toBe(false);
    const iron = e.inventory.iron_plate;
    expect(e.place('miner', 3, 3, 1).ok).toBe(true);
    expect(e.inventory.iron_plate).toBe(iron - BUILD_COSTS.miner.iron_plate!);
  });

  it('소프트락 방지: 초기 해금 건물은 철판만으로 지을 수 있다(톱니를 연구에 모두 투입해도 조립기 건설 가능)', () => {
    for (const k of INITIAL_BUILDINGS) {
      const items = Object.keys(BUILD_COSTS[k]);
      expect(items.every((id) => id === 'iron_plate')).toBe(true);
    }
    const e = progression();
    e.startResearch('logistics');
    e.step();
    expect(e.inventory.gear).toBe(0);
    expect(e.place('assembler', 5, 5, 1).ok).toBe(true);
  });
});
