import './styles.css';
import { SimulationEngine } from './sim/engine';
import { TICK_MS } from './sim/registry';
import { Camera } from './render/camera';
import { Renderer } from './render/renderer';
import { InputController, toolFromId, toolMatches } from './input/controller';
import type { InteractionState } from './input/controller';
import { Hud, SPEEDS } from './ui/hud';

const SAVE_KEY = 'gridforge.save.v2';
/** 1주차 세이브 키(읽기 전용 폴백: 불러오면 v2로 마이그레이션 후 SAVE_KEY에 저장, 기존 키는 보존) */
const LEGACY_SAVE_KEY = 'gridforge.save.v1';
const AUTOSAVE_MS = 10_000;
const HUD_INTERVAL_MS = 200;
/** 백그라운드 탭 복귀 시 시간 폭주 방지 상한(1배속 기준 5틱) */
const MAX_FRAME_MS = 250;

function randomSeed(): number {
  return Math.floor(Math.random() * 0x7fffffff);
}

class App {
  private engine: SimulationEngine;
  private readonly camera: Camera;
  private readonly renderer: Renderer;
  private readonly controller: InputController;
  private readonly hud: Hud;
  private readonly state: InteractionState = {
    tool: null,
    dir: 1,
    hoverX: 0,
    hoverY: 0,
    hoverInside: false,
    selectedId: null,
    paused: false,
    speed: 1,
  };
  private rafId = 0;
  private lastFrame = 0;
  private acc = 0;
  private hudAcc = 0;
  private hudDirty = true;
  private autosaveTimer = 0;
  private readonly onVisibility = (): void => {
    if (document.visibilityState === 'hidden') this.save(false);
  };
  private readonly onUnload = (): void => this.save(false);

  constructor() {
    const canvas = document.getElementById('game') as HTMLCanvasElement | null;
    if (!canvas) throw new Error('#game canvas not found');

    const loaded = this.loadSaved();
    this.engine = loaded.engine;
    this.camera = new Camera(this.engine.world.width, this.engine.world.height);
    this.centerOnHub();
    this.renderer = new Renderer(canvas, this.camera);

    this.controller = new InputController(canvas, this.camera, this.state, () => this.engine, {
      onChange: () => this.markDirty(),
      onToast: (m) => this.hud.toast(m),
      onTogglePause: () => this.togglePause(),
      onSpeedStep: (d) => this.stepSpeed(d),
    });

    this.hud = new Hud({
      onTool: (id) => this.controller.setTool(toolMatches(this.state.tool, id) ? null : toolFromId(id)),
      onTogglePause: () => this.togglePause(),
      onSpeed: (sp) => {
        this.state.speed = sp;
        this.markDirty();
      },
      onNewMap: (seed) => this.newWorld(seed ?? randomSeed(), true),
      onSave: () => this.save(true),
      onReset: () => this.newWorld(this.engine.world.seed, true),
      onRecipe: (r) => {
        const sel = this.selected();
        if (sel && !this.engine.setRecipe(sel.x, sel.y, r)) {
          this.hud.toast('제작 중이거나 다른 재료가 남아 있어 레시피를 바꿀 수 없습니다.');
        }
        this.markDirty();
      },
      onRotateSelected: () => {
        const sel = this.selected();
        if (sel) this.engine.rotate(sel.x, sel.y);
        this.markDirty();
      },
      onRemoveSelected: () => {
        const sel = this.selected();
        if (sel && this.engine.remove(sel.x, sel.y)) this.state.selectedId = null;
        this.markDirty();
      },
    });
    this.hud.setSeed(this.engine.world.seed);
    if (loaded.message) this.hud.toast(loaded.message);

    this.autosaveTimer = window.setInterval(() => this.save(false), AUTOSAVE_MS);
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('beforeunload', this.onUnload);

    this.lastFrame = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
  }

