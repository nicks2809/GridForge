import { SimulationEngine } from '../src/sim/engine';
import { resourceCode } from '../src/sim/registry';
import type { BuildingKind, Direction, ItemId, ResourceType } from '../src/sim/types';

export const HUB_X = 31;
export const HUB_Y = 31;

export function newEngine(seed = 12345): SimulationEngine {
  return SimulationEngine.create(seed);
}

/** 테스트 전용: 자원 타일 강제 지정 */
export function setResource(engine: SimulationEngine, x: number, y: number, type: ResourceType | null): void {
  engine.world.resources[y * engine.world.width + x] = type ? resourceCode(type) : 0;
}

/** (x0,y)부터 길이 len의 직선 벨트를 dir 방향으로 깐다. */
export function beltLine(engine: SimulationEngine, x0: number, y0: number, dir: Direction, len: number): void {
  const dx = [0, 1, 0, -1][dir]!;
  const dy = [-1, 0, 1, 0][dir]!;
  for (let i = 0; i < len; i++) {
    const r = engine.place('belt', x0 + dx * i, y0 + dy * i, dir);
    if (!r.ok) throw new Error(`belt placement failed at ${x0 + dx * i},${y0 + dy * i}: ${r.reason}`);
  }
}

/** 시계 방향 직사각형 벨트 루프. 생성된 타일 좌표를 순서대로 반환한다. */
export function beltLoop(engine: SimulationEngine, x0: number, y0: number, x1: number, y1: number): Array<[number, number]> {
  const tiles: Array<[number, number, Direction]> = [];
  for (let x = x0; x < x1; x++) tiles.push([x, y0, 1]);
  for (let y = y0; y < y1; y++) tiles.push([x1, y, 2]);
  for (let x = x1; x > x0; x--) tiles.push([x, y1, 3]);
  for (let y = y1; y > y0; y--) tiles.push([x0, y, 0]);
  for (const [x, y, d] of tiles) {
    const r = engine.place('belt', x, y, d);
    if (!r.ok) throw new Error(`loop placement failed at ${x},${y}: ${r.reason}`);
  }
  return tiles.map(([x, y]) => [x, y]);
}

export function itemAt(engine: SimulationEngine, x: number, y: number): ItemId | null {
  return engine.getBuildingAt(x, y)?.item ?? null;
}

/** 지정 벨트가 빌 때마다 아이템을 투입하며 count개를 공급한다. */
export function feed(engine: SimulationEngine, x: number, y: number, item: ItemId, count: number, maxTicks = 10000): number {
  let inserted = 0;
  for (let t = 0; t < maxTicks && inserted < count; t++) {
    if (engine.insertItem(x, y, item)) inserted++;
    engine.step();
  }
  return inserted;
}

function mustPlace(engine: SimulationEngine, kind: BuildingKind, x: number, y: number, dir: Direction): void {
  const r = engine.place(kind, x, y, dir);
  if (!r.ok) throw new Error(`${kind} placement failed at ${x},${y}: ${r.reason}`);
}

/**
 * y = HUB_Y 행에 동향 톱니바퀴 생산 라인을 구성한다.
 * 철 채굴기(10) → 벨트(11) → 용광로(12, 북쪽 석탄 채굴기가 직접 투입) → 벨트(13) → 조립기(14) → 벨트(15..30) → 허브(31)
 */
export function buildGearLine(engine: SimulationEngine): void {
  const y = HUB_Y;
  setResource(engine, 10, y, 'iron_ore');
  setResource(engine, 12, y - 1, 'coal');
  mustPlace(engine, 'miner', 10, y, 1);
  mustPlace(engine, 'belt', 11, y, 1);
  mustPlace(engine, 'furnace', 12, y, 1);
  mustPlace(engine, 'miner', 12, y - 1, 2);
  mustPlace(engine, 'belt', 13, y, 1);
  mustPlace(engine, 'assembler', 14, y, 1);
  beltLine(engine, 15, y, 1, 16);
}
