import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../src/sim/engine';
import { CommandHistory } from '../src/sim/history';
import { captureBlueprint } from '../src/sim/blueprint';
import { BUILD_COSTS } from '../src/sim/registry';
import { setResource } from './helpers';

function layout(e: SimulationEngine): string {
  return e.world.buildingList
    .map((b) => `${b.kind}@${b.x},${b.y}:${b.dir}:${b.recipe ?? '-'}`)
    .sort()
    .join('|');
}

describe('CommandHistory (실행 취소/다시 실행)', () => {
  it('배치 취소는 건물을 제거하고 비용을 환불하며, 다시 실행은 재차감한다', () => {
    const e = SimulationEngine.create(1, { sandbox: false });
    const h = new CommandHistory(e);
    const iron = e.inventory.iron_plate;
    expect(h.place('furnace', 5, 5, 1).ok).toBe(true);
    expect(e.inventory.iron_plate).toBe(iron - BUILD_COSTS.furnace.iron_plate!);
    expect(h.undo()).toEqual({ ok: true, label: '배치', failed: 0 });
    expect(e.getBuildingAt(5, 5)).toBeNull();
    expect(e.inventory.iron_plate).toBe(iron);
    expect(h.redo().ok).toBe(true);
    expect(e.getBuildingAt(5, 5)?.kind).toBe('furnace');
    expect(e.inventory.iron_plate).toBe(iron - BUILD_COSTS.furnace.iron_plate!);
  });

  it('벨트 방향 교체 취소는 이전 방향을 복원하고, 같은 방향 재배치는 기록하지 않는다', () => {
    const e = SimulationEngine.create(1);
    const h = new CommandHistory(e);
    h.place('belt', 5, 5, 1);
    h.place('belt', 5, 5, 1);
    h.place('belt', 5, 5, 2);
    h.undo();
    expect(e.getBuildingAt(5, 5)?.dir).toBe(1);
    h.undo();
    expect(e.getBuildingAt(5, 5)).toBeNull();
    expect(h.canUndo).toBe(false);
  });

  it('철거 취소는 종류·방향·레시피를 복원하고, 재생성된 id가 이전 이력에 재매핑된다', () => {
    const e = SimulationEngine.create(1);
    const h = new CommandHistory(e);
    h.place('assembler', 5, 5, 0);
    h.setRecipe(5, 5, 'circuit');
    h.rotate(5, 5);
    h.remove(5, 5);
    expect(e.getBuildingAt(5, 5)).toBeNull();
    h.undo(); // 철거 취소 → 새 id로 재생성
    const b = e.getBuildingAt(5, 5)!;
    expect([b.kind, b.dir, b.recipe]).toEqual(['assembler', 1, 'circuit']);
    expect(h.undo().ok).toBe(true); // 회전 취소(재매핑된 id)
    expect(e.getBuildingAt(5, 5)!.dir).toBe(0);
    expect(h.undo().ok).toBe(true); // 레시피 취소
    expect(e.getBuildingAt(5, 5)!.recipe).toBe('gear');
    expect(h.undo().ok).toBe(true); // 배치 취소
    expect(e.getBuildingAt(5, 5)).toBeNull();
    // 전부 다시 실행
    for (let i = 0; i < 4; i++) expect(h.redo().ok).toBe(true);
    expect(e.getBuildingAt(5, 5)).toBeNull();
    h.undo();
    expect(e.getBuildingAt(5, 5)?.recipe).toBe('circuit');
  });

  it('배치(드래그)는 한 번의 실행 취소로 모두 되돌린다', () => {
    const e = SimulationEngine.create(1);
    const h = new CommandHistory(e);
    h.beginBatch('드래그 배치');
    for (let x = 0; x < 5; x++) h.place('belt', 10 + x, 10, 1);
    h.endBatch();
    h.beginBatch('빈 배치');
    h.endBatch(); // 기록 없음 → 항목 생성 안 함
    expect(h.undoLabel).toBe('드래그 배치');
    h.undo();
    expect(e.world.buildingList.length).toBe(1);
    expect(h.canUndo).toBe(false);
    h.redo();
    expect(e.world.buildingList.length).toBe(6);
  });

  it('새 커맨드는 다시 실행 스택을 비운다', () => {
    const e = SimulationEngine.create(1);
    const h = new CommandHistory(e);
    h.place('belt', 1, 1, 1);
    h.undo();
    expect(h.canRedo).toBe(true);
    h.place('chest', 2, 2, 1);
    expect(h.canRedo).toBe(false);
  });

  it('대상 건물이 수동으로 교체되었으면 취소하지 않고 실패를 보고한다', () => {
    const e = SimulationEngine.create(1);
    const h = new CommandHistory(e);
    h.place('belt', 3, 3, 1);
    e.remove(3, 3);
    e.place('chest', 3, 3, 1);
    const r = h.undo();
    expect(r.ok).toBe(false);
    expect(r.failed).toBe(1);
    expect(e.getBuildingAt(3, 3)?.kind).toBe('chest');
  });

  it('진행 모드에서 실행 취소/다시 실행을 반복해도 재고와 배치가 보존된다(복제 없음)', () => {
    const e = SimulationEngine.create(9, { sandbox: false });
    setResource(e, 4, 4, 'iron_ore');
    const h = new CommandHistory(e);
    const inv0 = JSON.stringify(e.inventory);
    h.place('miner', 4, 4, 1);
    h.beginBatch('drag');
    for (let x = 5; x < 9; x++) h.place('belt', x, 4, 1);
    h.endBatch();
    h.place('furnace', 9, 4, 1);
    h.remove(6, 4);
    h.rotate(9, 4);
    const built = layout(e);
    const invBuilt = JSON.stringify(e.inventory);
    for (let round = 0; round < 3; round++) {
      while (h.canUndo) h.undo();
      expect(e.world.buildingList.length).toBe(1);
      expect(JSON.stringify(e.inventory)).toBe(inv0);
      while (h.canRedo) h.redo();
      expect(layout(e)).toBe(built);
      expect(JSON.stringify(e.inventory)).toBe(invBuilt);
    }
  });

  it('철거 취소 시 재고가 부족하면 복원하지 않고 실패를 보고한다', () => {
    const e = SimulationEngine.create(1, { sandbox: false });
    const h = new CommandHistory(e);
    h.place('furnace', 5, 5, 1);
    h.remove(5, 5);
    e.world.inventory.iron_plate = 0;
    const r = h.undo();
    expect(r.ok).toBe(false);
    expect(e.getBuildingAt(5, 5)).toBeNull();
  });

  it('이력은 상한을 넘으면 가장 오래된 항목부터 버린다', () => {
    const e = SimulationEngine.create(1);
    const h = new CommandHistory(e, 3);
    for (let x = 0; x < 5; x++) h.place('belt', x, 0, 1);
    let n = 0;
    while (h.canUndo) {
      h.undo();
      n++;
    }
    expect(n).toBe(3);
    expect(e.getBuildingAt(1, 0)?.kind).toBe('belt');
    expect(e.getBuildingAt(2, 0)).toBeNull();
  });

  it('청사진 붙여넣기는 1개 항목으로 기록되어 한 번에 취소된다', () => {
    const e = SimulationEngine.create(1);
    const h = new CommandHistory(e);
    h.place('assembler', 2, 2, 1);
    h.setRecipe(2, 2, 'copper_cable');
    h.place('belt', 3, 2, 1);
    const bp = captureBlueprint(e.world, 2, 2, 3, 2)!;
    const r = h.pasteBlueprint(bp, 10, 10);
    expect(r).toEqual({ ok: true, placed: 2, wires: 0 });
    expect(e.getBuildingAt(10, 10)?.recipe).toBe('copper_cable');
    expect(h.undoLabel).toBe('청사진 붙여넣기');
    h.undo();
    expect(e.getBuildingAt(10, 10)).toBeNull();
    expect(e.getBuildingAt(11, 10)).toBeNull();
    expect(e.getBuildingAt(2, 2)?.kind).toBe('assembler');
    // 회귀: 다시 실행 시 재생성된 건물(새 id)에 같은 항목의 레시피 레코드가 재매핑되어 적용된다
    expect(h.redo()).toEqual({ ok: true, label: '청사진 붙여넣기', failed: 0 });
    expect(e.getBuildingAt(10, 10)?.recipe).toBe('copper_cable');
    expect(h.undo().ok).toBe(true);
    expect(e.getBuildingAt(10, 10)).toBeNull();
  });

  it('신호선 드래그(배치 묶음)는 한 번에 취소·다시 실행되고 비용이 환불·재차감된다', () => {
    const e = SimulationEngine.create(31, { sandbox: false });
    e.world.research.completed.push('electronics', 'circuit_network');
    e.world.inventory.copper_cable = 10;
    const h = new CommandHistory(e);
    h.beginBatch('신호선');
    for (let x = 3; x < 8; x++) expect(h.placeWire(x, 4).ok).toBe(true);
    h.endBatch();
    expect(e.inventory.copper_cable).toBe(5);
    expect(h.undo().ok).toBe(true);
    expect([3, 4, 5, 6, 7].some((x) => e.hasWire(x, 4))).toBe(false);
    expect(e.inventory.copper_cable).toBe(10);
    expect(h.redo().ok).toBe(true);
    expect([3, 4, 5, 6, 7].every((x) => e.hasWire(x, 4))).toBe(true);
    expect(h.removeWire(5, 4)).toBe(true);
    expect(h.undo().ok).toBe(true);
    expect(e.hasWire(5, 4)).toBe(true);
  });

  it('설정 변경은 취소·다시 실행되고, 철거 취소는 설정을 복원한다', () => {
    const e = SimulationEngine.create(32);
    const h = new CommandHistory(e);
    h.place('logic_gate', 4, 4, 0);
    h.place('belt', 5, 4, 1);
    expect(h.configure(4, 4, { gateOp: 'eq', amount: 7 })).toBe(true);
    expect(h.configure(5, 4, { control: 2 })).toBe(true);
    expect(h.undo().ok).toBe(true);
    expect(e.getBuildingAt(5, 4)!.control).toBe(0);
    expect(h.undo().ok).toBe(true);
    expect(e.getBuildingAt(4, 4)!.gateOp).toBe('gt');
    expect(h.redo().ok && h.redo().ok).toBe(true);
    expect(e.getBuildingAt(4, 4)!.amount).toBe(7);
    expect(h.remove(4, 4)).toBe(true);
    expect(h.undo().ok).toBe(true);
    const g = e.getBuildingAt(4, 4)!;
    expect([g.kind, g.gateOp, g.amount]).toEqual(['logic_gate', 'eq', 7]);
    // 변화 없는 설정은 기록하지 않는다
    const before = h.undoLabel;
    expect(h.configure(4, 4, { amount: 7 })).toBe(true);
    expect(h.undoLabel).toBe(before);
  });
});
