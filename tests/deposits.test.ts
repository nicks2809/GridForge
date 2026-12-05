import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../src/sim/engine';
import { computeDepositCaps, remainingByResource, totalRemaining } from '../src/sim/deposits';
import { DEPOSIT_MAX, DEPOSIT_MIN, EXPLORE_BASE_COST, EXPLORE_COST_STEP, resourceCode } from '../src/sim/registry';
import { MachineStatus } from '../src/sim/production';
import { hubOrigin } from '../src/sim/worldGen';
import { setResource } from './helpers';

describe('deposits (유한 매장량 · 탐사)', () => {
  it('타일 용량은 시드로 결정되며 범위 안에 있다', () => {
    const a = computeDepositCaps(77, 64, 64);
    const b = computeDepositCaps(77, 64, 64);
    const c = computeDepositCaps(78, 64, 64);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(Array.from(a)).not.toEqual(Array.from(c));
    expect(Math.min(...a)).toBeGreaterThanOrEqual(DEPOSIT_MIN);
    expect(Math.max(...a)).toBeLessThanOrEqual(DEPOSIT_MAX);
  });

  it('진행 모드: 채굴량이 누적되어 고갈되면 채굴기가 멈추고 새 채굴기를 놓을 수 없다', () => {
    const e = SimulationEngine.create(11, { sandbox: true });
    setResource(e, 5, 5, 'iron_ore');
    expect(e.place('miner', 5, 5, 1).ok).toBe(true);
    expect(e.place('chest', 6, 5, 1).ok).toBe(true);
    e.setSandbox(false);
    const idx = 5 * e.world.width + 5;
    const cap = e.world.depositCap[idx]!;
    e.world.mined[idx] = cap - 3; // 잔여 3(테스트 전용 지정)
    e.stepMany(200);
    expect(e.getBuildingAt(6, 5)!.output.iron_ore).toBe(3);
    expect(e.depositAt(5, 5)).toEqual({ resource: 'iron_ore', remaining: 0, capacity: cap });
    expect(e.resourceAt(5, 5)).toBeNull();
    const miner = e.getBuildingAt(5, 5)!;
    expect(e.statusOf(miner)).toBe(MachineStatus.NO_RESOURCE);
    e.setSandbox(true);
    expect(e.remove(5, 5)).toBe(true);
    const depFail = e.canPlace('miner', 5, 5);
    expect(depFail).toEqual({ ok: false, reason: '고갈된 자원 타일에는 채굴기를 설치할 수 없습니다.' });
    setResource(e, 4, 5, null);
    expect(e.canPlace('miner', 4, 5)).toEqual({ ok: false, reason: '채굴기는 자원 타일 위에만 설치할 수 있습니다.' });
  });

  it('샌드박스는 채굴량을 누적하지 않는다(무한 매장량)', () => {
    const e = SimulationEngine.create(12, { sandbox: true });
    setResource(e, 5, 5, 'coal');
    e.place('miner', 5, 5, 1);
    e.place('chest', 6, 5, 1);
    e.stepMany(400);
    expect(e.getBuildingAt(6, 5)!.output.coal ?? 0).toBeGreaterThan(10);
    expect(e.world.mined[5 * e.world.width + 5]).toBe(0);
  });

  it('탐사: 비용을 차감하고 허브에서 떨어진 빈 땅에 패치를 만들며, 저장/로드 시 지형이 재현된다', () => {
    const e = SimulationEngine.create(13, { sandbox: false });
    const before = Array.from(e.world.resources);
    const ironBefore = totalRemaining(e.world, 'iron_ore');
    expect(e.explorationCost('iron_ore')).toEqual({ iron_plate: EXPLORE_BASE_COST });
    const r = e.explore('iron_ore');
    if (!r.ok) throw new Error(r.reason);
    expect(r.tiles).toBeGreaterThan(5);
    expect(e.inventory.iron_plate).toBe(150 - EXPLORE_BASE_COST);
    const hub = hubOrigin(64, 64);
    expect(Math.hypot(r.x - hub.x - 0.5, r.y - hub.y - 0.5)).toBeGreaterThanOrEqual(10);
    // 새 칸은 원래 자원 0이던 칸만
    let changed = 0;
    for (let i = 0; i < before.length; i++) {
      if (before[i] !== e.world.resources[i]) {
        expect(before[i]).toBe(0);
        expect(e.world.resources[i]).toBe(resourceCode('iron_ore'));
        changed++;
      }
    }
    expect(changed).toBe(r.tiles);
    expect(totalRemaining(e.world, 'iron_ore')).toBeGreaterThan(ironBefore);
    expect(remainingByResource(e.world)).toEqual({
      iron_ore: totalRemaining(e.world, 'iron_ore'),
      copper_ore: totalRemaining(e.world, 'copper_ore'),
      coal: totalRemaining(e.world, 'coal'),
    });
    // 두 번째 탐사 비용 증가
    expect(e.explorationCost('coal')).toEqual({ iron_plate: EXPLORE_BASE_COST + EXPLORE_COST_STEP });
    expect(e.explore('coal').ok).toBe(true);
    const loaded = SimulationEngine.fromJSON(JSON.stringify(e.serialize()));
    if (!loaded.ok) throw new Error(loaded.error);
    expect(Array.from(loaded.engine.world.resources)).toEqual(Array.from(e.world.resources));
    expect(loaded.engine.world.explorations).toEqual(e.world.explorations);
  });

  it('해당 자원이 전부 고갈되면 탐사는 무료다(재고 0 소프트락 방지)', () => {
    const e = SimulationEngine.create(14, { sandbox: false });
    const code = resourceCode('copper_ore');
    for (let i = 0; i < e.world.resources.length; i++) if (e.world.resources[i] === code) e.world.mined[i] = e.world.depositCap[i]!;
    for (const k of Object.keys(e.world.inventory) as Array<keyof typeof e.world.inventory>) e.world.inventory[k] = 0;
    expect(totalRemaining(e.world, 'copper_ore')).toBe(0);
    expect(e.explorationCost('copper_ore')).toEqual({});
    expect(e.explore('iron_ore').ok).toBe(false); // 철은 남아 있으므로 유료 → 재고 부족
    const r = e.explore('copper_ore');
    expect(r.ok).toBe(true);
    expect(totalRemaining(e.world, 'copper_ore')).toBeGreaterThan(0);
  });

  it('채굴량은 세이브에 포함되고 손상 값은 거부된다', () => {
    const e = SimulationEngine.create(15, { sandbox: false });
    setResource(e, 0, 0, null);
    let idx = -1;
    for (let i = 0; i < e.world.resources.length; i++) if (e.world.resources[i] !== 0) { idx = i; break; }
    e.world.mined[idx] = 42;
    const snap = JSON.parse(JSON.stringify(e.serialize()));
    expect(snap.mined).toEqual([[idx, 42]]);
    const ok = SimulationEngine.fromSnapshot(snap);
    if (!ok.ok) throw new Error(ok.error);
    expect(ok.engine.world.mined[idx]).toBe(42);
    expect(SimulationEngine.fromSnapshot({ ...snap, mined: [[idx, 999999]] }).ok).toBe(false);
    expect(SimulationEngine.fromSnapshot({ ...snap, mined: [[31 * 64 + 31, 1]] }).ok).toBe(false); // 허브 칸(자원 없음)
    expect(SimulationEngine.fromSnapshot({ ...snap, mined: [[idx, 1], [idx, 1]] }).ok).toBe(false);
    expect(SimulationEngine.fromSnapshot({ ...snap, explorations: [{ resource: 'gold', x: 1, y: 1, radius: 3 }] }).ok).toBe(false);
  });

  it('128×128 대형 맵: 허브가 중앙에 있고 면적 비례로 자원 패치가 늘어난다', () => {
    const big = SimulationEngine.create(16, { width: 128, height: 128 });
    expect(big.world.width).toBe(128);
    const hub = big.getBuilding(big.world.hubId)!;
    expect([hub.x, hub.y]).toEqual([63, 63]);
    const count = (w: typeof big.world) => w.resources.reduce((s, v) => s + (v !== 0 ? 1 : 0), 0);
    const small = SimulationEngine.create(16);
    expect(count(big.world)).toBeGreaterThan(count(small.world) * 2);
    const r = SimulationEngine.fromJSON(JSON.stringify(big.serialize()));
    if (!r.ok) throw new Error(r.error);
    expect(Array.from(r.engine.world.resources)).toEqual(Array.from(big.world.resources));
  });
});
