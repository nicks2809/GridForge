import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../src/sim/engine';
import { SAVE_SCHEMA_VERSION, migrateV1toV2, migrateV2toV3, migrateV3toV4, migrateV4toV5, migrateV5toV6 } from '../src/sim/save';
import { computeDepositCaps } from '../src/sim/deposits';
import { isGoalCompleted } from '../src/sim/goals';
import { beltLoop, buildRealTerrainPowered, newEngine } from './helpers';
// v1 코드(커밋 94dd540)로 실제 생성한 세이브(시드 2024, tick 613)
import v1Json from './fixtures/save-v1.json?raw';
// v2 코드(커밋 f4bc2bb)로 실제 생성한 세이브(시드 2025, tick 640: 생산 라인·전력·지하 벨트·분배기·상자)
import v2FixtureJson from './fixtures/save-v2.json?raw';
// v3 코드(커밋 4c1f568)로 실제 생성한 세이브(시드 3030, tick 600: 진행 모드·연구 진행·생산 라인·전력·지하 벨트·분배기·상자)
import v3FixtureJson from './fixtures/save-v3.json?raw';
// v4 코드(커밋 2b3c9f6)로 실제 생성한 세이브(시드 4040, tick 400: 진행 모드·신호선 10칸·센서·게이트·제어 벨트·드론 2기·채굴량·탐사 1회·물류 연구 진행 중)
import v4FixtureJson from './fixtures/save-v4.json?raw';
// v5 코드(커밋 a60940c)로 실제 생성한 세이브(시드 5050, rich 프리셋, tick 800: 진행 모드·연구 3종 완료 + 자동화 진행 중·목표 4종·신호선·센서·게이트·제어 벨트·드론 2기·채굴량·탐사 1회)
import v5FixtureJson from './fixtures/save-v5.json?raw';

