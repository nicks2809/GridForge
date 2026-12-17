import { BUILDINGS } from '../sim/registry';
import { rotateCW } from '../sim/types';
import { BLUEPRINT_MAX_SIZE, captureBlueprint, planPaste, rotateBlueprint } from '../sim/blueprint';
import type { Blueprint } from '../sim/blueprint';
import type { CommandHistory } from '../sim/history';
import type { SimulationEngine } from '../sim/engine';
import type { BuildingKind, Direction } from '../sim/types';
import type { Camera } from '../render/camera';

export type Tool = BuildingKind | 'remove' | 'blueprint' | 'wire' | null;
/** 툴바에 노출되는 도구 식별자('tunnel'은 입구/출구 자동 교대 도구) */
export type ToolId =
  | 'belt'
  | 'fast_belt'
  | 'splitter'
  | 'filter_splitter'
  | 'tunnel'
  | 'chest'
  | 'miner'
  | 'furnace'
  | 'assembler'
  | 'electric_miner'
  | 'electric_assembler'
  | 'advanced_assembler'
  | 'generator'
  | 'pole'
  | 'wire'
  | 'belt_sensor'
  | 'logic_gate'
  | 'chest_sensor'
  | 'drone_port'
  | 'provider_chest'
  | 'requester_chest'
  | 'blueprint'
  | 'remove';

/** 툴바 순서 */
export const TOOL_ORDER: readonly ToolId[] = [
  'belt',
  'fast_belt',
  'splitter',
  'filter_splitter',
  'tunnel',
  'chest',
  'miner',
  'furnace',
  'assembler',
  'electric_miner',
  'electric_assembler',
  'advanced_assembler',
  'generator',
  'pole',
  'wire',
  'belt_sensor',
  'logic_gate',
  'chest_sensor',
  'drone_port',
  'provider_chest',
  'requester_chest',
  'blueprint',
  'remove',
];

/** 도구별 단축키(KeyboardEvent.code) */
export const TOOL_KEYS: Readonly<Record<ToolId, string>> = {
  belt: 'Digit1',
  fast_belt: 'KeyF',
  splitter: 'Digit2',
  filter_splitter: 'KeyJ',
  tunnel: 'Digit3',
  chest: 'Digit4',
  miner: 'Digit5',
  furnace: 'Digit6',
  assembler: 'Digit7',
  electric_miner: 'Digit8',
  electric_assembler: 'Digit9',
  advanced_assembler: 'Digit0',
  generator: 'KeyG',
  pole: 'KeyP',
  wire: 'KeyL',
  belt_sensor: 'KeyE',
  logic_gate: 'KeyT',
  chest_sensor: 'KeyK',
  drone_port: 'KeyU',
  provider_chest: 'KeyI',
  requester_chest: 'KeyO',
  blueprint: 'KeyB',
  remove: 'KeyX',
};

/** 단축키 표시 문자열(Digit1 → 1, KeyG → G) */
export function toolKeyLabel(tool: ToolId): string {
  const code = TOOL_KEYS[tool];
  return code.startsWith('Digit') ? code.slice(5) : code.slice(3);
}

/** 도구 식별자 → 실제 배치 도구(지하 벨트는 입구부터 시작) */
export function toolFromId(id: ToolId): Tool {
  return id === 'tunnel' ? 'tunnel_in' : id;
}

/** 도구 식별자가 배치하는 건물(잠금/비용 표시용, 비건물 도구는 null) */
export function toolBuildingKind(id: ToolId): BuildingKind | null {
  if (id === 'remove' || id === 'blueprint' || id === 'wire') return null;
  return id === 'tunnel' ? 'tunnel_in' : id;
}

/** 현재 도구가 해당 툴바 버튼에 해당하는지 */
export function toolMatches(tool: Tool, id: ToolId): boolean {
  if (id === 'tunnel') return tool === 'tunnel_in' || tool === 'tunnel_out';
  return tool === id;
}

function isTunnelTool(tool: Tool): boolean {
  return tool === 'tunnel_in' || tool === 'tunnel_out';
}

