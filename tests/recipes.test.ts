import { describe, expect, it } from 'vitest';
import { recipesFor } from '../src/sim/registry';
import { HUB_Y, beltLine, newEngine } from './helpers';

describe('다중 입력 레시피', () => {
  it('구리선: 구리판 1 → 구리선 2', () => {
    const e = newEngine();
    e.place('assembler', 5, 5, 1);
    expect(e.setRecipe(5, 5, 'copper_cable')).toBe(true);
    for (let i = 0; i < 3; i++) e.insertItem(5, 5, 'copper_plate');
    e.stepMany(100);
    expect(e.getBuildingAt(5, 5)!.output.copper_cable).toBe(6);
  });

  it('회로: 철판 1 + 구리선 3이 모두 있어야 제작한다', () => {
    const e = newEngine();
    e.place('assembler', 5, 5, 1);
    expect(e.setRecipe(5, 5, 'circuit')).toBe(true);
    e.insertItem(5, 5, 'iron_plate');
    e.insertItem(5, 5, 'copper_cable');
    e.insertItem(5, 5, 'copper_cable');
    e.stepMany(200);
    const b = e.getBuildingAt(5, 5)!;
    expect(b.output.circuit ?? 0).toBe(0);
    e.insertItem(5, 5, 'copper_cable');
    e.stepMany(61);
    expect(b.output.circuit).toBe(1);
    expect(b.input.iron_plate ?? 0).toBe(0);
    expect(b.input.copper_cable ?? 0).toBe(0);
  });

  it('레시피에 없는 재료는 거부한다', () => {
    const e = newEngine();
    e.place('assembler', 5, 5, 1);
    e.setRecipe(5, 5, 'circuit');
    expect(e.insertItem(5, 5, 'gear')).toBe(false);
    expect(e.insertItem(5, 5, 'copper_plate')).toBe(false);
  });

  it('전기 조립기는 조립기 레시피를 공유하고 용광로 레시피는 거부한다', () => {
    const e = newEngine();
    e.place('electric_assembler', 5, 5, 1);
    expect(e.getBuildingAt(5, 5)!.recipe).toBe('gear');
    expect(e.setRecipe(5, 5, 'circuit')).toBe(true);
    expect(e.setRecipe(5, 5, 'smelt_iron')).toBe(false);
    expect(recipesFor('electric_assembler').map((r) => r.id)).toEqual(['gear', 'copper_cable', 'circuit']);
  });

  it('엔드투엔드: 구리선 조립기 → 회로 조립기 → 허브로 회로를 납품한다', () => {
    const e = newEngine();
    const y = HUB_Y;
    e.place('assembler', 20, y, 1);
    e.setRecipe(20, y, 'copper_cable');
    e.place('assembler', 21, y, 1);
    e.setRecipe(21, y, 'circuit');
    beltLine(e, 22, y, 1, 9); // (22..30) → 허브
    for (let t = 0; t < 1500; t++) {
      e.insertItem(20, y, 'copper_plate');
      e.insertItem(21, y, 'iron_plate');
      e.step();
    }
    // 회로 60틱/개 → 1500틱에 약 24개(지연 감안)
    expect(e.world.stats.delivered.circuit).toBeGreaterThanOrEqual(20);
    expect(e.world.stats.delivered.copper_cable).toBe(0);
  });
});
