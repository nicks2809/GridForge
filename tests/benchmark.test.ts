import { describe, expect, it } from 'vitest';
import { beltLoop, newEngine, setResource } from './helpers';

describe('benchmark', () => {
  it('500+ 활성 벨트/설비 × 200틱: 처리 시간 상한 및 아이템 보존', () => {
    const e = newEngine(31337);
    // 허브(31~32)를 감싸는 동심 사각 루프 3개
    const loops = [beltLoop(e, 1, 1, 62, 62), beltLoop(e, 3, 3, 60, 60), beltLoop(e, 5, 5, 58, 58)];
    // 1번 루프: 가득 채움(동시 회전 경로), 2·3번 루프: 격칸 적재
    loops[0]!.forEach(([x, y]) => e.insertItem(x, y, 'iron_ore'));
    loops[1]!.forEach(([x, y], i) => i % 2 === 0 && e.insertItem(x, y, 'copper_ore'));
    loops[2]!.forEach(([x, y], i) => i % 3 === 0 && e.insertItem(x, y, 'coal'));
    // 독립 설비 블록(출력 막힘 상태 포함) 추가
    for (let y = 10; y < 20; y++) {
      for (let x = 10; x < 20; x++) {
        setResource(e, x, y, 'iron_ore');
        e.place('miner', x, y, 1);
      }
    }
    const beltCount = e.world.buildingList.filter((b) => b.kind === 'belt').length;
    expect(beltCount + 100).toBeGreaterThanOrEqual(500);

    const initialLoopItems = e.countHeldItems();
    const t0 = performance.now();
    e.stepMany(200);
    const elapsed = performance.now() - t0;
    // eslint-disable-next-line no-console
    console.log(`[benchmark] ${e.world.buildingList.length} buildings x 200 ticks = ${elapsed.toFixed(1)} ms`);

    // 채굴기 100기는 각각 출력 버퍼 1개까지 생성(벨트 미연결 → 증가 상한 100)
    const minerHeld = e.world.buildingList.filter((b) => b.kind === 'miner').reduce((s, b) => s + (b.output.iron_ore ?? 0), 0);
    expect(e.countHeldItems() - minerHeld).toBe(initialLoopItems);
    expect(elapsed).toBeLessThan(2000);
  });
});
