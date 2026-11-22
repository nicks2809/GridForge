import { describe, expect, it } from 'vitest';
import { createWorld, generateResources, hubOrigin, mulberry32 } from '../src/sim/worldGen';
import { MAP_HEIGHT, MAP_WIDTH } from '../src/sim/registry';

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
