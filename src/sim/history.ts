import { BUILDINGS, isInPlaceReplace, isMachineKind } from './registry';
import { planPaste } from './blueprint';
import type { Blueprint } from './blueprint';
import type { SimulationEngine } from './engine';
import type { BuildingConfig, BuildingKind, Direction, PlaceResult, RecipeId } from './types';

/**
 * 커맨드 패턴 실행 취소/다시 실행 이력.
 * - 모든 변경은 SimulationEngine 공개 API로만 수행한다(레이어 분리 유지).
 * - 레코드는 대상 건물 id를 기억하고, 역연산 시 id가 일치할 때만 적용한다(수동 재건축과의 충돌 방지).
 * - 철거 취소로 건물이 재생성되면 새 id를 이력 전체에 재매핑한다.
 * - 배치(드래그·붙여넣기) 단위로 묶으며, 레코드별 적용 여부(done)를 추적해 부분 실패 후에도 redo가 일관된다.
 * - 이력은 세이브에 포함하지 않는다(UI 세션 상태).
 */

type Rec =
  | { t: 'place'; kind: BuildingKind; x: number; y: number; dir: Direction; prevDir: Direction | null; id: number; done: boolean }
  | { t: 'remove'; kind: BuildingKind; x: number; y: number; dir: Direction; recipe: RecipeId | null; config: BuildingConfig; id: number; done: boolean }
  | { t: 'rotate'; x: number; y: number; id: number; from: Direction; to: Direction; done: boolean }
  | { t: 'recipe'; x: number; y: number; id: number; from: RecipeId | null; to: RecipeId | null; done: boolean }
  | { t: 'config'; x: number; y: number; id: number; from: BuildingConfig; to: BuildingConfig; done: boolean }
  | { t: 'wire'; x: number; y: number; on: boolean; id: number; done: boolean };

interface Entry {
  label: string;
  recs: Rec[];
}

export interface HistoryResult {
  ok: boolean;
  /** 대상 항목 라벨(없으면 '') */
  label: string;
  /** 적용하지 못한 하위 레코드 수 */
  failed: number;
}

export type PasteResult = { ok: true; placed: number; wires: number } | { ok: false; reason: string };

export const HISTORY_LIMIT = 200;

export class CommandHistory {
  private readonly undoStack: Entry[] = [];
  private readonly redoStack: Entry[] = [];
  private batch: Entry | null = null;
  /** undo/redo 처리 중인 항목(스택 밖에 있으므로 id 재매핑 대상에 별도 포함) */
  private inFlight: Entry | null = null;

  constructor(
    private readonly engine: SimulationEngine,
    private readonly limit = HISTORY_LIMIT,
  ) {}

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoLabel(): string {
    return this.undoStack[this.undoStack.length - 1]?.label ?? '';
  }