/** 건물 배치 도구 여부 */
export function isBuildTool(tool: Tool): tool is BuildingKind {
  return tool !== null && tool !== 'remove' && tool !== 'blueprint' && tool !== 'wire';
}

/** 효과음 종류(입력 결과 피드백) */
export type SoundCue = 'place' | 'remove' | 'error';

export interface InteractionState {
  tool: Tool;
  dir: Direction;
  hoverX: number;
  hoverY: number;
  hoverInside: boolean;
  selectedId: number | null;
  paused: boolean;
  speed: number;
  /** 청사진 영역 선택 중(시작 타일) */
  selecting: boolean;
  selX: number;
  selY: number;
  /** 붙여넣기 대기 중인 청사진(null = 붙여넣기 모드 아님) */
  paste: Blueprint | null;
  /** 붙여넣기 고스트: 엔트리별 배치 가능(1)/불가(0) — 비용 제외 */
  pasteValid: Uint8Array;
  /** 붙여넣기 전체 가능 여부(비용 포함) */
  pasteOk: boolean;
  /** 병목 오버레이 표시 */
  showBottlenecks: boolean;
}

export function createInteractionState(): InteractionState {
  return {
    tool: null,
    dir: 1,
    hoverX: 0,
    hoverY: 0,
    hoverInside: false,
    selectedId: null,
    paused: false,
    speed: 1,
    selecting: false,
    selX: 0,
    selY: 0,
    paste: null,
    pasteValid: new Uint8Array(0),
    pasteOk: false,
    showBottlenecks: true,
  };
}

export interface ControllerCallbacks {
  onChange(): void;
  onToast(message: string): void;
  onTogglePause(): void;
  onSpeedStep(delta: number): void;
  onSound?(cue: SoundCue): void;
  onToggleMute?(): void;
  onToggleGraphics?(): void;
}

type DragMode = 'none' | 'place' | 'remove' | 'pan' | 'select' | 'wire' | 'unwire';

const KEY_PAN_PX_PER_SEC = 700;

function dirFromDelta(dx: number, dy: number): Direction {
  if (dx > 0) return 1;
  if (dx < 0) return 3;
  if (dy > 0) return 2;
  return 0;
}

/**
 * 마우스/키보드 입력을 시뮬레이션 커맨드(CommandHistory 경유)와 카메라 조작으로 변환한다.
 * 등록한 모든 리스너는 dispose()에서 해제한다.
 */
