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

/**
 * 허브 둘레에 전기 채굴기 6기(수요 6×4 = 24)를 허브 방향으로 배치하고,
 * 전신주 2개와 석탄 채굴기가 직접 공급하는 발전기(기당 12)를 generators개 연결한다.
 * 발전기 1기 → 만족도 0.5, 2기 → 1.0. 자원 타일은 테스트 전용 강제 지정(세이브 불가).
 */
export function buildPoweredHubLine(engine: SimulationEngine, generators: 1 | 2): void {
  const miners: Array<[number, number, Direction]> = [
    [30, 31, 1],
    [30, 32, 1],
    [33, 31, 3],
    [33, 32, 3],
    [31, 30, 2],
    [32, 30, 2],
  ];
  for (const [x, y, d] of miners) {
    setResource(engine, x, y, 'iron_ore');
    mustPlace(engine, 'electric_miner', x, y, d);
  }
  mustPlace(engine, 'pole', 30, 30, 0);
  mustPlace(engine, 'pole', 33, 30, 0);
  for (let i = 0; i < generators; i++) {
    const y = 30 - i;
    setResource(engine, 27, y, 'coal');
    mustPlace(engine, 'miner', 27, y, 1);
    mustPlace(engine, 'generator', 28, y, 0);
  }
}

/** 강제 자원 지정 없이 실제 지형의 철광석 타일에 전기 채굴기 → 상자 + 전신주 + 발전기(석탄 5) 구성 */
export function buildRealTerrainPowered(engine: SimulationEngine): void {
  const { width, height } = engine.world;
  for (let y = 0; y + 1 < height; y++) {
    for (let x = 0; x + 1 < width; x++) {
      if (engine.resourceAt(x, y) !== 'iron_ore') continue;
      const free = [
        [x, y],
        [x + 1, y],
        [x, y + 1],
        [x + 1, y + 1],
      ].every(([tx, ty]) => engine.getBuildingAt(tx!, ty!) === null);
      if (!free) continue;
      mustPlace(engine, 'electric_miner', x, y, 1);
      mustPlace(engine, 'chest', x + 1, y, 1);
      mustPlace(engine, 'pole', x, y + 1, 0);
      mustPlace(engine, 'generator', x + 1, y + 1, 0);
      for (let i = 0; i < 5; i++) engine.insertItem(x + 1, y + 1, 'coal');
      return;
    }
  }
  throw new Error('iron tile not found');
}
