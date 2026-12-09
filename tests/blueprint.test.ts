import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../src/sim/engine';
import {
  BLUEPRINT_MAX_ENTRIES,
  blueprintCost,
  captureBlueprint,
  parseBlueprint,
  planPaste,
  rotateBlueprint,
  serializeBlueprint,
} from '../src/sim/blueprint';
import type { Blueprint } from '../src/sim/blueprint';
import { CommandHistory } from '../src/sim/history';
import { BUILD_COSTS } from '../src/sim/registry';

function sample(e: SimulationEngine): Blueprint {
  // 2×3 비대칭 패턴: (0,0) 벨트 동, (1,0) 조립기(회로), (0,2) 전신주
  e.place('belt', 5, 5, 1);
  e.place('assembler', 6, 5, 2);
  e.setRecipe(6, 5, 'circuit');
  e.place('pole', 5, 7, 0);
  const bp = captureBlueprint(e.world, 4, 4, 8, 8);
  if (!bp) throw new Error('capture failed');
  return bp;
}

describe('blueprint (청사진)', () => {
  it('영역 캡처: 경계 상자로 잘라내고 레시피를 보존하며 허브는 제외한다', () => {
    const e = SimulationEngine.create(1);
    const bp = sample(e);
    expect([bp.width, bp.height]).toEqual([2, 3]);
    expect(bp.entries).toEqual([
      { kind: 'belt', dx: 0, dy: 0, dir: 1, recipe: null, config: { control: 0 } },
      { kind: 'assembler', dx: 1, dy: 0, dir: 2, recipe: 'circuit', config: { control: 0 } },
      { kind: 'pole', dx: 0, dy: 2, dir: 0, recipe: null, config: {} },
    ]);
    expect(bp.wires).toEqual([]);
    expect(captureBlueprint(e.world, 30, 30, 33, 33)).toBeNull(); // 허브만 있는 영역
    expect(captureBlueprint(e.world, 8, 8, 4, 4)).toEqual(bp); // 모서리 순서 무관
  });

  it('회전: 좌표·방향을 함께 시계 방향 90° 변환하고 4회 회전 시 원본과 같다', () => {
    const e = SimulationEngine.create(1);
    const bp = sample(e);
    const r = rotateBlueprint(bp);
    expect([r.width, r.height]).toEqual([3, 2]);
    // (dx,dy) → (h-1-dy, dx), h = 3
    expect(r.entries).toEqual([
      { kind: 'pole', dx: 0, dy: 0, dir: 0, recipe: null, config: {} }, // 회전 불가 건물은 방향 유지
      { kind: 'belt', dx: 2, dy: 0, dir: 2, recipe: null, config: { control: 0 } },
      { kind: 'assembler', dx: 2, dy: 1, dir: 3, recipe: 'circuit', config: { control: 0 } },
    ]);
    expect(rotateBlueprint(rotateBlueprint(rotateBlueprint(r)))).toEqual(bp);
  });

  it('JSON 문자열 직렬화/파싱 왕복이 동일하다', () => {
    const e = SimulationEngine.create(1);
    const bp = sample(e);
    const text = serializeBlueprint(bp);
    expect(JSON.parse(text).format).toBe('gridforge-blueprint');
    expect(JSON.parse(text).version).toBe(2);
    const r = parseBlueprint(`  ${text}\n`);
    if (!r.ok) throw new Error(r.error);
    expect(r.blueprint).toEqual(bp);
  });

  describe('손상 문자열 거부', () => {
    const valid = () => JSON.parse(serializeBlueprint(sample(SimulationEngine.create(1))));
    const cases: Array<[string, () => string]> = [
      ['JSON 아님', () => '{oops'],
      ['배열', () => '[]'],
      ['형식 불일치', () => JSON.stringify({ ...valid(), format: 'other' })],
      ['버전 불일치', () => JSON.stringify({ ...valid(), version: 3 })],
      ['크기 0', () => JSON.stringify({ ...valid(), width: 0 })],
      ['크기 상한 초과', () => JSON.stringify({ ...valid(), height: 65 })],
      ['빈 엔트리(신호선도 없음)', () => JSON.stringify({ ...valid(), entries: [] })],
      ['좌표 범위 초과', () => JSON.stringify({ ...valid(), entries: [['belt', 2, 0, 1, null, null]] })],
      ['허브 포함', () => JSON.stringify({ ...valid(), entries: [['hub', 0, 0, 0, null, null]] })],
      ['알 수 없는 종류', () => JSON.stringify({ ...valid(), entries: [['laser', 0, 0, 0, null, null]] })],
      ['잘못된 방향', () => JSON.stringify({ ...valid(), entries: [['belt', 0, 0, 7, null, null]] })],
      ['레시피-설비 불일치', () => JSON.stringify({ ...valid(), entries: [['furnace', 0, 0, 0, 'gear', null]] })],
      ['비설비 레시피', () => JSON.stringify({ ...valid(), entries: [['belt', 0, 0, 0, 'gear', null]] })],
      ['같은 칸 중복', () => JSON.stringify({ ...valid(), entries: [['belt', 0, 0, 0, null, null], ['chest', 0, 0, 0, null, null]] })],
      ['튜플 길이 오류', () => JSON.stringify({ ...valid(), entries: [['belt', 0, 0]] })],
      ['v2에 5-튜플', () => JSON.stringify({ ...valid(), entries: [['belt', 0, 0, 0, null]] })],
      ['v1에 6-튜플', () => JSON.stringify({ ...valid(), version: 1, wires: undefined, entries: [['belt', 0, 0, 0, null, null]] })],
      ['설정: 벨트에 게이트 연산', () => JSON.stringify({ ...valid(), entries: [['belt', 0, 0, 0, null, { gateOp: 'and' }]] })],
      ['설정: 게이트 상수 범위 초과', () => JSON.stringify({ ...valid(), entries: [['logic_gate', 0, 0, 0, null, { amount: 10000 }]] })],
      ['설정: 알 수 없는 키', () => JSON.stringify({ ...valid(), entries: [['belt', 0, 0, 0, null, { speed: 2 }]] })],
      ['설정: 알 수 없는 필터 아이템', () => JSON.stringify({ ...valid(), entries: [['belt_sensor', 0, 0, 0, null, { filter: 'gold' }]] })],
      ['설정: 배열', () => JSON.stringify({ ...valid(), entries: [['belt', 0, 0, 0, null, [1]]] })],
      ['신호선 배열 아님', () => JSON.stringify({ ...valid(), wires: 'x' })],
      ['신호선 누락(v2)', () => JSON.stringify({ ...valid(), wires: undefined })],
      ['신호선 좌표 범위 초과', () => JSON.stringify({ ...valid(), wires: [[5, 0]] })],
      ['신호선 중복', () => JSON.stringify({ ...valid(), wires: [[0, 1], [0, 1]] })],
      ['신호선 형식 오류', () => JSON.stringify({ ...valid(), wires: [[0]] })],
      [
        '엔트리 상한 초과',
        () =>
          JSON.stringify({
            ...valid(),
            width: 64,
            height: 64,
            entries: Array.from({ length: BLUEPRINT_MAX_ENTRIES + 1 }, (_, i) => ['belt', i % 64, Math.floor(i / 64) % 64, 0, null, null]),
          }),
      ],
    ];
    for (const [name, make] of cases) {
      it(name, () => {
        const r = parseBlueprint(make());
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
      });
    }
  });

  it('붙여넣기는 all-or-nothing: 한 칸이라도 막히면 아무것도 배치하지 않는다', () => {
    const e = SimulationEngine.create(1);
    const bp = sample(e);
    e.place('chest', 21, 20, 1); // 조립기 자리 점유
    const h = new CommandHistory(e);
    const before = e.world.buildingList.length;
    const r = h.pasteBlueprint(bp, 20, 20);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('(21, 20)');
    expect(e.world.buildingList.length).toBe(before);
    // 맵 밖
    const out = planPaste(e, bp, 63, 0);
    expect(out.ok).toBe(false);
    // 벨트 위 벨트는 허용(방향 교체)
    e.place('belt', 40, 40, 3);
    expect(h.pasteBlueprint(bp, 40, 40).ok).toBe(true);
    expect(e.getBuildingAt(40, 40)?.dir).toBe(1);
  });

  it('진행 모드: 미해금 건물·레시피, 재고 부족을 사전에 거부하고 성공 시 총비용을 차감한다', () => {
    const e = SimulationEngine.create(1, { sandbox: false });
    const bp: Blueprint = {
      width: 3,
      height: 1,
      entries: [
        { kind: 'belt', dx: 0, dy: 0, dir: 1, recipe: null, config: {} },
        { kind: 'assembler', dx: 1, dy: 0, dir: 1, recipe: null, config: {} },
        { kind: 'belt', dx: 2, dy: 0, dir: 1, recipe: null, config: {} },
      ],
      wires: [],
    };
    const cost = blueprintCost(bp);
    expect(cost).toEqual({ iron_plate: 2 + BUILD_COSTS.assembler.iron_plate! });
    const iron = e.inventory.iron_plate;
    const h = new CommandHistory(e);
    expect(h.pasteBlueprint(bp, 5, 5).ok).toBe(true);
    expect(e.inventory.iron_plate).toBe(iron - cost.iron_plate!);

    const locked: Blueprint = { width: 1, height: 1, entries: [{ kind: 'splitter', dx: 0, dy: 0, dir: 1, recipe: null, config: {} }], wires: [] };
    const r1 = planPaste(e, locked, 10, 10);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.reason).toContain('연구 필요');

    const lockedRecipe: Blueprint = {
      width: 1,
      height: 1,
      entries: [{ kind: 'assembler', dx: 0, dy: 0, dir: 1, recipe: 'circuit', config: {} }],
      wires: [],
    };
    const r2 = planPaste(e, lockedRecipe, 10, 10);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.reason).toContain('전자공학');

    e.world.inventory.iron_plate = 3;
    const r3 = planPaste(e, bp, 10, 10);
    expect(r3.ok).toBe(false);
    if (!r3.ok) expect(r3.reason).toContain('재고 부족');
    expect(e.getBuildingAt(10, 10)).toBeNull();
  });

  it('회전한 지하 벨트 청사진을 붙여넣어도 페어링되어 아이템이 통과한다', () => {
    const e = SimulationEngine.create(1);
    e.place('belt', 2, 2, 1);
    e.place('tunnel_in', 3, 2, 1);
    e.place('tunnel_out', 6, 2, 1);
    e.place('belt', 7, 2, 1);
    e.place('chest', 8, 2, 1);
    const bp = rotateBlueprint(captureBlueprint(e.world, 2, 2, 8, 2)!); // 남향 세로 배치
    expect([bp.width, bp.height]).toEqual([1, 7]);
    const h = new CommandHistory(e);
    expect(h.pasteBlueprint(bp, 20, 10).ok).toBe(true);
    const tin = e.getBuildingAt(20, 11)!;
    expect(tin.kind).toBe('tunnel_in');
    expect(tin.dir).toBe(2);
    expect(e.tunnelPartnerOf(tin)).toBe(e.getBuildingAt(20, 14));
    e.insertItem(20, 10, 'gear');
    e.stepMany(80);
    expect(e.getBuildingAt(20, 16)!.output.gear).toBe(1);
  });
});

