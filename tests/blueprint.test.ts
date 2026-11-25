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
      { kind: 'belt', dx: 0, dy: 0, dir: 1, recipe: null },
      { kind: 'assembler', dx: 1, dy: 0, dir: 2, recipe: 'circuit' },
      { kind: 'pole', dx: 0, dy: 2, dir: 0, recipe: null },
    ]);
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
      { kind: 'pole', dx: 0, dy: 0, dir: 0, recipe: null }, // 회전 불가 건물은 방향 유지
      { kind: 'belt', dx: 2, dy: 0, dir: 2, recipe: null },
      { kind: 'assembler', dx: 2, dy: 1, dir: 3, recipe: 'circuit' },
    ]);
    expect(rotateBlueprint(rotateBlueprint(rotateBlueprint(r)))).toEqual(bp);
  });

  it('JSON 문자열 직렬화/파싱 왕복이 동일하다', () => {
    const e = SimulationEngine.create(1);
    const bp = sample(e);
    const text = serializeBlueprint(bp);
    expect(JSON.parse(text).format).toBe('gridforge-blueprint');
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
      ['버전 불일치', () => JSON.stringify({ ...valid(), version: 2 })],
      ['크기 0', () => JSON.stringify({ ...valid(), width: 0 })],
      ['크기 상한 초과', () => JSON.stringify({ ...valid(), height: 65 })],
      ['빈 엔트리', () => JSON.stringify({ ...valid(), entries: [] })],
      ['좌표 범위 초과', () => JSON.stringify({ ...valid(), entries: [['belt', 2, 0, 1, null]] })],
      ['허브 포함', () => JSON.stringify({ ...valid(), entries: [['hub', 0, 0, 0, null]] })],
      ['알 수 없는 종류', () => JSON.stringify({ ...valid(), entries: [['laser', 0, 0, 0, null]] })],
      ['잘못된 방향', () => JSON.stringify({ ...valid(), entries: [['belt', 0, 0, 7, null]] })],
      ['레시피-설비 불일치', () => JSON.stringify({ ...valid(), entries: [['furnace', 0, 0, 0, 'gear']] })],
      ['비설비 레시피', () => JSON.stringify({ ...valid(), entries: [['belt', 0, 0, 0, 'gear']] })],
      ['같은 칸 중복', () => JSON.stringify({ ...valid(), entries: [['belt', 0, 0, 0, null], ['chest', 0, 0, 0, null]] })],
      ['튜플 길이 오류', () => JSON.stringify({ ...valid(), entries: [['belt', 0, 0]] })],
      [
        '엔트리 상한 초과',
        () =>
          JSON.stringify({
            ...valid(),
            width: 64,
            height: 64,
            entries: Array.from({ length: BLUEPRINT_MAX_ENTRIES + 1 }, (_, i) => ['belt', i % 64, Math.floor(i / 64) % 64, 0, null]),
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
        { kind: 'belt', dx: 0, dy: 0, dir: 1, recipe: null },
        { kind: 'assembler', dx: 1, dy: 0, dir: 1, recipe: null },
        { kind: 'belt', dx: 2, dy: 0, dir: 1, recipe: null },
      ],
    };
    const cost = blueprintCost(bp);
    expect(cost).toEqual({ iron_plate: 2 + BUILD_COSTS.assembler.iron_plate!, gear: BUILD_COSTS.assembler.gear });
    const iron = e.inventory.iron_plate;
    const h = new CommandHistory(e);
    expect(h.pasteBlueprint(bp, 5, 5).ok).toBe(true);
    expect(e.inventory.iron_plate).toBe(iron - cost.iron_plate!);

    const locked: Blueprint = { width: 1, height: 1, entries: [{ kind: 'splitter', dx: 0, dy: 0, dir: 1, recipe: null }] };
    const r1 = planPaste(e, locked, 10, 10);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.reason).toContain('연구 필요');

    const lockedRecipe: Blueprint = { width: 1, height: 1, entries: [{ kind: 'assembler', dx: 0, dy: 0, dir: 1, recipe: 'circuit' }] };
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