  private loadSaved(): { engine: SimulationEngine; message?: string } {
    let raw: string | null = null;
    let legacy = false;
    try {
      raw = localStorage.getItem(SAVE_KEY);
      if (raw === null) {
        raw = localStorage.getItem(LEGACY_SAVE_KEY);
        legacy = raw !== null;
      }
    } catch {
      raw = null;
    }
    if (raw) {
      const r = SimulationEngine.fromJSON(raw);
      if (r.ok) return { engine: r.engine, message: legacy ? '1주차(v1) 세이브를 v2로 변환해 불러왔습니다.' : '저장된 게임을 불러왔습니다.' };
      return { engine: SimulationEngine.create(randomSeed()), message: `세이브 손상으로 새 맵을 시작합니다: ${r.error}` };
    }
    return { engine: SimulationEngine.create(randomSeed()) };
  }

  private save(notify: boolean): void {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(this.engine.serialize()));
      if (notify) this.hud.toast('저장했습니다.');
    } catch (err) {
      if (notify) this.hud.toast(`저장 실패: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private newWorld(seed: number, confirmFirst: boolean): void {
    if (confirmFirst && !window.confirm(`시드 ${seed}로 새로 시작합니다. 현재 진행 상황은 사라집니다. 계속할까요?`)) return;
    this.engine = SimulationEngine.create(seed);
    this.state.selectedId = null;
    this.acc = 0;
    this.centerOnHub();
    this.hud.setSeed(this.engine.world.seed);
    this.save(false);
    this.hud.toast(`새 맵 생성 (시드 ${this.engine.world.seed})`);
    this.markDirty();
  }

  private centerOnHub(): void {
    const hub = this.engine.getBuilding(this.engine.world.hubId);
    if (hub) this.camera.centerOn(hub.x + 1, hub.y + 1);
  }

  private selected() {
    return this.state.selectedId !== null ? this.engine.getBuilding(this.state.selectedId) : null;
  }

  private togglePause(): void {
    this.state.paused = !this.state.paused;
    this.markDirty();
  }

  private stepSpeed(delta: number): void {
    const idx = SPEEDS.indexOf(this.state.speed);
    const next = SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, idx + delta))];
    if (next !== undefined) this.state.speed = next;
    this.markDirty();
  }

  private markDirty(): void {
    this.hudDirty = true;
  }

  private readonly frame = (now: number): void => {
    this.rafId = requestAnimationFrame(this.frame);
    let dt = now - this.lastFrame;
    this.lastFrame = now;
    if (dt > MAX_FRAME_MS) dt = MAX_FRAME_MS;
    if (dt < 0) dt = 0;

    this.controller.update(dt);

    if (!this.state.paused) {
      this.acc += dt * this.state.speed;
      const maxSteps = Math.ceil(MAX_FRAME_MS / TICK_MS) * this.state.speed;
      let steps = 0;
      while (this.acc >= TICK_MS && steps < maxSteps) {
        this.engine.step();
        this.acc -= TICK_MS;
        steps++;
      }
      if (steps >= maxSteps && this.acc > TICK_MS) this.acc = TICK_MS;
    }

    this.renderer.render(this.engine, Math.min(1, this.acc / TICK_MS), this.state);

    this.hudAcc += dt;
    if (this.hudDirty || this.hudAcc >= HUD_INTERVAL_MS) {
      this.hud.update(this.engine, this.state);
      this.hudAcc = 0;
      this.hudDirty = false;
    }
  };

  /** 디버그/검증용 상태 조회 */
  debugInfo(): { tick: number; buildings: number; seed: number } {
    return { tick: this.engine.tick, buildings: this.engine.world.buildingList.length, seed: this.engine.world.seed };
  }

  getEngine(): SimulationEngine {
    return this.engine;
  }

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.clearInterval(this.autosaveTimer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('beforeunload', this.onUnload);
    this.save(false);
    this.controller.dispose();
    this.hud.dispose();
    this.renderer.dispose();
  }
}

const app = new App();

if (import.meta.env.DEV) {
  (window as unknown as { __gridforge: App }).__gridforge = app;
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => app.dispose());
}