export class InputController {
  private readonly scratch = { x: 0, y: 0 };
  private readonly keys = new Set<string>();
  private readonly cleanups: Array<() => void> = [];
  private dragMode: DragMode = 'none';
  private lastTileX = 0;
  private lastTileY = 0;
  private panLastX = 0;
  private panLastY = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: Camera,
    private readonly state: InteractionState,
    private readonly getEngine: () => SimulationEngine,
    private readonly getHistory: () => CommandHistory,
    private readonly cb: ControllerCallbacks,
  ) {
    this.listen(canvas, 'pointerdown', (e) => this.onPointerDown(e as PointerEvent));
    this.listen(canvas, 'pointermove', (e) => this.onPointerMove(e as PointerEvent));
    this.listen(canvas, 'pointerup', (e) => this.onPointerUp(e as PointerEvent));
    this.listen(canvas, 'pointercancel', (e) => this.onPointerUp(e as PointerEvent));
    this.listen(canvas, 'pointerleave', () => {
      this.state.hoverInside = false;
    });
    this.listen(canvas, 'wheel', (e) => this.onWheel(e as WheelEvent), { passive: false });
    this.listen(canvas, 'contextmenu', (e) => e.preventDefault());
    this.listen(window, 'keydown', (e) => this.onKeyDown(e as KeyboardEvent));
    this.listen(window, 'keyup', (e) => this.keys.delete((e as KeyboardEvent).code));
    this.listen(window, 'blur', () => this.keys.clear());
  }

  private listen(target: EventTarget, type: string, fn: (e: Event) => void, opts?: AddEventListenerOptions): void {
    target.addEventListener(type, fn, opts);
    this.cleanups.push(() => target.removeEventListener(type, fn, opts));
  }

  dispose(): void {
    for (const c of this.cleanups) c();
    this.cleanups.length = 0;
    this.keys.clear();
  }

  /** 프레임마다 호출: 키보드 팬 */
  update(dtMs: number): void {
    let dx = 0;
    let dy = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) dx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) dx += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) dy -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) dy += 1;
    if (dx !== 0 || dy !== 0) {
      const d = (KEY_PAN_PX_PER_SEC * dtMs) / 1000;
      this.camera.panBy(dx * d, dy * d);
    }
  }

  private localPos(e: MouseEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    this.scratch.x = e.clientX - rect.left;
    this.scratch.y = e.clientY - rect.top;
    return this.scratch;
  }

  private updateHover(e: MouseEvent): void {
    const p = this.localPos(e);
    this.camera.screenToTile(p.x, p.y, p);
    const engine = this.getEngine();
    const moved = p.x !== this.state.hoverX || p.y !== this.state.hoverY;
    this.state.hoverX = p.x;
    this.state.hoverY = p.y;
    this.state.hoverInside = engine.isInBounds(p.x, p.y);
    if (moved && this.state.paste) this.refreshPaste();
  }

  /** 붙여넣기 고스트 유효성 재계산(호버 이동·월드 변경·재고 변동 시 호출) */
  refreshPaste(): void {
    const bp = this.state.paste;
    if (!bp) return;
    const engine = this.getEngine();
    if (this.state.pasteValid.length !== bp.entries.length) this.state.pasteValid = new Uint8Array(bp.entries.length);
    const ox = this.state.hoverX;
    const oy = this.state.hoverY;
    for (let i = 0; i < bp.entries.length; i++) {
      const en = bp.entries[i]!;
      const ok =
        engine.canPlace(en.kind, ox + en.dx, oy + en.dy, { ignoreCost: true }).ok &&
        (en.recipe === null || engine.isRecipeUnlocked(en.recipe));
      this.state.pasteValid[i] = ok ? 1 : 0;
    }
    this.state.pasteOk = planPaste(engine, bp, ox, oy).ok;
  }

  /** 붙여넣기 모드 진입(도구 해제) */
  setPaste(bp: Blueprint | null): void {
    this.state.paste = bp;
    this.state.pasteValid = new Uint8Array(bp ? bp.entries.length : 0);
    if (bp) {
      this.state.tool = null;
      this.state.selectedId = null;
      this.refreshPaste();
    }
    this.cb.onChange();
  }

  private onPointerDown(e: PointerEvent): void {
    this.canvas.setPointerCapture(e.pointerId);
    this.updateHover(e);
    const { hoverX: x, hoverY: y } = this.state;
    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      this.dragMode = 'pan';
      this.panLastX = e.clientX;
      this.panLastY = e.clientY;
      e.preventDefault();
      return;
    }
    if (this.state.paste) {
      if (e.button === 2) {
        this.setPaste(null);
        return;
      }
      if (e.button === 0 && this.state.hoverInside) this.pasteAt(x, y);
      return;
    }
    if (!this.state.hoverInside) return;
    this.lastTileX = x;
    this.lastTileY = y;
    if (e.button === 2 && this.state.tool === 'wire') {
      this.dragMode = 'unwire';
      this.getHistory().beginBatch('신호선 철거');
      this.unwireAt(x, y);
      return;
    }
    if (e.button === 2) {
      this.dragMode = 'remove';
      this.getHistory().beginBatch('철거');
      this.removeAt(x, y);
      return;
    }
    if (e.button !== 0) return;
    const tool = this.state.tool;
    if (tool === null) {
      const b = this.getEngine().getBuildingAt(x, y);
      this.state.selectedId = b ? b.id : null;
      this.cb.onChange();
      return;
    }
    if (tool === 'remove') {
      this.dragMode = 'remove';
      this.getHistory().beginBatch('철거');
      this.removeAt(x, y);
      return;
    }
    if (tool === 'blueprint') {
      this.dragMode = 'select';
      this.state.selecting = true;
      this.state.selX = x;
      this.state.selY = y;
      this.cb.onChange();
      return;
    }
    if (tool === 'wire') {
      this.dragMode = 'wire';
      this.getHistory().beginBatch('신호선');
      this.wireAt(x, y, true);
      this.cb.onChange();
      return;
    }
    this.dragMode = 'place';
    const history = this.getHistory();
    history.beginBatch('배치');
    const r = history.place(tool, x, y, this.state.dir);
    if (!r.ok) {
      this.cb.onToast(r.reason);
      this.cb.onSound?.('error');
    } else {
      this.cb.onSound?.('place');
      if (isTunnelTool(tool)) {
        // 지하 벨트: 입구 배치 후 출구, 출구 배치 후 다시 입구(드래그 연속 배치 없음)
        this.state.tool = tool === 'tunnel_in' ? 'tunnel_out' : 'tunnel_in';
      }
    }
    if (isTunnelTool(tool)) {
      this.dragMode = 'none';
      history.endBatch();
    }
    this.cb.onChange();
  }

  private pasteAt(x: number, y: number): void {
    const bp = this.state.paste;
    if (!bp) return;
    const r = this.getHistory().pasteBlueprint(bp, x, y);
    if (r.ok) this.cb.onToast(r.wires > 0 ? `청사진 배치: 건물 ${r.placed}개 · 신호선 ${r.wires}칸` : `청사진 배치: 건물 ${r.placed}개`);
    else this.cb.onToast(r.reason);
    this.cb.onSound?.(r.ok ? 'place' : 'error');
    this.refreshPaste();
    this.cb.onChange();
  }

  private onPointerMove(e: PointerEvent): void {
    if (this.dragMode === 'pan') {
      this.camera.panBy(this.panLastX - e.clientX, this.panLastY - e.clientY);
      this.panLastX = e.clientX;
      this.panLastY = e.clientY;
    }
    this.updateHover(e);
    if (this.dragMode !== 'place' && this.dragMode !== 'remove' && this.dragMode !== 'wire' && this.dragMode !== 'unwire') return;
    const engine = this.getEngine();
    const history = this.getHistory();
    const tx = Math.max(0, Math.min(engine.world.width - 1, this.state.hoverX));
    const ty = Math.max(0, Math.min(engine.world.height - 1, this.state.hoverY));
    // 빠른 이동으로 건너뛴 타일을 축 단위로 보간
    let guard = 256;
    while ((this.lastTileX !== tx || this.lastTileY !== ty) && guard-- > 0) {
      const dx = tx - this.lastTileX;
      const dy = ty - this.lastTileY;
      const sx = Math.abs(dx) >= Math.abs(dy) ? Math.sign(dx) : 0;
      const sy = sx === 0 ? Math.sign(dy) : 0;
      const nx = this.lastTileX + sx;
      const ny = this.lastTileY + sy;
      if (this.dragMode === 'remove') {
        this.removeAt(nx, ny);
      } else if (this.dragMode === 'wire') {
        this.wireAt(nx, ny, false);
      } else if (this.dragMode === 'unwire') {
        this.unwireAt(nx, ny);
      } else if (isBuildTool(this.state.tool)) {
        const tool = this.state.tool;
        if (tool === 'belt' || tool === 'fast_belt') {
          const dir = dirFromDelta(sx, sy);
          this.state.dir = dir;
          // 직전 타일의 같은 종류 벨트를 이동 방향으로 회전(코너 자동 형성)
          const prev = engine.getBuildingAt(this.lastTileX, this.lastTileY);
          if (prev && prev.kind === tool) history.place(tool, prev.x, prev.y, dir);
        }
        history.place(tool, nx, ny, this.state.dir);
      }
      this.lastTileX = nx;
      this.lastTileY = ny;
    }
    this.cb.onChange();
  }

  private onPointerUp(e: PointerEvent): void {
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    if (this.dragMode === 'select') this.finishSelection();
    if (this.dragMode === 'place' || this.dragMode === 'remove' || this.dragMode === 'wire' || this.dragMode === 'unwire') this.getHistory().endBatch();
    this.dragMode = 'none';
    this.cb.onChange();
  }

  private finishSelection(): void {
    this.state.selecting = false;
    const bp = captureBlueprint(this.getEngine().world, this.state.selX, this.state.selY, this.state.hoverX, this.state.hoverY);
    if (!bp) {
      this.cb.onToast('선택 영역에 복사할 건물·신호선이 없습니다.');
      return;
    }
    if (bp.width > BLUEPRINT_MAX_SIZE || bp.height > BLUEPRINT_MAX_SIZE) {
      this.cb.onToast(`청사진 최대 크기(${BLUEPRINT_MAX_SIZE}×${BLUEPRINT_MAX_SIZE})를 초과했습니다.`);
      this.cb.onSound?.('error');
      return;
    }
    this.setPaste(bp);
    this.cb.onToast(`청사진 복사: 건물 ${bp.entries.length}개 · 신호선 ${bp.wires.length}칸 (클릭 붙여넣기 · R 회전 · Esc/우클릭 취소)`);
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    const p = this.localPos(e);
    this.camera.zoomAt(Math.exp(-e.deltaY * 0.0015), p.x, p.y);
  }

  private removeAt(x: number, y: number): void {
    const engine = this.getEngine();
    const b = engine.getBuildingAt(x, y);
    if (!b) {
      // 빈 칸: 신호선 철거(건물 아래 신호선은 신호선 도구 우클릭으로 철거)
      if (engine.hasWire(x, y) && this.getHistory().removeWire(x, y)) {
        this.cb.onSound?.('remove');
        this.cb.onChange();
      }
      return;
    }
    if (!BUILDINGS[b.kind].removable) {
      if (this.dragMode !== 'remove' || (x === this.lastTileX && y === this.lastTileY)) this.cb.onToast('허브는 철거할 수 없습니다.');
      return;
    }
    if (this.getHistory().remove(x, y)) {
      if (this.state.selectedId === b.id) this.state.selectedId = null;
      this.cb.onSound?.('remove');
    }
    this.cb.onChange();
  }

  /** 신호선 칠하기(이미 있는 칸은 건너뜀, 실패 사유는 시작 칸에서만 알림) */
  private wireAt(x: number, y: number, first: boolean): void {
    const engine = this.getEngine();
    if (engine.hasWire(x, y)) return;
    const r = this.getHistory().placeWire(x, y);
    if (r.ok) this.cb.onSound?.('place');
    else if (first) {
      this.cb.onToast(r.reason);
      this.cb.onSound?.('error');
    }
  }

  private unwireAt(x: number, y: number): void {
    if (this.getEngine().hasWire(x, y) && this.getHistory().removeWire(x, y)) this.cb.onSound?.('remove');
    this.cb.onChange();
  }

  undo(): void {
    const r = this.getHistory().undo();
    if (!r.label) this.cb.onToast('되돌릴 작업이 없습니다.');
    else if (r.ok) this.cb.onToast(`실행 취소: ${r.label}`);
    else this.cb.onToast(`실행 취소: ${r.label} (${r.failed}건 적용 불가 — 대상이 바뀌었거나 재고 부족)`);
    this.afterHistory();
  }

  redo(): void {
    const r = this.getHistory().redo();
    if (!r.label) this.cb.onToast('다시 실행할 작업이 없습니다.');
    else if (r.ok) this.cb.onToast(`다시 실행: ${r.label}`);
    else this.cb.onToast(`다시 실행: ${r.label} (${r.failed}건 적용 불가)`);
    this.afterHistory();
  }

  private afterHistory(): void {
    const engine = this.getEngine();
    if (this.state.selectedId !== null && !engine.getBuilding(this.state.selectedId)) this.state.selectedId = null;
    this.refreshPaste();
    this.cb.onChange();
  }

  private onKeyDown(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
    const code = e.code;
    if (e.ctrlKey || e.metaKey) {
      if (code === 'KeyZ') {
        e.preventDefault();
        if (e.shiftKey) this.redo();
        else this.undo();
      } else if (code === 'KeyY') {
        e.preventDefault();
        this.redo();
      }
      return;
    }
    if (code.startsWith('Arrow') || code === 'Space') e.preventDefault();
    this.keys.add(code);
    for (const id of TOOL_ORDER) {
      if (TOOL_KEYS[id] !== code) continue;
      this.selectTool(id);
      return;
    }
    switch (code) {
      case 'KeyR': {
        if (this.state.paste) {
          this.state.paste = rotateBlueprint(this.state.paste);
          this.refreshPaste();
        } else if (isBuildTool(this.state.tool)) {
          this.state.dir = rotateCW(this.state.dir);
        } else {
          const engine = this.getEngine();
          const hovered = this.state.hoverInside ? engine.getBuildingAt(this.state.hoverX, this.state.hoverY) : null;
          const sel = this.state.selectedId !== null ? engine.getBuilding(this.state.selectedId) : null;
          const b = hovered ?? sel;
          if (b) this.getHistory().rotate(b.x, b.y);
        }
        this.cb.onChange();
        break;
      }
      case 'KeyQ': {
        const engine = this.getEngine();
        const b = this.state.hoverInside ? engine.getBuildingAt(this.state.hoverX, this.state.hoverY) : null;
        this.state.paste = null;
        if (b && BUILDINGS[b.kind].placeable) {
          if (engine.isUnlocked(b.kind)) {
            this.state.tool = b.kind;
            this.state.dir = b.dir;
          } else {
            // 잠금 검사가 좌표 검사보다 먼저 수행되므로 사유는 '연구 필요: …'
            const r = engine.canPlace(b.kind, -1, -1);
            this.cb.onToast(`${BUILDINGS[b.kind].name}: ${r.ok ? '잠김' : r.reason}`);
          }
        } else {
          this.state.tool = null;
        }
        this.cb.onChange();
        break;
      }
      case 'KeyH':
        this.state.showBottlenecks = !this.state.showBottlenecks;
        this.cb.onToast(this.state.showBottlenecks ? '병목 표시 켬' : '병목 표시 끔');
        this.cb.onChange();
        break;
      case 'KeyM':
        this.cb.onToggleMute?.();
        break;
      case 'KeyV':
        this.cb.onToggleGraphics?.();
        break;
      case 'Escape':
        this.state.tool = null;
        this.state.selectedId = null;
        this.state.selecting = false;
        this.setPaste(null);
        break;
      case 'Space':
        this.cb.onTogglePause();
        break;
      case 'Minus':
      case 'NumpadSubtract':
        this.cb.onSpeedStep(-1);
        break;
      case 'Equal':
      case 'NumpadAdd':
        this.cb.onSpeedStep(1);
        break;
    }
  }

  /** 툴바/단축키 도구 선택(같은 도구 재선택 시 해제, 잠긴 건물은 거부) */
  selectTool(id: ToolId): void {
    if (toolMatches(this.state.tool, id)) {
      this.setTool(null);
      return;
    }
    const kind = toolBuildingKind(id);
    const engine = this.getEngine();
    if (id === 'wire' && !engine.isWireUnlocked()) {
      const r = engine.canPlaceWire(-1, -1);
      this.cb.onToast(`신호선: ${r.ok ? '잠김' : r.reason}`);
      return;
    }
    if (kind !== null && !engine.isUnlocked(kind)) {
      const r = engine.canPlace(kind, -1, -1);
      this.cb.onToast(`${BUILDINGS[kind].name}: ${r.ok ? '잠김' : r.reason}`);
      return;
    }
    this.setTool(toolFromId(id));
  }

  setTool(tool: Tool): void {
    this.state.tool = tool;
    this.state.selecting = false;
    if (tool !== null) {
      this.state.selectedId = null;
      this.state.paste = null;
    }
    this.cb.onChange();
  }

  /** 현재 선택된 도구가 잠겼으면 해제한다(샌드박스 해제 시 호출) */
  clearLockedTool(): void {
    const tool = this.state.tool;
    const engine = this.getEngine();
    if (tool === 'wire') {
      if (!engine.isWireUnlocked()) this.setTool(null);
      return;
    }
    if (isBuildTool(tool) && !engine.isUnlocked(tool)) this.setTool(null);
  }
}
