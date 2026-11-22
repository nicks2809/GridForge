import { describe, expect, it } from 'vitest';
import { deliveryRatePerMinute } from '../src/sim/production';
import { HUB_Y, buildGearLine, newEngine, setResource } from './helpers';

describe('production', () => {
  it('채굴기 → 용광로 → 조립기 → 허브 엔드투엔드 파이프라인이 톱니바퀴를 납품한다', () => {
    const e = newEngine();
    buildGearLine(e);
    e.stepMany(3000);
    const delivered = e.world.stats.delivered;
    // 이론치: 철판 32틱/개 → 톱니 64틱/개, 3000틱 기준 약 46개(지연 감안)
    expect(delivered.gear).toBeGreaterThanOrEqual(35);
    expect(delivered.iron_plate).toBe(0);
    expect(delivered.iron_ore).toBe(0);
    expect(deliveryRatePerMinute(e.world, 'gear')).toBeGreaterThan(0);
    const furnace = e.getBuildingAt(12, HUB_Y)!;
    expect(furnace.recipe).toBe('smelt_iron');
  });

  it('채굴기는 자원 타일 위에만 설치된다', () => {
    const e = newEngine();
    setResource(e, 5, 5, null);
    const r = e.place('miner', 5, 5, 1);
    expect(r.ok).toBe(false);
    setResource(e, 5, 5, 'copper_ore');
    expect(e.place('miner', 5, 5, 1).ok).toBe(true);
  });

  it('채굴기는 출력이 막히면 1개 버퍼에서 정지한다', () => {
    const e = newEngine();
    setResource(e, 5, 5, 'iron_ore');
    e.place('miner', 5, 5, 1);
    e.stepMany(500);
    expect(e.countHeldItems()).toBe(1);
  });

  it('용광로는 첫 광석으로 레시피를 고정하고 다른 광석을 거부한다', () => {
    const e = newEngine();
    e.place('furnace', 5, 5, 1);
    expect(e.insertItem(5, 5, 'copper_ore')).toBe(true);
    expect(e.getBuildingAt(5, 5)!.recipe).toBe('smelt_copper');
    expect(e.insertItem(5, 5, 'iron_ore')).toBe(false);
    // 재료가 남은 상태에서 레시피 변경은 거부(아이템 소실 방지)
    expect(e.setRecipe(5, 5, 'smelt_iron')).toBe(false);
  });

  it('용광로는 석탄 없이는 제련하지 않고, 석탄 투입 후 제련한다', () => {
    const e = newEngine();
    e.place('furnace', 5, 5, 1);
    e.insertItem(5, 5, 'iron_ore');
    e.stepMany(100);
    expect(e.getBuildingAt(5, 5)!.output.iron_plate ?? 0).toBe(0);
    e.insertItem(5, 5, 'coal');
    e.stepMany(40);
    expect(e.getBuildingAt(5, 5)!.output.iron_plate).toBe(1);
  });

  it('허브는 철거할 수 없다', () => {
    const e = newEngine();
    expect(e.remove(31, 31)).toBe(false);
    expect(e.remove(32, 32)).toBe(false);
    expect(e.getBuildingAt(32, 32)!.kind).toBe('hub');
  });

  it('맵 밖 및 겹침 배치를 거부한다', () => {
    const e = newEngine();
    expect(e.place('belt', -1, 0, 1).ok).toBe(false);
    expect(e.place('belt', 64, 0, 1).ok).toBe(false);
    expect(e.place('furnace', 31, 31, 1).ok).toBe(false);
    e.place('furnace', 5, 5, 1);
    expect(e.place('assembler', 5, 5, 1).ok).toBe(false);
  });

  it('철거 후 같은 자리에 다시 배치할 수 있다', () => {
    const e = newEngine();
    e.place('assembler', 5, 5, 1);
    expect(e.remove(5, 5)).toBe(true);
    expect(e.getBuildingAt(5, 5)).toBeNull();
    expect(e.place('furnace', 5, 5, 0).ok).toBe(true);
  });
});