/** v6에서 추가된 아이템을 0으로 보충한 재고(이전 버전 픽스처 비교용) */
const withV6Items = (inv: Record<string, number>) => ({ ...inv, advanced_circuit: 0, grid_core: 0 });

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
      ['스키마 버전 불일치', (d) => ({ ...d, schemaVersion: 99 })],
      ['음수 tick', (d) => ({ ...d, tick: -1 })],
      ['알 수 없는 건물 종류', (d) => ({ ...d, buildings: [...d.buildings, { ...d.buildings[0], id: 99, kind: 'laser' }], nextId: 100 })],
      ['맵 범위 초과', (d) => ({ ...d, buildings: [...d.buildings, { ...d.buildings[0], id: 2, kind: 'belt', x: 64, y: 0 }], nextId: 3 })],
      ['겹침 배치', (d) => ({ ...d, buildings: [...d.buildings, { ...d.buildings[0], id: 2, kind: 'belt', x: 31, y: 31 }], nextId: 3 })],
      ['허브 누락', (d) => ({ ...d, buildings: [] })],
      ['중복 id', (d) => ({ ...d, buildings: [...d.buildings, { ...d.buildings[0], kind: 'belt', x: 0, y: 0 }] })],
      ['알 수 없는 아이템', (d) => ({ ...d, buildings: [{ ...d.buildings[0], input: { plutonium: 1 } }] })],
      ['통계 버킷 길이 오류', (d) => ({ ...d, stats: { ...d.stats, buckets: { ...d.stats.buckets, gear: [1, 2] } } })],
      ['inputCursor 범위 초과', (d) => ({ ...d, buildings: [{ ...d.buildings[0], inputCursor: 4 }] })],
      ['inputCursor 누락(v2)', (d) => ({ ...d, buildings: [{ ...d.buildings[0], inputCursor: undefined }] })],
      ['음수 cooldown', (d) => ({ ...d, buildings: [...d.buildings, { ...d.buildings[0], id: 2, kind: 'belt', x: 0, y: 0, cooldown: -0.5 }], nextId: 3 })],
      ['신규 통계 항목 누락(v2)', (d) => ({ ...d, stats: { ...d.stats, delivered: { ...d.stats.delivered, circuit: undefined } } })],
      ['레시피-건물 계열 불일치', (d) => ({ ...d, buildings: [...d.buildings, { ...d.buildings[0], id: 2, kind: 'electric_assembler', x: 0, y: 0, recipe: 'smelt_iron' }], nextId: 3 })],
      ['자원 없는 전기 채굴기', (d) => ({ ...d, buildings: [...d.buildings, { ...d.buildings[0], id: 2, kind: 'electric_miner', x: 31, y: 29 }], nextId: 3 })],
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

  describe('v1 → v2 마이그레이션', () => {
    it('픽스처는 v1 형식이다(inputCursor·신규 아이템 통계 없음)', () => {
      const raw = JSON.parse(v1Json);
      expect(raw.schemaVersion).toBe(1);
      expect(raw.buildings.every((b: Record<string, unknown>) => !('inputCursor' in b))).toBe(true);
      expect('circuit' in raw.stats.delivered).toBe(false);
    });

    it('migrateV1toV2는 입력을 변경하지 않는 순수 함수다', () => {
      const raw = JSON.parse(v1Json);
      const before = JSON.stringify(raw);
      const migrated = migrateV1toV2(raw);
      expect(JSON.stringify(raw)).toBe(before);
      expect(migrated.schemaVersion).toBe(2);
      expect((migrated.buildings as Array<Record<string, unknown>>).every((b) => b.inputCursor === 0)).toBe(true);
      const stats = migrated.stats as { delivered: Record<string, number>; buckets: Record<string, number[]> };
      expect(stats.delivered.copper_cable).toBe(0);
      expect(stats.buckets.circuit).toHaveLength(60);
      expect(stats.delivered.iron_plate).toBe(raw.stats.delivered.iron_plate);
    });

    it('v1 세이브를 불러와 상태를 보존하고 현재 버전으로 재저장·재로드 후 동일하게 진행한다', () => {
      const raw = JSON.parse(v1Json);
      const r = SimulationEngine.fromJSON(v1Json);
      if (!r.ok) throw new Error(r.error);
      const e = r.engine;
      expect(e.tick).toBe(raw.tick);
      expect(e.world.buildingList.length).toBe(raw.buildings.length);
      expect(e.world.stats.delivered.iron_plate).toBe(raw.stats.delivered.iron_plate);
      const heldV1 = raw.buildings.reduce(
        (s: number, b: { item: string | null; input: Record<string, number>; output: Record<string, number> }) =>
          s + (b.item ? 1 : 0) + Object.values(b.input).reduce((a, n) => a + n, 0) + Object.values(b.output).reduce((a, n) => a + n, 0),
        0,
      );
      expect(e.countHeldItems()).toBe(heldV1);

      const curJson = JSON.stringify(e.serialize());
      expect(JSON.parse(curJson).schemaVersion).toBe(SAVE_SCHEMA_VERSION);
      const r2 = SimulationEngine.fromJSON(curJson);
      if (!r2.ok) throw new Error(r2.error);
      e.stepMany(1200);
      r2.engine.stepMany(1200);
      expect(JSON.stringify(r2.engine.serialize())).toBe(JSON.stringify(e.serialize()));
      // 기존 생산 라인이 계속 동작(톱니바퀴 생산)
      const gears = e.world.buildingList.reduce((s, b) => s + (b.item === 'gear' ? 1 : 0) + (b.output.gear ?? 0), 0);
      expect(gears).toBeGreaterThan(0);
    });

    it('손상된 v1 세이브는 마이그레이션 후에도 거부된다', () => {
      const raw = JSON.parse(v1Json);
      raw.buildings[1].kind = 'laser';
      expect(SimulationEngine.fromSnapshot(raw).ok).toBe(false);
    });
  });

  it('전력·지하 벨트·상자를 포함한 월드도 저장 후 동일하게 진행한다', () => {
    const a = newEngine(777);
    a.place('tunnel_in', 5, 5, 1);
    a.place('tunnel_out', 9, 5, 1);
    a.place('belt', 10, 5, 1);
    a.place('chest', 11, 5, 1);
    a.place('belt', 4, 5, 1);
    a.place('belt', 5, 4, 2); // 측면 합류(라운드로빈 커서 상태 포함)
    a.insertItem(4, 5, 'iron_plate');
    a.insertItem(5, 4, 'copper_plate');
    buildRealTerrainPowered(a);
    a.stepMany(321);
    const json = JSON.stringify(a.serialize());
    const r = SimulationEngine.fromJSON(json);
    if (!r.ok) throw new Error(r.error);
    expect(JSON.stringify(r.engine.serialize())).toBe(json);
    a.stepMany(900);
    r.engine.stepMany(900);
    expect(JSON.stringify(r.engine.serialize())).toBe(JSON.stringify(a.serialize()));
  });

  it('진행 모드(재고·연구 진행·10분 이력·idleTicks)도 저장 후 동일하게 진행한다', () => {
    const a = SimulationEngine.create(4242, { sandbox: false });
    buildRealTerrainLine(a);
    expect(a.startResearch('logistics').ok).toBe(true);
    a.stepMany(4321);
    const snap = a.serialize();
    expect(snap.schemaVersion).toBe(SAVE_SCHEMA_VERSION);
    expect(snap.sandbox).toBe(false);
    expect(snap.research.active).toBe('logistics');
    // 시작 재고(철판 150 - 건설 31)에서 철판 30, 톱니 12(전량) 투입
    expect(snap.research.progress.logistics).toEqual({ iron_plate: 30, gear: 12 });
    expect(snap.inventory.iron_plate).toBe(150 - 31 - 30);
    // 라인 끝 벨트가 막혀 설비가 장시간 비가동 → idleTicks 누적
    expect(snap.buildings.some((b) => b.idleTicks > 100)).toBe(true);
    const json = JSON.stringify(snap);
    const r = SimulationEngine.fromJSON(json);
    if (!r.ok) throw new Error(r.error);
    expect(JSON.stringify(r.engine.serialize())).toBe(json);
    a.stepMany(2000);
    r.engine.stepMany(2000);
    expect(JSON.stringify(r.engine.serialize())).toBe(JSON.stringify(a.serialize()));
  });

  describe('v2 → v3 마이그레이션', () => {
    it('픽스처는 v2 형식이다(idleTicks·재고·연구·10분 이력 없음)', () => {
      const raw = JSON.parse(v2FixtureJson);
      expect(raw.schemaVersion).toBe(2);
      expect(raw.buildings.every((b: Record<string, unknown>) => !('idleTicks' in b) && 'inputCursor' in b)).toBe(true);
      expect('inventory' in raw || 'research' in raw || 'sandbox' in raw || 'history' in raw.stats).toBe(false);
    });

    it('migrateV2toV3는 입력을 변경하지 않는 순수 함수다', () => {
      const raw = JSON.parse(v2FixtureJson);
      const before = JSON.stringify(raw);
      const m = migrateV2toV3(raw);
      expect(JSON.stringify(raw)).toBe(before);
      expect(m.schemaVersion).toBe(3);
      expect(m.sandbox).toBe(true);
      expect((m.buildings as Array<Record<string, unknown>>).every((b) => b.idleTicks === 0)).toBe(true);
      expect(m.inventory).toEqual(raw.stats.delivered);
      expect(m.inventory).not.toBe(raw.stats.delivered);
      const stats = m.stats as { history: Record<string, number[]>; historyIndex: number };
      expect(stats.history.circuit).toHaveLength(60);
      expect(stats.historyIndex).toBe(0);
      expect(m.research).toEqual({ active: null, progress: {}, completed: [] });
    });

    it('v2 세이브를 불러오면 샌드박스로 전 건물이 해금되고 재고 = 누적 납품량이다', () => {
      const raw = JSON.parse(v2FixtureJson);
      const r = SimulationEngine.fromJSON(v2FixtureJson);
      if (!r.ok) throw new Error(r.error);
      const e = r.engine;
      expect(e.tick).toBe(raw.tick);
      expect(e.world.buildingList.length).toBe(raw.buildings.length);
      expect(e.sandbox).toBe(true);
      expect(e.isUnlocked('electric_assembler')).toBe(true);
      expect(e.inventory.iron_plate).toBe(raw.stats.delivered.iron_plate);
      expect(e.world.research.completed).toEqual([]);
      const held = raw.buildings.reduce(
        (s: number, b: { item: string | null; input: Record<string, number>; output: Record<string, number> }) =>
          s + (b.item ? 1 : 0) + Object.values(b.input).reduce((a, n) => a + n, 0) + Object.values(b.output).reduce((a, n) => a + n, 0),
        0,
      );
      expect(e.countHeldItems()).toBe(held);
      // v3 재저장·재로드 후 동일 진행
      const json = JSON.stringify(e.serialize());
      const r2 = SimulationEngine.fromJSON(json);
      if (!r2.ok) throw new Error(r2.error);
      e.stepMany(1500);
      r2.engine.stepMany(1500);
      expect(JSON.stringify(r2.engine.serialize())).toBe(JSON.stringify(e.serialize()));
      expect(e.world.stats.delivered.iron_plate).toBeGreaterThan(raw.stats.delivered.iron_plate);
    });

    it('v2 세이브에서 샌드박스를 끄면 미해금 건물은 배치할 수 없다', () => {
      const r = SimulationEngine.fromJSON(v2FixtureJson);
      if (!r.ok) throw new Error(r.error);
      r.engine.setSandbox(false);
      expect(r.engine.isUnlocked('pole')).toBe(false);
      expect(r.engine.isUnlocked('belt')).toBe(true);
    });

    it('손상된 v2 세이브는 마이그레이션 후에도 거부된다', () => {
      const raw = JSON.parse(v2FixtureJson);
      raw.buildings[2].inputCursor = 9;
      expect(SimulationEngine.fromSnapshot(raw).ok).toBe(false);
    });
  });

  describe('v3 손상 데이터 거부', () => {
    const base = () => {
      const e = SimulationEngine.create(5, { sandbox: false });
      return JSON.parse(JSON.stringify(e.serialize()));
    };
    const cases: Array<[string, (d: any) => unknown]> = [
      ['inventory 누락', (d) => ({ ...d, inventory: undefined })],
      ['inventory 음수', (d) => ({ ...d, inventory: { ...d.inventory, gear: -1 } })],
      ['inventory 알 수 없는 아이템', (d) => ({ ...d, inventory: { ...d.inventory, gold: 1 } })],
      ['sandbox 타입 오류', (d) => ({ ...d, sandbox: 'yes' })],
      ['research 누락', (d) => ({ ...d, research: undefined })],
      ['알 수 없는 연구 완료', (d) => ({ ...d, research: { ...d.research, completed: ['warp'] } })],
      ['연구 완료 중복', (d) => ({ ...d, research: { ...d.research, completed: ['logistics', 'logistics'] } })],
      ['선행 미충족 완료', (d) => ({ ...d, research: { ...d.research, completed: ['electricity'] } })],
      ['선행 미충족 활성 연구', (d) => ({ ...d, research: { ...d.research, active: 'automation' } })],
      ['완료된 연구가 활성', (d) => ({ ...d, research: { ...d.research, completed: ['logistics'], active: 'logistics' } })],
      ['진행량 비용 초과', (d) => ({ ...d, research: { ...d.research, progress: { logistics: { gear: 999 } } } })],
      ['비용에 없는 아이템 진행', (d) => ({ ...d, research: { ...d.research, progress: { logistics: { coal: 1 } } } })],
      ['idleTicks 누락', (d) => ({ ...d, buildings: [{ ...d.buildings[0], idleTicks: undefined }] })],
      ['history 길이 오류', (d) => ({ ...d, stats: { ...d.stats, history: { ...d.stats.history, gear: [1] } } })],
      ['historyIndex 범위 초과', (d) => ({ ...d, stats: { ...d.stats, historyIndex: 60 } })],
    ];
    for (const [name, mutate] of cases) {
      it(name, () => {
        const r = SimulationEngine.fromSnapshot(mutate(base()));
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
      });
    }

    it('정상 v3 진행 상태(완료 + 부분 진행 + 활성)는 수락된다', () => {
      const d = base();
      d.research = { active: 'electricity', progress: { electricity: { gear: 3 } }, completed: ['electronics'] };
      const r = SimulationEngine.fromSnapshot(d);
      if (!r.ok) throw new Error(r.error);
      expect(r.engine.world.research.progress.electricity.gear).toBe(3);
      expect(r.engine.world.research.progress.logistics).toEqual({});
    });
  });

  describe('v3 → v4 마이그레이션', () => {
    it('픽스처는 v3 형식이다(신호·드론 설정·신호선·채굴량 없음)', () => {
      const raw = JSON.parse(v3FixtureJson);
      expect(raw.schemaVersion).toBe(3);
      expect(raw.sandbox).toBe(false);
      expect(raw.buildings.every((b: Record<string, unknown>) => !('control' in b) && !('filter' in b) && 'idleTicks' in b)).toBe(true);
      expect('wires' in raw || 'drones' in raw || 'mined' in raw || 'explorations' in raw).toBe(false);
    });

    it('migrateV3toV4는 입력을 변경하지 않는 순수 함수다', () => {
      const raw = JSON.parse(v3FixtureJson);
      const before = JSON.stringify(raw);
      const m = migrateV3toV4(raw);
      expect(JSON.stringify(raw)).toBe(before);
      expect(m.schemaVersion).toBe(4);
      const bs = m.buildings as Array<Record<string, unknown>>;
      expect(bs.every((b) => b.filter === null && b.amount === 0 && b.gateOp === 'and' && b.control === 0 && b.signal === 0)).toBe(true);
      expect([m.wires, m.drones, m.mined, m.explorations, m.nextDroneId]).toEqual([[], [], [], [], 1]);
    });

    it('v3 세이브를 불러와 진행 모드·재고·연구를 보존하고 현재 버전 재저장·재로드 후 동일하게 진행한다', () => {
      const raw = JSON.parse(v3FixtureJson);
      const r = SimulationEngine.fromJSON(v3FixtureJson);
      if (!r.ok) throw new Error(r.error);
      const e = r.engine;
      expect(e.tick).toBe(raw.tick);
      expect(e.world.buildingList.length).toBe(raw.buildings.length);
      expect(e.sandbox).toBe(false);
      expect(e.inventory).toEqual(withV6Items(raw.inventory));
      expect(e.world.research.active).toBe('electricity');
      expect(e.world.research.completed).toEqual(['logistics', 'electronics']);
      expect(e.isUnlocked('splitter')).toBe(true);
      expect(e.isUnlocked('belt_sensor')).toBe(false);
      const held = raw.buildings.reduce(
        (s: number, b: { item: string | null; input: Record<string, number>; output: Record<string, number> }) =>
          s + (b.item ? 1 : 0) + Object.values(b.input).reduce((a, n) => a + n, 0) + Object.values(b.output).reduce((a, n) => a + n, 0),
        0,
      );
      expect(e.countHeldItems()).toBe(held);
      const chestTotal = (eng: SimulationEngine) =>
        eng.world.buildingList.filter((b) => b.kind === 'chest').reduce((s, b) => s + Object.values(b.output).reduce((a, n) => a + (n ?? 0), 0), 0);
      const chestsBefore = chestTotal(e);
      const json = JSON.stringify(e.serialize());
      expect(JSON.parse(json).schemaVersion).toBe(SAVE_SCHEMA_VERSION);
      const r2 = SimulationEngine.fromJSON(json);
      if (!r2.ok) throw new Error(r2.error);
      e.stepMany(1500);
      r2.engine.stepMany(1500);
      expect(JSON.stringify(r2.engine.serialize())).toBe(JSON.stringify(e.serialize()));
      // 진행 모드이므로 채굴량이 누적되기 시작한다
      expect(e.serialize().mined.length).toBeGreaterThan(0);
      expect(chestTotal(e)).toBeGreaterThan(chestsBefore); // 채굴 라인 계속 동작
    });

    it('손상된 v3 세이브는 마이그레이션 후에도 거부된다', () => {
      const raw = JSON.parse(v3FixtureJson);
      raw.buildings[3].idleTicks = -1;
      expect(SimulationEngine.fromSnapshot(raw).ok).toBe(false);
    });
  });

  describe('v4 손상 데이터 거부', () => {
    const base = () => {
      const e = newEngine(21);
      e.place('drone_port', 5, 5, 0);
      e.place('logic_gate', 7, 5, 0);
      e.place('belt_sensor', 8, 5, 1);
      e.place('requester_chest', 9, 5, 1);
      e.placeWire(7, 6);
      e.placeWire(8, 6);
      return JSON.parse(JSON.stringify(e.serialize()));
    };
    const idx = (d: any, kind: string) => d.buildings.findIndex((b: any) => b.kind === kind);
    const withB = (d: any, kind: string, patch: Record<string, unknown>) => ({
      ...d,
      buildings: d.buildings.map((b: any, i: number) => (i === idx(d, kind) ? { ...b, ...patch } : b)),
    });
    const cases: Array<[string, (d: any) => unknown]> = [
      ['control 누락', (d) => withB(d, 'belt_sensor', { control: undefined })],
      ['control 범위 초과', (d) => withB(d, 'belt_sensor', { control: 3 })],
      ['제어 불가 건물의 control', (d) => withB(d, 'logic_gate', { control: 1 })],
      ['알 수 없는 gateOp', (d) => withB(d, 'logic_gate', { gateOp: 'xor' })],
      ['게이트 외 signal', (d) => withB(d, 'belt_sensor', { signal: 1 })],
      ['signal 범위 초과', (d) => withB(d, 'logic_gate', { signal: 2 })],
      ['필터 불가 건물의 filter', (d) => withB(d, 'logic_gate', { filter: 'gear' })],
      ['알 수 없는 filter', (d) => withB(d, 'belt_sensor', { filter: 'gold' })],
      ['요청 수량 상자 용량 초과', (d) => withB(d, 'requester_chest', { amount: 49 })],
      ['수량 설정 불가 건물의 amount', (d) => withB(d, 'belt_sensor', { amount: 1 })],
      ['wires 범위 밖', (d) => ({ ...d, wires: [64 * 64] })],
      ['wires 정렬/중복 오류', (d) => ({ ...d, wires: [d.wires[1], d.wires[0]] })],
      ['drones 누락', (d) => ({ ...d, drones: undefined })],
      ['드론 소속 포트 없음', (d) => ({ ...d, drones: d.drones.map((x: any) => ({ ...x, port: d.buildings[idx(d, 'logic_gate')].id })) })],
      ['드론 id 중복', (d) => ({ ...d, drones: [d.drones[0], d.drones[0]] })],
      ['드론 id ≥ nextDroneId', (d) => ({ ...d, nextDroneId: 1 })],
      ['드론 단계-화물 불일치', (d) => ({ ...d, drones: [{ ...d.drones[0], phase: 2 }, d.drones[1]] })],
      ['비가동 드론의 잔여 src', (d) => ({ ...d, drones: [{ ...d.drones[0], src: 1 }, d.drones[1]] })],
      ['드론 에너지 초과', (d) => ({ ...d, drones: [{ ...d.drones[0], energy: 601 }, d.drones[1]] })],
      ['드론 좌표 범위 밖', (d) => ({ ...d, drones: [{ ...d.drones[0], x: -1 }, d.drones[1]] })],
      ['explorations 타입 오류', (d) => ({ ...d, explorations: {} })],
      ['탐사 반경 범위 밖', (d) => ({ ...d, explorations: [{ resource: 'coal', x: 3, y: 3, radius: 50 }] })],
    ];
    for (const [name, mutate] of cases) {
      it(name, () => {
        const r = SimulationEngine.fromSnapshot(mutate(base()));
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
      });
    }

    it('정상 v4(신호선·드론·설정 포함)는 수락되고 재저장 결과가 같다', () => {
      const d = base();
      const r = SimulationEngine.fromSnapshot(d);
      if (!r.ok) throw new Error(r.error);
      expect(JSON.parse(JSON.stringify(r.engine.serialize()))).toEqual(d);
      expect(r.engine.world.drones).toHaveLength(2);
      expect(r.engine.hasWire(7, 6)).toBe(true);
    });
  });

  describe('v4 → v5 마이그레이션', () => {
    it('픽스처는 v4 형식이다(프리셋·목표·드론 하역 카운터 없음)', () => {
      const raw = JSON.parse(v4FixtureJson);
      expect(raw.schemaVersion).toBe(4);
      expect(['preset', 'goals', 'droneDeliveries'].some((k) => k in raw)).toBe(false);
      expect(raw.sandbox).toBe(false);
      expect(raw.wires).toHaveLength(10);
      expect(raw.drones).toHaveLength(2);
      expect(raw.mined.length).toBeGreaterThan(0);
      expect(raw.explorations).toHaveLength(1);
    });

    it('migrateV4toV5는 입력을 변경하지 않는 순수 함수다', () => {
      const raw = JSON.parse(v4FixtureJson);
      const before = JSON.stringify(raw);
      const m = migrateV4toV5(raw);
      expect(JSON.stringify(raw)).toBe(before);
      expect(m.schemaVersion).toBe(5);
      expect([m.preset, m.goals, m.droneDeliveries]).toEqual(['standard', { completed: [] }, 0]);
      expect(m.buildings).toBe(raw.buildings); // 건물 필드 변경 없음
    });

    it('v4 세이브를 불러와 신호·드론·매장량·연구를 보존하고 현재 버전 재저장·재로드 후 동일하게 진행한다', () => {
      const raw = JSON.parse(v4FixtureJson);
      const r = SimulationEngine.fromJSON(v4FixtureJson);
      if (!r.ok) throw new Error(r.error);
      const e = r.engine;
      expect(e.tick).toBe(400);
      expect(e.preset).toBe('standard');
      expect(e.sandbox).toBe(false);
      expect(e.inventory).toEqual(withV6Items(raw.inventory));
      expect(e.world.research.active).toBe('logistics');
      expect(e.world.buildingList).toHaveLength(raw.buildings.length);
      // 표준 프리셋 = v4 매장 용량과 동일
      expect(Array.from(e.world.depositCap)).toEqual(Array.from(computeDepositCaps(raw.seed, raw.width, raw.height)));
      const snap = e.serialize();
      expect(snap.mined).toEqual(raw.mined);
      expect(snap.wires).toEqual(raw.wires);
      expect(snap.drones).toEqual(raw.drones);
      expect(snap.explorations).toEqual(raw.explorations);
      expect(snap.buildings).toEqual(raw.buildings);
      expect(e.getBuildingAt(21, 20)!.filter).toBe('iron_ore');
      expect([e.getBuildingAt(22, 22)!.gateOp, e.getBuildingAt(22, 22)!.amount]).toEqual(['or', 3]);
      expect(e.getBuildingAt(23, 20)!.control).toBe(2);
      expect(snap.goals.completed).toEqual([]);

      const json = JSON.stringify(snap);
      expect(JSON.parse(json).schemaVersion).toBe(SAVE_SCHEMA_VERSION);
      const r2 = SimulationEngine.fromJSON(json);
      if (!r2.ok) throw new Error(r2.error);
      e.stepMany(1500);
      r2.engine.stepMany(1500);
      expect(JSON.stringify(r2.engine.serialize())).toBe(JSON.stringify(e.serialize()));
      // 목표는 조건 기반 소급 달성: 탐사 1회 → 첫 평가 tick(400)에 '탐사가' 달성
      expect(isGoalCompleted(e.world, 'explorer')).toBe(true);
      expect(e.world.goals.completed.find(([id]) => id === 'explorer')![1]).toBe(400);
    });

    it('손상된 v4 세이브는 마이그레이션 후에도 거부된다', () => {
      const raw = JSON.parse(v4FixtureJson);
      raw.wires = [raw.wires[1], raw.wires[0]];
      expect(SimulationEngine.fromSnapshot(raw).ok).toBe(false);
    });
  });

  describe('v5 손상 데이터 거부', () => {
    const base = () => {
      const e = newEngine(21);
      e.place('chest', 9, 5, 1);
      e.place('chest_sensor', 8, 5, 1);
      e.configure(8, 5, { filter: 'gear' });
      e.placeWire(8, 5);
      e.stepMany(40);
      e.world.goals.completed.push(['explorer', 10], ['first_plates', 20]);
      e.world.droneDeliveries = 3;
      return JSON.parse(JSON.stringify(e.serialize()));
    };
    const sensor = (d: any) => d.buildings.findIndex((b: any) => b.kind === 'chest_sensor');
    const withSensor = (d: any, patch: Record<string, unknown>) => ({
      ...d,
      buildings: d.buildings.map((b: any, i: number) => (i === sensor(d) ? { ...b, ...patch } : b)),
    });
    const cases: Array<[string, (d: any) => unknown]> = [
      ['알 수 없는 preset', (d) => ({ ...d, preset: 'volcanic' })],
      ['preset 누락', (d) => ({ ...d, preset: undefined })],
      ['goals 누락', (d) => ({ ...d, goals: undefined })],
      ['goals.completed 배열 아님', (d) => ({ ...d, goals: { completed: {} } })],
      ['알 수 없는 목표', (d) => ({ ...d, goals: { completed: [['moon_base', 1]] } })],
      ['목표 중복', (d) => ({ ...d, goals: { completed: [['explorer', 1], ['explorer', 2]] } })],
      ['목표 tick > 현재 tick', (d) => ({ ...d, goals: { completed: [['explorer', 41]] } })],
      ['목표 tick 감소', (d) => ({ ...d, goals: { completed: [['explorer', 20], ['first_plates', 10]] } })],
      ['목표 형식 오류', (d) => ({ ...d, goals: { completed: [['explorer']] } })],
      ['droneDeliveries 음수', (d) => ({ ...d, droneDeliveries: -1 })],
      ['droneDeliveries 누락', (d) => ({ ...d, droneDeliveries: undefined })],
      ['재고 센서 amount', (d) => withSensor(d, { amount: 1 })],
      ['재고 센서 control', (d) => withSensor(d, { control: 1 })],
      ['재고 센서 알 수 없는 filter', (d) => withSensor(d, { filter: 'gold' })],
    ];
    for (const [name, mutate] of cases) {
      it(name, () => {
        const r = SimulationEngine.fromSnapshot(mutate(base()));
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
      });
    }

    it('정상 v5(프리셋·목표·재고 센서 필터 포함)는 수락되고 재저장 결과가 같다', () => {
      const d = base();
      const r = SimulationEngine.fromSnapshot(d);
      if (!r.ok) throw new Error(r.error);
      expect(JSON.parse(JSON.stringify(r.engine.serialize()))).toEqual(d);
      expect(r.engine.getBuildingAt(8, 5)!.filter).toBe('gear');
      expect(r.engine.world.droneDeliveries).toBe(3);
    });

    it('프리셋은 저장 후 동일한 지형·매장 용량으로 복원된다', () => {
      for (const preset of ['rich', 'sparse'] as const) {
        const a = SimulationEngine.create(31337, { preset, sandbox: false });
        const r = SimulationEngine.fromJSON(JSON.stringify(a.serialize()));
        if (!r.ok) throw new Error(r.error);
        expect(r.engine.preset).toBe(preset);
        expect(Array.from(r.engine.world.resources)).toEqual(Array.from(a.world.resources));
        expect(Array.from(r.engine.world.depositCap)).toEqual(Array.from(a.world.depositCap));
      }
    });
  });

  describe('v5 → v6 마이그레이션', () => {
    it('픽스처는 v5 형식이다(v6 아이템 통계·재고 없음, 진행 상태 풍부)', () => {
      const raw = JSON.parse(v5FixtureJson);
      expect(raw.schemaVersion).toBe(5);
      expect(raw.preset).toBe('rich');
      expect(raw.sandbox).toBe(false);
      for (const id of ['advanced_circuit', 'grid_core']) {
        expect(id in raw.inventory).toBe(false);
        expect(id in raw.stats.delivered).toBe(false);
        expect(id in raw.stats.buckets).toBe(false);
        expect(id in raw.stats.history).toBe(false);
      }
      expect(raw.goals.completed.length).toBeGreaterThan(0);
      expect(raw.drones).toHaveLength(2);
      expect(raw.wires.length).toBeGreaterThan(0);
      expect(raw.mined.length).toBeGreaterThan(0);
      expect(raw.explorations).toHaveLength(1);
      expect(raw.research.active).toBe('automation');
    });

    it('migrateV5toV6는 입력을 변경하지 않는 순수 함수이며 신규 아이템만 0으로 보충한다', () => {
      const raw = JSON.parse(v5FixtureJson);
      const before = JSON.stringify(raw);
      const m = migrateV5toV6(raw) as any;
      expect(JSON.stringify(raw)).toBe(before);
      expect(m.schemaVersion).toBe(6);
      expect(m.buildings).toBe(raw.buildings); // 건물 필드 변경 없음
      expect(m.inventory).toEqual(withV6Items(raw.inventory));
      expect(m.stats.delivered.advanced_circuit).toBe(0);
      expect(m.stats.buckets.grid_core).toEqual(new Array(60).fill(0));
      expect(m.stats.history.advanced_circuit).toEqual(new Array(60).fill(0));
      expect(m.stats.delivered.iron_plate).toBe(raw.stats.delivered.iron_plate);
      // 멱등: 이미 있는 항목은 덮어쓰지 않는다
      const again = migrateV5toV6({ ...m, schemaVersion: 5, inventory: { ...m.inventory, grid_core: 7 } }) as any;
      expect(again.inventory.grid_core).toBe(7);
    });

    it('v5 세이브를 불러와 전체 상태를 보존하고 v6 재저장·재로드 후 동일하게 진행한다', () => {
      const raw = JSON.parse(v5FixtureJson);
      const r = SimulationEngine.fromJSON(v5FixtureJson);
      if (!r.ok) throw new Error(r.error);
      const e = r.engine;
      expect(e.tick).toBe(raw.tick);
      expect(e.preset).toBe('rich');
      expect(e.sandbox).toBe(false);
      expect(e.inventory).toEqual(withV6Items(raw.inventory));
      const snap = e.serialize();
      expect(snap.schemaVersion).toBe(6);
      expect(snap.buildings).toEqual(raw.buildings);
      expect(snap.wires).toEqual(raw.wires);
      expect(snap.drones).toEqual(raw.drones);
      expect(snap.mined).toEqual(raw.mined);
      expect(snap.explorations).toEqual(raw.explorations);
      expect(snap.goals).toEqual(raw.goals);
      expect(snap.research).toEqual({ ...raw.research, progress: { ...raw.research.progress, fast_logistics: {}, advanced_assembly: {}, core_project: {} } });
      expect(snap.droneDeliveries).toBe(raw.droneDeliveries);
      expect(e.world.research.active).toBe('automation');
      // v5 시절 연구 상태로는 7주차 건물이 잠겨 있다
      expect(e.isUnlocked('fast_belt')).toBe(false);
      expect(e.isUnlocked('advanced_assembler')).toBe(false);

      const json = JSON.stringify(snap);
      const r2 = SimulationEngine.fromJSON(json);
      if (!r2.ok) throw new Error(r2.error);
      expect(JSON.stringify(r2.engine.serialize())).toBe(json);
      e.stepMany(1500);
      r2.engine.stepMany(1500);
      expect(JSON.stringify(r2.engine.serialize())).toBe(JSON.stringify(e.serialize()));
      expect(e.world.droneDeliveries).toBeGreaterThanOrEqual(raw.droneDeliveries);
    });

    it('손상된 v5 세이브는 마이그레이션 후에도 거부된다', () => {
      const raw = JSON.parse(v5FixtureJson);
      raw.goals.completed.push(['moon_base', 1]);
      expect(SimulationEngine.fromSnapshot(raw).ok).toBe(false);
    });
  });

  describe('v6 손상 데이터 거부', () => {
    const base = () => {
      const e = newEngine(61);
      e.place('filter_splitter', 5, 5, 1);
      e.configure(5, 5, { filter: 'gear' });
      e.place('fast_belt', 4, 5, 1);
      e.place('advanced_assembler', 10, 10, 2);
      e.setRecipe(10, 10, 'grid_core');
      e.stepMany(20);
      return JSON.parse(JSON.stringify(e.serialize()));
    };
    const idx = (d: any, kind: string) => d.buildings.findIndex((b: any) => b.kind === kind);
    const patch = (d: any, kind: string, p: Record<string, unknown>) => ({
      ...d,
      buildings: d.buildings.map((b: any, i: number) => (i === idx(d, kind) ? { ...b, ...p } : b)),
    });
    const cases: Array<[string, (d: any) => unknown]> = [
      ['v6 아이템 재고 누락', (d) => ({ ...d, inventory: { ...d.inventory, grid_core: undefined } })],
      ['v6 아이템 통계 누락', (d) => ({ ...d, stats: { ...d.stats, delivered: { ...d.stats.delivered, advanced_circuit: undefined } } })],
      ['필터 분배기 알 수 없는 filter', (d) => patch(d, 'filter_splitter', { filter: 'gold' })],
      ['필터 분배기 amount', (d) => patch(d, 'filter_splitter', { amount: 3 })],
      ['고급 조립기 용광로 레시피', (d) => patch(d, 'advanced_assembler', { recipe: 'smelt_iron' })],
      ['조립기 고급 레시피', (d) => ({ ...d, buildings: [...d.buildings, { ...d.buildings[0], id: d.nextId, kind: 'assembler', x: 0, y: 0, recipe: 'advanced_circuit' }], nextId: d.nextId + 1 })],
      ['2×2 맵 범위 초과', (d) => patch(d, 'advanced_assembler', { x: 63, y: 10 })],
      ['2×2 겹침', (d) => ({ ...d, buildings: [...d.buildings, { ...d.buildings[0], id: d.nextId, kind: 'belt', x: 11, y: 11 }], nextId: d.nextId + 1 })],
    ];
    for (const [name, mutate] of cases) {
      it(name, () => {
        const r = SimulationEngine.fromSnapshot(mutate(base()));
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
      });
    }

    it('정상 v6(필터 분배기·고속 벨트·2×2 고급 조립기 포함)는 수락되고 재저장 결과가 같다', () => {
      const d = base();
      expect(d.schemaVersion).toBe(6);
      const r = SimulationEngine.fromSnapshot(d);
      if (!r.ok) throw new Error(r.error);
      expect(JSON.parse(JSON.stringify(r.engine.serialize()))).toEqual(d);
      expect(r.engine.getBuildingAt(11, 11)!.kind).toBe('advanced_assembler');
      expect(r.engine.getBuildingAt(11, 11)!.recipe).toBe('grid_core');
      expect(r.engine.getBuildingAt(5, 5)!.filter).toBe('gear');
    });
  });
});
