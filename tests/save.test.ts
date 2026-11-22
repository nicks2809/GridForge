import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../src/sim/engine';
import { beltLoop, newEngine } from './helpers';

/**
 * 시드 지형(강제 자원 지정 없이)만으로 생산 라인을 구성한다.
 * 세이브는 지형을 시드로 재생성하므로 실제 자원 타일 위의 채굴기만 유효하다.
 * 철광석 채굴기 → 용광로(석탄 수동 투입) → 조립기 → 벨트 5칸
 */
function buildRealTerrainLine(e: SimulationEngine): void {
  const { width, height } = e.world;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x + 7 < width; x++) {
      if (e.resourceAt(x, y) !== 'iron_ore') continue;
      const ok = [0, 1, 2, 3, 4, 5, 6, 7].every((dx) => e.getBuildingAt(x + dx, y) === null);
      if (!ok) continue;
      e.place('miner', x, y, 1);
      e.place('furnace', x + 1, y, 1);
      e.place('assembler', x + 2, y, 1);
      for (let dx = 3; dx < 8; dx++) e.place('belt', x + dx, y, 1);
      for (let i = 0; i < 5; i++) e.insertItem(x + 1, y, 'coal');
      return;
    }
  }
  throw new Error('iron tile not found');
}

describe('save', () => {
  it('직렬화/역직렬화 후 후속 시뮬레이션이 완전히 동일하다', () => {
    const a = newEngine(4242);
    buildRealTerrainLine(a);
    a.place('splitter', 20, 10, 1);
    const loop = beltLoop(a, 2, 50, 6, 54);
    loop.forEach(([x, y], i) => i % 2 === 0 && a.insertItem(x, y, 'copper_ore'));
    a.stepMany(777);

    const json = JSON.stringify(a.serialize());
    const loaded = SimulationEngine.fromJSON(json);
    if (!loaded.ok) throw new Error(loaded.error);
    const b = loaded.engine;
    expect(JSON.stringify(b.serialize())).toBe(json);

    a.stepMany(1500);
    b.stepMany(1500);
    expect(JSON.stringify(b.serialize())).toBe(JSON.stringify(a.serialize()));
    const gears = b.world.buildingList.reduce((s, x) => s + (x.item === 'gear' ? 1 : 0) + (x.output.gear ?? 0), 0);
    expect(gears).toBeGreaterThan(0);
  });

  it('자원 지형은 시드로부터 동일하게 재생성된다', () => {
    const a = newEngine(99);
    const r = SimulationEngine.fromSnapshot(JSON.parse(JSON.stringify(a.serialize())));
    expect(r.ok).toBe(true);
    if (r.ok) expect(Array.from(r.engine.world.resources)).toEqual(Array.from(a.world.resources));
  });

  describe('손상 데이터 거부', () => {
    const base = () => JSON.parse(JSON.stringify(newEngine(5).serialize()));
    const cases: Array<[string, (d: any) => unknown]> = [
      ['null', () => null],
      ['빈 객체', () => ({})],
      ['스키마 버전 불일치', (d) => ({ ...d, schemaVersion: 2 })],
      ['음수 tick', (d) => ({ ...d, tick: -1 })],
      ['알 수 없는 건물 종류', (d) => ({ ...d, buildings: [...d.buildings, { ...d.buildings[0], id: 99, kind: 'laser' }], nextId: 100 })],
      ['맵 범위 초과', (d) => ({ ...d, buildings: [...d.buildings, { ...d.buildings[0], id: 2, kind: 'belt', x: 64, y: 0 }], nextId: 3 })],
      ['겹침 배치', (d) => ({ ...d, buildings: [...d.buildings, { ...d.buildings[0], id: 2, kind: 'belt', x: 31, y: 31 }], nextId: 3 })],
      ['허브 누락', (d) => ({ ...d, buildings: [] })],
      ['중복 id', (d) => ({ ...d, buildings: [...d.buildings, { ...d.buildings[0], kind: 'belt', x: 0, y: 0 }] })],
      ['알 수 없는 아이템', (d) => ({ ...d, buildings: [{ ...d.buildings[0], input: { plutonium: 1 } }] })],
      ['통계 버킷 길이 오류', (d) => ({ ...d, stats: { ...d.stats, buckets: { ...d.stats.buckets, gear: [1, 2] } } })],
    ];
    for (const [name, mutate] of cases) {
      it(name, () => {
        const r = SimulationEngine.fromSnapshot(mutate(base()));
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
      });
    }

    it('잘못된 JSON 문자열', () => {
      const r = SimulationEngine.fromJSON('{not json');
      expect(r.ok).toBe(false);
    });
  });
});
