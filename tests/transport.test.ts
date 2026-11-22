import { describe, expect, it } from 'vitest';
import { beltLine, beltLoop, feed, itemAt, newEngine } from './helpers';

describe('transport', () => {
  it('직선 벨트에서 아이템이 끝까지 이동하고 끝에서 정지한다', () => {
    const e = newEngine();
    beltLine(e, 5, 5, 1, 6); // (5..10, 5) 동쪽
    expect(e.insertItem(5, 5, 'iron_ore')).toBe(true);
    e.stepMany(100);
    expect(itemAt(e, 10, 5)).toBe('iron_ore');
    expect(e.getBuildingAt(10, 5)!.progress).toBe(1);
    expect(e.countHeldItems()).toBe(1);
  });

  it('8틱마다 정확히 1타일 이동한다', () => {
    const e = newEngine();
    beltLine(e, 5, 5, 1, 4);
    e.insertItem(5, 5, 'coal');
    e.stepMany(7);
    expect(itemAt(e, 5, 5)).toBe('coal');
    e.step();
    expect(itemAt(e, 6, 5)).toBe('coal');
    e.stepMany(8);
    expect(itemAt(e, 7, 5)).toBe('coal');
  });

  it('코너(동→남)를 통과한다', () => {
    const e = newEngine();
    beltLine(e, 5, 5, 1, 3); // (5..7,5) 동
    beltLine(e, 8, 5, 2, 3); // (8,5..7) 남
    e.insertItem(5, 5, 'copper_ore');
    e.stepMany(100);
    expect(itemAt(e, 8, 7)).toBe('copper_ore');
  });

  it('정면으로 마주보는 벨트로는 이송하지 않는다', () => {
    const e = newEngine();
    e.place('belt', 5, 5, 1); // 동
    e.place('belt', 6, 5, 3); // 서
    e.insertItem(5, 5, 'iron_ore');
    e.stepMany(50);
    expect(itemAt(e, 5, 5)).toBe('iron_ore');
    expect(itemAt(e, 6, 5)).toBeNull();
  });

  it('배압: 막힌 벨트는 가득 차고 아이템이 증발하지 않는다', () => {
    const e = newEngine();
    beltLine(e, 5, 5, 1, 5);
    const inserted = feed(e, 5, 5, 'iron_ore', 20, 400);
    e.stepMany(100);
    expect(inserted).toBe(5);
    for (let x = 5; x < 10; x++) expect(itemAt(e, x, 5)).toBe('iron_ore');
    expect(e.countHeldItems()).toBe(5);
  });

  it('부분 적재된 순환 루프에서 아이템이 순환하며 개수가 보존된다', () => {
    const e = newEngine();
    const tiles = beltLoop(e, 5, 5, 8, 8); // 12칸
    e.insertItem(...tiles[0]!, 'iron_ore');
    e.insertItem(...tiles[5]!, 'coal');
    const before = tiles.map(([x, y]) => itemAt(e, x, y));
    e.stepMany(37);
    const after = tiles.map(([x, y]) => itemAt(e, x, y));
    expect(after).not.toEqual(before);
    for (let t = 0; t < 1000; t++) {
      e.step();
      expect(e.countHeldItems()).toBe(2);
    }
  });

  it('가득 찬 순환 루프는 교착 없이 동시 회전한다', () => {
    const e = newEngine();
    const tiles = beltLoop(e, 5, 5, 6, 6); // 4칸
    const items = ['iron_ore', 'copper_ore', 'coal', 'gear'] as const;
    tiles.forEach(([x, y], i) => e.insertItem(x, y, items[i]!));
    e.stepMany(8);
    tiles.forEach(([x, y], i) => {
      expect(itemAt(e, x, y)).toBe(items[(i + 3) % 4]);
    });
    // 누적 4회 회전 → 원위치
    e.stepMany(8 * 3);
    tiles.forEach(([x, y], i) => expect(itemAt(e, x, y)).toBe(items[i]));
    // 추가 100회 회전(4의 배수) → 원위치 및 개수 보존
    e.stepMany(8 * 100);
    expect(e.countHeldItems()).toBe(4);
    tiles.forEach(([x, y], i) => expect(itemAt(e, x, y)).toBe(items[i]));
  });

  it('분배기는 좌/우로 50:50 교대 분배한다', () => {
    const e = newEngine();
    beltLine(e, 3, 15, 1, 7); // (3..9,15) 동 → 분배기 후면
    e.place('splitter', 10, 15, 1);
    beltLine(e, 10, 14, 0, 10); // 북쪽 분기(좌)
    beltLine(e, 10, 16, 2, 10); // 남쪽 분기(우)
    const inserted = feed(e, 3, 15, 'iron_plate', 10, 2000);
    e.stepMany(400);
    expect(inserted).toBe(10);
    let north = 0;
    let south = 0;
    for (let i = 0; i < 10; i++) {
      if (itemAt(e, 10, 14 - i)) north++;
      if (itemAt(e, 10, 16 + i)) south++;
    }
    expect(north).toBe(5);
    expect(south).toBe(5);
    expect(e.countHeldItems()).toBe(10);
  });

  it('분배기는 한쪽 출력이 없으면 다른 쪽으로 모두 보낸다', () => {
    const e = newEngine();
    beltLine(e, 3, 15, 1, 7);
    e.place('splitter', 10, 15, 1);
    beltLine(e, 10, 14, 0, 10);
    feed(e, 3, 15, 'iron_plate', 6, 2000);
    e.stepMany(400);
    let north = 0;
    for (let i = 0; i < 10; i++) if (itemAt(e, 10, 14 - i)) north++;
    expect(north).toBe(6);
  });

  it('분배기는 측면 입력을 거부한다', () => {
    const e = newEngine();
    e.place('splitter', 10, 15, 1);
    e.place('belt', 10, 14, 2); // 북쪽에서 남향으로 진입 시도
    e.insertItem(10, 14, 'coal');
    e.stepMany(50);
    expect(itemAt(e, 10, 14)).toBe('coal');
    expect(itemAt(e, 10, 15)).toBeNull();
  });

  it('벨트를 벨트 위에 배치하면 방향만 교체된다', () => {
    const e = newEngine();
    const a = e.place('belt', 5, 5, 1);
    const b = e.place('belt', 5, 5, 2);
    expect(a.ok && b.ok && a.id === b.id).toBe(true);
    expect(e.getBuildingAt(5, 5)!.dir).toBe(2);
  });
});
