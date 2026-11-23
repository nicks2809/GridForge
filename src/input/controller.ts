import { BUILDINGS } from '../sim/registry';
import { rotateCW } from '../sim/types';
import type { SimulationEngine } from '../sim/engine';
import type { BuildingKind, Direction } from '../sim/types';
import type { Camera } from '../render/camera';

export type Tool = BuildingKind | 'remove' | null;
/** 툴바에 노출되는 도구 식별자('tunnel'은 입구/출구 자동 교대 도구) */
export type ToolId =
  | 'belt'
  | 'splitter'
  | 'tunnel'
  | 'chest'
  | 'miner'
  | 'furnace'
  | 'assembler'
  | 'electric_miner'
  | 'electric_assembler'
  | 'generator'
  | 'pole'
  | 'remove';

/** 툴바 순서 */
export const TOOL_ORDER: readonly ToolId[] = [
  'belt',
  'splitter',
  'tunnel',
  'chest',
  'miner',
  'furnace',
  'assembler',
  'electric_miner',
  'electric_assembler',
  'generator',
  'pole',
  'remove',
];

/** 도구별 단축키(KeyboardEvent.code) */
export const TOOL_KEYS: Readonly<Record<ToolId, string>> = {
  belt: 'Digit1',
  splitter: 'Digit2',
  tunnel: 'Digit3',
  chest: 'Digit4',
  miner: 'Digit5',
  furnace: 'Digit6',
  assembler: 'Digit7',
  electric_miner: 'Digit8',
  electric_assembler: 'Digit9',
  generator: 'KeyG',
  pole: 'KeyP',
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

/** 현재 도구가 해당 툴바 버튼에 해당하는지 */
export function toolMatches(tool: Tool, id: ToolId): boolean {
  if (id === 'tunnel') return tool === 'tunnel_in' || tool === 'tunnel_out';
  return tool === id;
}

function isTunnelTool(tool: Tool): boolean {
  return tool === 'tunnel_in' || tool === 'tunnel_out';
}

export interface InteractionState {
  tool: Tool;
  dir: Direction;
  hoverX: number;
  hoverY: number;
  hoverInside: boolean;
  selectedId: number | null;
  paused: boolean;
  speed: number;
}

export interface ControllerCallbacks {
  onChange(): void;
  onToast(message: string): void;
  onTogglePause(): void;
  onSpeedStep(delta: number): void;
}

type DragMode = 'none' | 'place' | 'remove' | 'pan';

const KEY_PAN_PX_PER_SEC = 700;

function dirFromDelta(dx: number, dy: number): Direction {
  if (dx > 0) return 1;
  if (dx < 0) return 3;
  if (dy > 0) return 2;
  return 0;
}

/**
 * 마우스/키보드 입력을 시뮬레이션 커맨드와 카메라 조작으로 변환한다.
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
    this.state.hoverX = p.x;
    this.state.hoverY = p.y;
    this.state.hoverInside = engine.isInBounds(p.x, p.y);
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
    if (!this.state.hoverInside) return;
    this.lastTileX = x;
    this.lastTileY = y;
    if (e.button === 2) {
      this.dragMode = 'remove';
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
      this.removeAt(x, y);
      return;
    }
    this.dragMode = 'place';
    const r = this.getEngine().place(tool, x, y, this.state.dir);
    if (!r.ok) this.cb.onToast(r.reason);
    else if (isTunnelTool(tool)) {
      // 지하 벨트: 입구 배치 후 출구, 출구 배치 후 다시 입구(드래그 연속 배치 없음)
      this.state.tool = tool === 'tunnel_in' ? 'tunnel_out' : 'tunnel_in';
    }
    if (isTunnelTool(tool)) this.dragMode = 'none';
    this.cb.onChange();
  }

  private onPointerMove(e: PointerEvent): void {
    if (this.dragMode === 'pan') {
      this.camera.panBy(this.panLastX - e.clientX, this.panLastY - e.clientY);
      this.panLastX = e.clientX;
      this.panLastY = e.clientY;
    }
    this.updateHover(e);
    if (this.dragMode !== 'place' && this.dragMode !== 'remove') return;
    const engine = this.getEngine();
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
      } else if (this.state.tool !== null && this.state.tool !== 'remove') {
        if (this.state.tool === 'belt') {
          const dir = dirFromDelta(sx, sy);
          this.state.dir = dir;
          // 직전 타일 벨트를 이동 방향으로 회전(코너 자동 형성)
          const prev = engine.getBuildingAt(this.lastTileX, this.lastTileY);
          if (prev && prev.kind === 'belt') engine.place('belt', prev.x, prev.y, dir);
        }
        engine.place(this.state.tool, nx, ny, this.state.dir);
      }
      this.lastTileX = nx;
      this.lastTileY = ny;
    }
    this.cb.onChange();
  }

  private onPointerUp(e: PointerEvent): void {
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    this.dragMode = 'none';
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    const p = this.localPos(e);
    this.camera.zoomAt(Math.exp(-e.deltaY * 0.0015), p.x, p.y);
  }

  private removeAt(x: number, y: number): void {
    const engine = this.getEngine();
    const b = engine.getBuildingAt(x, y);
    if (!b) return;
    if (!BUILDINGS[b.kind].removable) {
      if (this.dragMode !== 'remove' || (x === this.lastTileX && y === this.lastTileY)) this.cb.onToast('허브는 철거할 수 없습니다.');
      return;
    }
    if (engine.remove(x, y) && this.state.selectedId === b.id) this.state.selectedId = null;
    this.cb.onChange();
  }

  private onKeyDown(e: KeyboardEvent): void {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
    const code = e.code;
    if (code.startsWith('Arrow') || code === 'Space') e.preventDefault();
    this.keys.add(code);
    for (const id of TOOL_ORDER) {
      if (TOOL_KEYS[id] !== code) continue;
      this.setTool(toolMatches(this.state.tool, id) ? null : toolFromId(id));
      return;
    }
    switch (code) {
      case 'KeyR': {
        if (this.state.tool !== null && this.state.tool !== 'remove') {
          this.state.dir = rotateCW(this.state.dir);
        } else {
          const engine = this.getEngine();
          const hovered = this.state.hoverInside ? engine.getBuildingAt(this.state.hoverX, this.state.hoverY) : null;
          const sel = this.state.selectedId !== null ? engine.getBuilding(this.state.selectedId) : null;
          const b = hovered ?? sel;
          if (b) engine.rotate(b.x, b.y);
        }
        this.cb.onChange();
        break;
      }
      case 'KeyQ': {
        const engine = this.getEngine();
        const b = this.state.hoverInside ? engine.getBuildingAt(this.state.hoverX, this.state.hoverY) : null;
        if (b && BUILDINGS[b.kind].placeable) {
          this.state.tool = b.kind;
          this.state.dir = b.dir;
        } else {
          this.state.tool = null;
        }
        this.cb.onChange();
        break;
      }
      case 'Escape':
        this.state.tool = null;
        this.state.selectedId = null;
        this.cb.onChange();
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

  setTool(tool: Tool): void {
    this.state.tool = tool;
    if (tool !== null) this.state.selectedId = null;
    this.cb.onChange();
  }
}
