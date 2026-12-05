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

/**
 * 128×128 헤드리스 월드에 1만 건물 이상을 배치한다(자원 타일은 테스트 전용 지정).
 * 3행 단위 띠 4종을 순환: A 전력(전기 채굴기 → 벨트 → 상자, 전신주·발전기) / B 제련(채굴기 → 용광로 → 벨트 → 상자)
 * C 신호(채굴기 → 센서 섞인 벨트, 신호선·게이트로 벨트 on/off) / D 드론(공급·요청 상자 + 포트, 전신주·발전기)
 */
export function buildTenThousand(seed: number): SimulationEngine {
  const e = SimulationEngine.create(seed, { width: 128, height: 128 });
  const W = 128;
  const must = (kind: Parameters<SimulationEngine['place']>[0], x: number, y: number, dir: 0 | 1 | 2 | 3) => {
    if (e.getBuildingAt(x, y)) return;
    const r = e.place(kind, x, y, dir);
    if (!r.ok) throw new Error(`${kind} @${x},${y}: ${r.reason}`);
  };
  const free = (x: number, y: number) => e.getBuildingAt(x, y) === null;
  let band = 0;
  for (let y = 1; y + 2 < W - 1; y += 3, band++) {
    const type = band % 4;
    const x0 = 1;
    const x1 = W - 2; // 마지막 열은 상자
    const hubRows = y + 2 >= 60 && y <= 66; // 허브(63..64) 행 회피
    for (let x = x0; x < x1; x++) {
      if (hubRows && x >= 58 && x <= 69) continue;
      if (type === 0) {
        setResource(e, x, y, 'copper_ore');
        must('electric_miner', x, y, 2);
        must('belt', x, y + 1, 1);
        if (x % 4 === 1) must('pole', x, y + 2, 0);
        else if (x % 16 === 3) {
          must('generator', x, y + 2, 0);
          for (let i = 0; i < 5; i++) e.insertItem(x, y + 2, 'coal');
        }
      } else if (type === 1) {
        setResource(e, x, y, 'iron_ore');
        must('miner', x, y, 2);
        must('furnace', x, y + 1, 2);
        for (let i = 0; i < 5; i++) e.insertItem(x, y + 1, 'coal');
        must('belt', x, y + 2, 1);
      } else if (type === 2) {
        setResource(e, x, y, 'coal');
        must('miner', x, y, 2);
        must(x % 8 === 0 ? 'belt_sensor' : 'belt', x, y + 1, 1);
        e.placeWire(x, y + 1);
        e.placeWire(x, y + 2);
        if (x % 16 === 8) {
          must('logic_gate', x, y + 2, 2);
          e.configure(x, y + 2, { gateOp: 'lt', amount: 2 });
        }
        if (x % 8 === 4) e.configure(x, y + 1, { control: 2 });
      } else {
        const m = x % 6;
        if (m === 0) {
          must('provider_chest', x, y, 0);
          for (let i = 0; i < 48; i++) e.insertItem(x, y, 'iron_plate');
        } else if (m === 3) {
          must('requester_chest', x, y, 2);
          e.configure(x, y, { filter: 'iron_plate', amount: 24 });
        } else if (m === 1 || m === 4) {
          if (free(x, y + 1)) must('belt', x, y + 1, 1);
        } else if (x % 12 === 2) {
          must('drone_port', x, y, 0);
        } else {
          must('chest', x, y, 0);
        }
        if (x % 4 === 1) must('pole', x, y + 2, 0);
        else if (x % 16 === 3) {
          must('generator', x, y + 2, 0);
          for (let i = 0; i < 5; i++) e.insertItem(x, y + 2, 'coal');
        } else if (free(x, y + 2)) must('belt', x, y + 2, 1);
      }
    }
    // 띠 끝 상자(벨트 종단)
    for (let dy = 0; dy < 3; dy++) if (free(x1, y + dy)) must('chest', x1, y + dy, 1);
  }
  return e;
}