  get redoLabel(): string {
    return this.redoStack[this.redoStack.length - 1]?.label ?? '';
  }

  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.batch = null;
  }

  /** 이후 기록을 하나의 항목으로 묶는다(중첩 호출은 바깥 배치에 합류). */
  beginBatch(label: string): void {
    if (this.batch === null) this.batch = { label, recs: [] };
  }

  endBatch(): void {
    const b = this.batch;
    this.batch = null;
    if (b && b.recs.length > 0) this.commit(b);
  }

  private record(label: string, rec: Rec): void {
    if (this.batch) {
      this.batch.recs.push(rec);
      return;
    }
    this.commit({ label, recs: [rec] });
  }

  private commit(entry: Entry): void {
    this.undoStack.push(entry);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  private remap(oldId: number, newId: number): void {
    if (oldId === newId) return;
    const fix = (stack: Entry[]) => {
      for (const e of stack) for (const r of e.recs) if (r.id === oldId) r.id = newId;
    };
    fix(this.undoStack);
    fix(this.redoStack);
    if (this.batch) fix([this.batch]);
    if (this.inFlight) fix([this.inFlight]); // 같은 항목 안 후속 레코드(붙여넣기의 레시피·설정 등)
  }

  private buildingIs(x: number, y: number, id: number) {
    const b = this.engine.getBuildingAt(x, y);
    return b && b.id === id ? b : null;
  }

  // ---- 기록하는 커맨드 ----

  place(kind: BuildingKind, x: number, y: number, dir: Direction): PlaceResult {
    const existing = this.engine.getBuildingAt(x, y);
    const prevDir = existing && isInPlaceReplace(existing.kind, kind) ? existing.dir : null;
    const r = this.engine.place(kind, x, y, dir);
    if (!r.ok) return r;
    if (prevDir !== null && prevDir === dir) return r; // 변화 없음
    const placed = this.engine.getBuilding(r.id)!;
    this.record('배치', { t: 'place', kind, x, y, dir: placed.dir, prevDir, id: r.id, done: true });
    return r;
  }

  remove(x: number, y: number): boolean {
    const b = this.engine.getBuildingAt(x, y);
    if (!b) return false;
    const rec: Rec = { t: 'remove', kind: b.kind, x: b.x, y: b.y, dir: b.dir, recipe: b.recipe, config: this.engine.configOf(b), id: b.id, done: true };
    if (!this.engine.remove(x, y)) return false;
    this.record('철거', rec);
    return true;
  }

  rotate(x: number, y: number): boolean {
    const b = this.engine.getBuildingAt(x, y);
    if (!b) return false;
    const from = b.dir;
    if (!this.engine.rotate(x, y)) return false;
    this.record('회전', { t: 'rotate', x: b.x, y: b.y, id: b.id, from, to: b.dir, done: true });
    return true;
  }

  setRecipe(x: number, y: number, recipe: RecipeId | null): boolean {
    const b = this.engine.getBuildingAt(x, y);
    if (!b) return false;
    const from = b.recipe;
    if (!this.engine.setRecipe(x, y, recipe)) return false;
    if (from !== recipe) this.record('레시피 변경', { t: 'recipe', x: b.x, y: b.y, id: b.id, from, to: recipe, done: true });
    return true;
  }

  /** 건물 설정 변경(필터·수량·게이트 연산·신호 제어) */
  configure(x: number, y: number, patch: BuildingConfig): boolean {
    const b = this.engine.getBuildingAt(x, y);
    if (!b) return false;
    const all = this.engine.configOf(b);
    const from: BuildingConfig = {};
    for (const k of Object.keys(patch) as Array<keyof BuildingConfig>) (from as Record<string, unknown>)[k] = all[k];
    if (!this.engine.configure(x, y, patch)) return false;
    const changed = (Object.keys(patch) as Array<keyof BuildingConfig>).some((k) => from[k] !== patch[k]);
    if (changed) this.record('설정 변경', { t: 'config', x: b.x, y: b.y, id: b.id, from, to: { ...patch }, done: true });
    return true;
  }

  /** 신호선 설치 */
  placeWire(x: number, y: number): PlaceResult {
    const r = this.engine.placeWire(x, y);
    if (r.ok) this.record('신호선', { t: 'wire', x, y, on: true, id: 0, done: true });
    return r;
  }

  /** 신호선 철거 */
  removeWire(x: number, y: number): boolean {
    if (!this.engine.removeWire(x, y)) return false;
    this.record('신호선 철거', { t: 'wire', x, y, on: false, id: 0, done: true });
    return true;
  }

  /** 청사진 붙여넣기(all-or-nothing 사전 검증 후 배치 → 레시피 → 설정 → 신호선을 1개 이력 항목으로 기록) */
  pasteBlueprint(bp: Blueprint, ox: number, oy: number): PasteResult {
    const plan = planPaste(this.engine, bp, ox, oy);
    if (!plan.ok) return plan;
    const nested = this.batch !== null;
    this.beginBatch('청사진 붙여넣기');
    let placed = 0;
    let wires = 0;
    for (const e of bp.entries) {
      const x = ox + e.dx;
      const y = oy + e.dy;
      if (!this.place(e.kind, x, y, e.dir).ok) continue; // 사전 검증으로 발생하지 않음(방어)
      placed++;
      const b = this.engine.getBuildingAt(x, y);
      if (b && isMachineKind(b.kind) && e.recipe !== null && b.recipe !== e.recipe) this.setRecipe(x, y, e.recipe);
      if (b && Object.keys(e.config).length > 0) this.configure(x, y, e.config); // 변경분만 기록됨
    }
    for (const wv of bp.wires) {
      const x = ox + wv.dx;
      const y = oy + wv.dy;
      if (this.engine.hasWire(x, y)) continue; // 기존 신호선 재사용
      if (this.placeWire(x, y).ok) wires++;
    }
    if (!nested) this.endBatch();
    return { ok: true, placed, wires };
  }

  // ---- 역연산 ----

  private undoRec(r: Rec): boolean {
    const eng = this.engine;
    switch (r.t) {
      case 'place': {
        const b = this.buildingIs(r.x, r.y, r.id);
        if (!b) return false;
        if (r.prevDir !== null) return eng.place(r.kind, r.x, r.y, r.prevDir).ok;
        return eng.remove(r.x, r.y);
      }
      case 'remove': {
        const res = eng.place(r.kind, r.x, r.y, r.dir);
        if (!res.ok) return false;
        const b = eng.getBuilding(res.id)!;
        if (isMachineKind(b.kind) && b.recipe !== r.recipe) eng.setRecipe(r.x, r.y, r.recipe);
        eng.configure(r.x, r.y, r.config);
        this.remap(r.id, res.id);
        r.id = res.id; // 처리 중인 항목은 스택 밖이므로 직접 갱신
        return true;
      }
      case 'rotate':
        return this.turnTo(r.x, r.y, r.id, r.from);
      case 'recipe':
        return this.buildingIs(r.x, r.y, r.id) !== null && eng.setRecipe(r.x, r.y, r.from);
      case 'config':
        return this.buildingIs(r.x, r.y, r.id) !== null && eng.configure(r.x, r.y, r.from);
      case 'wire':
        return r.on ? eng.removeWire(r.x, r.y) : eng.placeWire(r.x, r.y).ok;
    }
  }

  private redoRec(r: Rec): boolean {
    const eng = this.engine;
    switch (r.t) {
      case 'place': {
        if (r.prevDir !== null) {
          if (!this.buildingIs(r.x, r.y, r.id)) return false;
          return eng.place(r.kind, r.x, r.y, r.dir).ok;
        }
        const res = eng.place(r.kind, r.x, r.y, r.dir);
        if (!res.ok) return false;
        this.remap(r.id, res.id);
        r.id = res.id;
        return true;
      }
      case 'remove':
        return this.buildingIs(r.x, r.y, r.id) !== null && eng.remove(r.x, r.y);
      case 'rotate':
        return this.turnTo(r.x, r.y, r.id, r.to);
      case 'recipe':
        return this.buildingIs(r.x, r.y, r.id) !== null && eng.setRecipe(r.x, r.y, r.to);
      case 'config':
        return this.buildingIs(r.x, r.y, r.id) !== null && eng.configure(r.x, r.y, r.to);
      case 'wire':
        return r.on ? eng.placeWire(r.x, r.y).ok : eng.removeWire(r.x, r.y);
    }
  }

  private turnTo(x: number, y: number, id: number, dir: Direction): boolean {
    const b = this.buildingIs(x, y, id);
    if (!b || !BUILDINGS[b.kind].rotatable) return false;
    for (let i = 0; i < 4 && b.dir !== dir; i++) this.engine.rotate(x, y);
    return b.dir === dir;
  }

  undo(): HistoryResult {
    this.endBatch();
    const entry = this.undoStack.pop();
    if (!entry) return { ok: false, label: '', failed: 0 };
    let failed = 0;
    this.inFlight = entry;
    for (let i = entry.recs.length - 1; i >= 0; i--) {
      const r = entry.recs[i]!;
      if (!r.done) continue;
      if (this.undoRec(r)) r.done = false;
      else failed++;
    }
    this.inFlight = null;
    this.redoStack.push(entry);
    return { ok: failed === 0, label: entry.label, failed };
  }

  redo(): HistoryResult {
    this.endBatch();
    const entry = this.redoStack.pop();
    if (!entry) return { ok: false, label: '', failed: 0 };
    let failed = 0;
    this.inFlight = entry;
    for (const r of entry.recs) {
      if (r.done) continue;
      if (this.redoRec(r)) r.done = true;
      else failed++;
    }
    this.inFlight = null;
    this.undoStack.push(entry);
    return { ok: failed === 0, label: entry.label, failed };
  }
}
