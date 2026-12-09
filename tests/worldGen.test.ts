import { describe, expect, it } from 'vitest';
import { createWorld, generateResources, hubOrigin, mulberry32 } from '../src/sim/worldGen';
import { MAP_HEIGHT, MAP_PRESETS, MAP_PRESET_IDS, MAP_WIDTH } from '../src/sim/registry';
import { computeDepositCaps } from '../src/sim/deposits';
import { SimulationEngine } from '../src/sim/engine';
import type { MapPresetId } from '../src/sim/types';

describe('worldGen', () => {
  it('mulberry32는 동일 시드에서 동일 수열을 생성한다', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 100; i++) expect(a()).toBe(b());
  });

  it('동일 시드는 동일 지형, 다른 시드는 다른 지형을 생성한다', () => {
    const a = generateResources(777);
    const b = generateResources(777);
    const c = generateResources(778);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(Array.from(a)).not.toEqual(Array.from(c));
  });

  it('모든 시드에서 허브 근처(반경 15)에 철·구리·석탄 패치가 보장된다', () => {
    const hub = hubOrigin(MAP_WIDTH, MAP_HEIGHT);
    const cx = hub.x + 0.5;
    const cy = hub.y + 0.5;
    for (let seed = 1; seed <= 200; seed++) {
      const res = generateResources(seed * 7919);
      const counts = [0, 0, 0, 0];
      for (let y = 0; y < MAP_HEIGHT; y++) {
        for (let x = 0; x < MAP_WIDTH; x++) {
          if (Math.hypot(x - cx, y - cy) <= 15) counts[res[y * MAP_WIDTH + x]!]! += 1;
        }
      }
      expect(counts[1], `seed ${seed} iron`).toBeGreaterThanOrEqual(12);
      expect(counts[2], `seed ${seed} copper`).toBeGreaterThanOrEqual(12);
      expect(counts[3], `seed ${seed} coal`).toBeGreaterThanOrEqual(12);
    }
  });

  it('허브 주변은 자원 없이 비워지고 허브가 2x2로 배치된다', () => {
    const world = createWorld(9001);
    const hub = world.buildings.get(world.hubId)!;
    expect(hub.kind).toBe('hub');
    for (let y = hub.y - 3; y <= hub.y + 4; y++) {
      for (let x = hub.x - 3; x <= hub.x + 4; x++) {
        expect(world.resources[y * world.width + x]).toBe(0);
      }
    }
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        expect(world.occupancy[(hub.y + dy) * world.width + hub.x + dx]).toBe(hub.id);
      }
    }
  });
});

function fnv(a: ArrayLike<number>): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < a.length; i++) {
    h ^= a[i]! & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
    h ^= (a[i]! >>> 8) & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}

function stats(seed: number, preset: MapPresetId, size = 64): { tiles: number; total: number } {
  const res = generateResources(seed, size, size, preset);
  const caps = computeDepositCaps(seed, size, size, preset);
  let tiles = 0;
  let total = 0;
  for (let i = 0; i < res.length; i++) {
    if (res[i] === 0) continue;
    tiles++;
    total += caps[i]!;
  }
  return { tiles, total };
}

describe('맵 프리셋', () => {
  it("'standard'는 4주차 지형·매장 용량과 비트 단위로 동일하다(v4 코드로 계산한 골든 해시)", () => {
    const golden: Array<[number, number, string, string]> = [
      [1, 64, '4367a934', '5ea5ae2d'],
      [777, 64, '1dca4a7', '516911d6'],
      [31337, 128, 'c291a1fd', 'ff46c247'],
    ];
    for (const [seed, size, res, cap] of golden) {
      expect(fnv(generateResources(seed, size, size, 'standard'))).toBe(res);
      expect(fnv(generateResources(seed, size, size))).toBe(res);
      expect(fnv(computeDepositCaps(seed, size, size, 'standard'))).toBe(cap);
      expect(fnv(createWorld(seed, size, size).resources)).toBe(res);
    }
  });

  it('풍부는 자원 칸·총 매장량이 많고 희소는 적다(용량 배율 2 / 0.5)', () => {
    let richMore = 0;
    let sparseLess = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const s = stats(seed * 104729, 'standard');
      const r = stats(seed * 104729, 'rich');
      const p = stats(seed * 104729, 'sparse');
      if (r.tiles > s.tiles && r.total > s.total * 2) richMore++;
      if (p.tiles <= s.tiles && p.total < s.total * 0.5 + 1e-9) sparseLess++;
    }
    // 패치 위치가 난수열을 공유하므로 시드에 따라 겹침 정도가 다르다 → 대다수 시드에서 성립
    expect(richMore).toBeGreaterThanOrEqual(36);
    expect(sparseLess).toBeGreaterThanOrEqual(36);
    const caps = computeDepositCaps(5, 64, 64, 'rich');
    const base = computeDepositCaps(5, 64, 64, 'standard');
    const sparse = computeDepositCaps(5, 64, 64, 'sparse');
    for (let i = 0; i < caps.length; i++) {
      expect(caps[i]).toBe(base[i]! * 2);
      expect(sparse[i]).toBe(Math.floor(base[i]! * 0.5));
    }
    expect(MAP_PRESET_IDS.map((id) => MAP_PRESETS[id].name)).toEqual(['표준', '풍부', '희소']);
  });

  it('모든 프리셋에서 허브 근처 보장 패치(철·구리·석탄)가 유지된다', () => {
    const hub = hubOrigin(MAP_WIDTH, MAP_HEIGHT);
    for (const preset of MAP_PRESET_IDS) {
      for (let seed = 1; seed <= 50; seed++) {
        const res = generateResources(seed * 7919, MAP_WIDTH, MAP_HEIGHT, preset);
        const counts = [0, 0, 0, 0];
        for (let y = 0; y < MAP_HEIGHT; y++) {
          for (let x = 0; x < MAP_WIDTH; x++) {
            if (Math.hypot(x - hub.x - 0.5, y - hub.y - 0.5) <= 15) counts[res[y * MAP_WIDTH + x]!]! += 1;
          }
        }
        for (const c of [1, 2, 3]) expect(counts[c], `${preset} seed ${seed} code ${c}`).toBeGreaterThanOrEqual(12);
      }
    }
  });

  it('엔진 생성 옵션 preset이 월드·세이브에 반영된다', () => {
    const e = SimulationEngine.create(42, { preset: 'rich', sandbox: false });
    expect(e.preset).toBe('rich');
    expect(e.serialize().preset).toBe('rich');
    expect(SimulationEngine.create(42).preset).toBe('standard');
  });
});
