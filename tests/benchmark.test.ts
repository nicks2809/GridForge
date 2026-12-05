import { describe, expect, it } from 'vitest';
import { beltLoop, buildTenThousand, newEngine, setResource } from './helpers';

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

  it('전력망 포함 800+ 건물(전기 채굴기 360 · 벨트 360 · 전신주 · 발전기) × 200틱', () => {
    const e = newEngine(4242);
    for (let row = 0; row < 6; row++) {
      const y = 40 + row * 3;
      for (let x = 2; x < 62; x++) {
        setResource(e, x, y, 'copper_ore');
        e.place('electric_miner', x, y, 2);
        e.place('belt', x, y + 1, 1);
      }
      for (let x = 2; x < 62; x += 4) e.place('pole', x, y + 2, 0);
      for (const gx of [4, 24, 44]) {
        e.place('generator', gx, y + 2, 0);
        for (let i = 0; i < 5; i++) e.insertItem(gx, y + 2, 'coal');
      }
    }
    expect(e.world.buildingList.length).toBeGreaterThanOrEqual(800);
    const t0 = performance.now();
    e.stepMany(200);
    const elapsed = performance.now() - t0;
    // eslint-disable-next-line no-console
    console.log(`[benchmark] power: ${e.world.buildingList.length} buildings x 200 ticks = ${elapsed.toFixed(1)} ms`);
    expect(e.power.grids.length).toBe(1);
    expect(e.powerStats.supply).toBe(18 * 12);
    const mined = e.countHeldItems() - 18 * 5 + e.world.buildingList.filter((b) => b.kind === 'generator').reduce((s, b) => s + (5 - (b.input.coal ?? 0)), 0);
    expect(mined).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(2000);
  });

  it('완료 기준: 1만 건물(128×128, 전력·제련·신호·드론 혼합)이 20TPS 예산 안에서 동작한다', () => {
    const e = buildTenThousand(20261204);
    const n = e.world.buildingList.length;
    expect(n).toBeGreaterThanOrEqual(10_000);
    e.stepMany(40); // 워밍업(JIT·초기 배정)
    const heldBefore = e.countHeldItems();
    const samples: number[] = [];
    for (let i = 0; i < 200; i++) {
      const t0 = performance.now();
      e.step();
      samples.push(performance.now() - t0);
    }
    samples.sort((a, b) => a - b);
    const mean = samples.reduce((s, v) => s + v, 0) / samples.length;
    const p95 = samples[Math.floor(samples.length * 0.95)]!;
    // eslint-disable-next-line no-console
    console.log(
      `[benchmark] 10k: ${n} buildings, ${e.world.drones.length} drones, ${e.signals.networkCount} signal nets x 200 ticks: mean ${mean.toFixed(2)} ms/tick, p95 ${p95.toFixed(2)} ms (budget ${(1000 / 20).toFixed(0)} ms)`,
    );
    // 활동 검증: 드론 비행·생산이 실제로 일어나고 있다
    expect(e.world.drones.some((d) => d.phase !== 0)).toBe(true);
    expect(e.countHeldItems()).not.toBe(heldBefore);
    // 20TPS 틱 예산(50ms)의 50% 이내(렌더링 여유 확보)
    expect(mean).toBeLessThan(25);
  });
});