/** 신호 모듈: 센서(필터 철판) → 신호선 → 게이트(gt, K=0) 좌측 입력, 게이트 정면 신호선 → 제어 벨트 */
function signalModule(e: SimulationEngine): void {
  e.place('belt_sensor', 10, 10, 1);
  e.configure(10, 10, { filter: 'iron_plate' });
  e.place('logic_gate', 12, 11, 0); // 북향: 좌 = 서(11,11), 우 = 동(13,11), 정면 = 북(12,10)
  e.configure(12, 11, { gateOp: 'gt', amount: 0 });
  e.place('belt', 12, 9, 1);
  e.configure(12, 9, { control: 2 });
  e.place('assembler', 13, 12, 1);
  e.setRecipe(13, 12, 'copper_cable');
  for (const [x, y] of [
    [10, 10],
    [10, 11],
    [11, 11],
    [12, 10],
    [12, 9],
  ] as const)
    e.placeWire(x, y);
}

describe('청사진 v2 (신호선·건물 설정)', () => {
  it('캡처는 영역 내 신호선과 건물 설정을 포함하고 경계 상자는 합집합이다', () => {
    const e = SimulationEngine.create(1);
    signalModule(e);
    e.placeWire(14, 13); // 건물 없는 신호선 칸이 경계를 넓힌다
    const bp = captureBlueprint(e.world, 9, 8, 15, 14)!;
    expect([bp.width, bp.height]).toEqual([5, 5]); // x 10..14, y 9..13
    expect(bp.wires).toEqual([
      { dx: 2, dy: 0 },
      { dx: 0, dy: 1 },
      { dx: 2, dy: 1 },
      { dx: 0, dy: 2 },
      { dx: 1, dy: 2 },
      { dx: 4, dy: 4 },
    ]);
    const byKind = Object.fromEntries(bp.entries.map((x) => [x.kind, x]));
    expect(byKind.belt_sensor!.config).toEqual({ filter: 'iron_plate', control: 0 });
    expect(byKind.logic_gate!.config).toEqual({ amount: 0, gateOp: 'gt' });
    expect(byKind.belt!.config).toEqual({ control: 2 });
    expect(byKind.assembler!.recipe).toBe('copper_cable');
    // 신호선만 있는 영역도 캡처 가능
    const onlyWire = captureBlueprint(e.world, 14, 13, 14, 13)!;
    expect(onlyWire).toEqual({ width: 1, height: 1, entries: [], wires: [{ dx: 0, dy: 0 }] });
    const parsed = parseBlueprint(serializeBlueprint(onlyWire));
    expect(parsed.ok && parsed.blueprint).toEqual(onlyWire);
  });

  it('회전·직렬화 왕복 후 붙여넣으면 신호선·설정·레시피가 회전된 위치에 재현된다', () => {
    const e = SimulationEngine.create(1);
    signalModule(e);
    const bp = captureBlueprint(e.world, 10, 9, 13, 12)!;
    const r = rotateBlueprint(bp);
    expect(rotateBlueprint(rotateBlueprint(rotateBlueprint(r)))).toEqual(bp);
    const text = serializeBlueprint(r);
    const parsed = parseBlueprint(text);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.blueprint).toEqual(r);
    const h = new CommandHistory(e);
    const res = h.pasteBlueprint(parsed.blueprint, 30, 5);
    expect(res).toEqual({ ok: true, placed: 4, wires: 5 });
    // (dx,dy) → (h-1-dy, dx), h = 4: 게이트 (2,2) → (1,2), 센서 (0,1) → (2,0), 벨트 (2,0) → (3,2)
    const gate = e.getBuildingAt(31, 7)!;
    expect(gate.kind).toBe('logic_gate');
    expect(gate.dir).toBe(1);
    expect([gate.gateOp, gate.amount]).toEqual(['gt', 0]);
    expect(e.getBuildingAt(32, 5)!.filter).toBe('iron_plate');
    expect(e.getBuildingAt(33, 7)!.control).toBe(2);
    expect(e.getBuildingAt(30, 8)!.recipe).toBe('copper_cable');
    for (const wv of r.wires) expect(e.hasWire(30 + wv.dx, 5 + wv.dy)).toBe(true);
    // 신호망 구조도 동일: 원본 2개 + 사본 2개
    expect(e.signals.networkCount).toBe(4);
  });

  it('v1 문자열(신호선·설정 없음)을 계속 수락한다', () => {
    const v1 = JSON.stringify({
      format: 'gridforge-blueprint',
      version: 1,
      width: 2,
      height: 1,
      entries: [
        ['belt', 0, 0, 1, null],
        ['assembler', 1, 0, 1, 'circuit'],
      ],
    });
    const r = parseBlueprint(v1);
    if (!r.ok) throw new Error(r.error);
    expect(r.blueprint.wires).toEqual([]);
    expect(r.blueprint.entries.map((x) => x.config)).toEqual([{}, {}]);
    const e = SimulationEngine.create(1);
    expect(new CommandHistory(e).pasteBlueprint(r.blueprint, 5, 5)).toEqual({ ok: true, placed: 2, wires: 0 });
    expect(e.getBuildingAt(6, 5)!.recipe).toBe('circuit');
  });

  it('진행 모드: 신호선은 회로망 연구 필요, 비용은 구리선 1/칸, 기존 신호선 칸은 무료로 재사용한다', () => {
    const src = SimulationEngine.create(1);
    src.place('belt', 5, 5, 1);
    src.placeWire(5, 5);
    src.placeWire(6, 5);
    const bp = captureBlueprint(src.world, 5, 5, 6, 5)!;
    expect(blueprintCost(bp)).toEqual({ iron_plate: 1, copper_cable: 2 });

    const e = SimulationEngine.create(1, { sandbox: false });
    const locked = planPaste(e, bp, 10, 10);
    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.reason).toContain('회로망');

    e.world.research.completed.push('electronics', 'circuit_network');
    e.world.inventory.copper_cable = 1;
    const short = planPaste(e, bp, 10, 10);
    expect(short.ok).toBe(false);
    if (!short.ok) expect(short.reason).toContain('재고 부족');

    expect(e.placeWire(11, 10).ok).toBe(true); // 구리선 1 소모 → 0
    const plan = planPaste(e, bp, 10, 10);
    expect(plan.ok).toBe(false); // (10,10) 신호선 1칸은 여전히 구리선 1 필요
    e.world.inventory.copper_cable = 1;
    const ok = planPaste(e, bp, 10, 10);
    expect(ok.ok && ok.cost).toEqual({ iron_plate: 1, copper_cable: 1 });
    const res = new CommandHistory(e).pasteBlueprint(bp, 10, 10);
    expect(res).toEqual({ ok: true, placed: 1, wires: 1 });
    expect(e.inventory.copper_cable).toBe(0);
  });

  it('붙여넣기 실행 취소/다시 실행: 재생성된 건물에 레시피·설정이 재적용되고 신호선도 복원된다', () => {
    const e = SimulationEngine.create(1);
    signalModule(e);
    const bp = captureBlueprint(e.world, 10, 9, 13, 12)!;
    const h = new CommandHistory(e);
    expect(h.pasteBlueprint(bp, 30, 30).ok).toBe(false); // 허브와 겹치는 위치는 거부
    expect(h.pasteBlueprint(bp, 40, 5).ok).toBe(true);
    const count = e.world.buildingList.length;
    const undo = h.undo();
    expect(undo.ok).toBe(true);
    expect(e.world.buildingList.length).toBe(count - 4);
    expect(e.hasWire(40, 6)).toBe(false);
    const redo = h.redo();
    expect(redo).toEqual({ ok: true, label: '청사진 붙여넣기', failed: 0 });
    expect(e.getBuildingAt(40, 6)!.filter).toBe('iron_plate');
    expect(e.getBuildingAt(42, 7)!.gateOp).toBe('gt');
    expect(e.getBuildingAt(42, 5)!.control).toBe(2);
    expect(e.getBuildingAt(43, 8)!.recipe).toBe('copper_cable');
    expect(e.hasWire(40, 6)).toBe(true);
    // 두 번째 왕복도 일관
    expect(h.undo().ok).toBe(true);
    expect(h.redo().ok).toBe(true);
    expect(e.getBuildingAt(43, 8)!.recipe).toBe('copper_cable');
  });
});
