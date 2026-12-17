import './styles.css';
import { SimulationEngine } from './sim/engine';
import { CommandHistory } from './sim/history';
import { parseBlueprint, serializeBlueprint } from './sim/blueprint';
import { BUILDINGS, GOAL_BY_ID, ITEMS, MAP_PRESETS, RECIPES, RESEARCH, TICK_MS } from './sim/registry';
import type { BuildingConfig, GoalId, MapPresetId, ResearchId, ResourceType } from './sim/types';
import { Camera } from './render/camera';
import { SpriteAtlas } from './render/assets';
import type { AtlasStatus } from './render/assets';
import { Renderer } from './render/renderer';
import { Minimap } from './render/minimap';
import { SoundFx } from './audio/sound';
import { loadSettings, saveSettings } from './settings';
import type { GraphicsMode } from './settings';
import { InputController, createInteractionState } from './input/controller';
import type { InteractionState } from './input/controller';
import { Hud, SPEEDS } from './ui/hud';

const SAVE_KEY = 'gridforge.save.v6';
/** 이전 주차 세이브 키(읽기 전용 폴백: 불러오면 v6으로 마이그레이션 후 SAVE_KEY에 저장, 기존 키는 보존) */
const LEGACY_SAVE_KEYS: ReadonlyArray<readonly [string, string]> = [
  ['gridforge.save.v5', '5·6주차(v5)'],
  ['gridforge.save.v4', '4주차(v4)'],
  ['gridforge.save.v3', '3주차(v3)'],
  ['gridforge.save.v2', '2주차(v2)'],
  ['gridforge.save.v1', '1주차(v1)'],
];
const AUTOSAVE_MS = 10_000;
const HUD_INTERVAL_MS = 200;
/** 백그라운드 탭 복귀 시 시간 폭주 방지 상한(1배속 기준 5틱) */
const MAX_FRAME_MS = 250;

function randomSeed(): number {
  return Math.floor(Math.random() * 0x7fffffff);
}

class App {
  private engine: SimulationEngine;
  private history: CommandHistory;
  private readonly camera: Camera;
  private readonly atlas = new SpriteAtlas();
  private readonly renderer: Renderer;
  private readonly controller: InputController;
  private readonly hud: Hud;
  private readonly minimap: Minimap;
  private readonly sound = new SoundFx();
  private graphicsMode: GraphicsMode = loadSettings().graphics;
  private readonly state: InteractionState = createInteractionState();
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
    this.history = new CommandHistory(this.engine);
    this.camera = new Camera(this.engine.world.width, this.engine.world.height);
    this.centerOnHub();
    this.renderer = new Renderer(canvas, this.camera, this.atlas, this.graphicsMode);

    this.controller = new InputController(
      canvas,
      this.camera,
      this.state,
      () => this.engine,
      () => this.history,
      {
        onChange: () => this.markDirty(),
        onToast: (m) => this.hud.toast(m),
        onTogglePause: () => this.togglePause(),
        onSpeedStep: (d) => this.stepSpeed(d),
        onSound: (cue) => this.sound.play(cue),
        onToggleMute: () => this.toggleMute(),
        onToggleGraphics: () => this.toggleGraphics(),
      },
    );

    this.hud = new Hud({
      onTool: (id) => this.controller.selectTool(id),
      onTogglePause: () => this.togglePause(),
      onSpeed: (sp) => {
        this.state.speed = sp;
        this.markDirty();
      },
      onNewMap: (seed, size, preset) => this.newWorld(seed ?? randomSeed(), true, size, preset),
      onSave: () => this.save(true),
      onReset: () => this.newWorld(this.engine.world.seed, true, this.engine.world.width, this.engine.preset),
      onRecipe: (r) => {
        const sel = this.selected();
        if (sel && !this.history.setRecipe(sel.x, sel.y, r)) {
          const lock = r ? this.engine.recipeLockReason(r) : null;
          this.hud.toast(lock ?? '제작 중이거나 다른 재료가 남아 있어 레시피를 바꿀 수 없습니다.');
          this.sound.play('error');
        }
        this.markDirty();
      },
      onConfigure: (patch) => this.configureSelected(patch),
      onExplore: (res) => this.explore(res),
      onToggleMute: () => this.toggleMute(),
      onToggleGraphics: () => this.toggleGraphics(),
      onRotateSelected: () => {
        const sel = this.selected();
        if (sel) this.history.rotate(sel.x, sel.y);
        this.markDirty();
      },
      onRemoveSelected: () => {
        const sel = this.selected();
        if (sel && this.history.remove(sel.x, sel.y)) {
          this.state.selectedId = null;
          this.sound.play('remove');
        }
        this.markDirty();
      },
      onUndo: () => this.controller.undo(),
      onRedo: () => this.controller.redo(),
      onSandbox: (on) => {
        this.engine.setSandbox(on);
        this.controller.clearLockedTool();
        this.hud.toast(on ? '샌드박스 켬: 건설 비용·연구 해금을 무시하고 채굴량을 누적하지 않습니다.' : '샌드박스 끔: 허브 재고로 건설하고 연구로 해금합니다.', 2600);
        this.controller.refreshPaste();
        this.markDirty();
      },
      onExportBlueprint: () => void this.exportBlueprint(),
      onImportBlueprint: () => this.importBlueprint(),
      onResearch: (id) => this.setResearch(id),
      onToggleBottlenecks: (on) => {
        this.state.showBottlenecks = on;
        this.markDirty();
      },
    });
    this.hud.setSeed(this.engine.world.seed);
    this.hud.setMapSize(this.engine.world.width);
    this.hud.setPreset(this.engine.preset);
    this.hud.setMuted(this.sound.muted);
    this.syncGraphicsUi();
    void this.loadAssets();
    if (loaded.message) this.hud.toast(loaded.message, 3200);
    const minimapCanvas = document.getElementById('minimap') as HTMLCanvasElement | null;
    if (!minimapCanvas) throw new Error('#minimap canvas not found');
    this.minimap = new Minimap(minimapCanvas, this.camera, () => this.markDirty());

    this.autosaveTimer = window.setInterval(() => this.save(false), AUTOSAVE_MS);
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('beforeunload', this.onUnload);

    this.lastFrame = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
  }

  private loadSaved(): { engine: SimulationEngine; message?: string } {
    let raw: string | null = null;
    let legacyLabel: string | null = null;
    try {
      raw = localStorage.getItem(SAVE_KEY);
      if (raw === null) {
        for (const [key, label] of LEGACY_SAVE_KEYS) {
          raw = localStorage.getItem(key);
          if (raw !== null) {
            legacyLabel = label;
            break;
          }
        }
      }
    } catch {
      raw = null;
    }
    if (raw) {
      const r = SimulationEngine.fromJSON(raw);
      if (r.ok) {
        return {
          engine: r.engine,
          message: legacyLabel
            ? `${legacyLabel} 세이브를 v6으로 변환해 불러왔습니다${r.engine.sandbox ? '(샌드박스 모드 유지)' : ''}.`
            : '저장된 게임을 불러왔습니다.',
        };
      }
      return { engine: SimulationEngine.create(randomSeed(), { sandbox: false }), message: `세이브 손상으로 새 맵을 시작합니다: ${r.error}` };
    }
    return { engine: SimulationEngine.create(randomSeed(), { sandbox: false }), message: '새 맵(진행 모드): 허브 재고로 건설하고 연구로 건물을 해금하세요.' };
  }

  private save(notify: boolean): void {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(this.engine.serialize()));
      if (notify) this.hud.toast('저장했습니다.');
    } catch (err) {
      if (notify) this.hud.toast(`저장 실패: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** 새 맵/초기화: 현재 모드(샌드박스 여부)를 유지한다. */
  private newWorld(seed: number, confirmFirst: boolean, size = 64, preset: MapPresetId = 'standard'): void {
    const sandbox = this.engine.sandbox;
    const mode = sandbox ? '샌드박스' : '진행 모드';
    const presetName = MAP_PRESETS[preset].name;
    if (
      confirmFirst &&
      !window.confirm(`시드 ${seed}, ${size}×${size}, 프리셋 ${presetName}으로 새로 시작합니다(${mode}). 현재 진행 상황은 사라집니다. 계속할까요?`)
    )
      return;
    this.engine = SimulationEngine.create(seed, { sandbox, width: size, height: size, preset });
    this.history = new CommandHistory(this.engine);
    this.state.selectedId = null;
    this.controller.setPaste(null);
    this.acc = 0;
    this.camera.setWorldSize(size, size);
    this.centerOnHub();
    this.hud.setSeed(this.engine.world.seed);
    this.hud.setMapSize(size);
    this.hud.setPreset(preset);
    this.save(false);
    this.hud.toast(`새 맵 생성 (시드 ${this.engine.world.seed}, ${size}×${size}, ${presetName}, ${mode})`);
    this.markDirty();
  }

  private configureSelected(patch: BuildingConfig): boolean {
    const sel = this.selected();
    if (!sel) return false;
    const ok = this.history.configure(sel.x, sel.y, patch);
    if (!ok) {
      this.hud.toast('설정을 바꿀 수 없습니다(범위를 확인하세요).');
      this.sound.play('error');
    }
    this.markDirty();
    return ok;
  }

  private explore(res: ResourceType): void {
    const r = this.engine.explore(res);
    if (!r.ok) {
      this.hud.toast(`탐사 실패: ${r.reason}`, 2600);
      this.sound.play('error');
      return;
    }
    this.hud.toast(`탐사 성공: ${ITEMS[res].name} 패치 ${r.tiles}칸 발견 (${r.x}, ${r.y})`, 3200);
    this.sound.play('explore');
    this.camera.centerOn(r.x + 0.5, r.y + 0.5);
    this.markDirty();
  }

  private toggleMute(): void {
    this.sound.setMuted(!this.sound.muted);
    this.hud.setMuted(this.sound.muted);
    if (!this.sound.muted) this.sound.play('toggle');
    this.hud.toast(this.sound.muted ? '효과음 끔' : '효과음 켬');
  }

  private async loadAssets(): Promise<void> {
    const ok = await this.atlas.load(import.meta.env.BASE_URL);
    if (ok) {
      this.hud.setHudIconSheet(this.atlas.hudSheetUrl);
      this.syncGraphicsUi();
      this.markDirty();
    } else {
      this.syncGraphicsUi();
      if (this.graphicsMode === 'sprite') {
        this.hud.toast('스프라이트 에셋 로드 실패 — 클래식 벡터 모드로 표시합니다.', 3200);
      }
    }
  }

  private syncGraphicsUi(): void {
    this.hud.setGraphicsMode(this.graphicsMode, this.atlas.status);
  }

  private toggleGraphics(): void {
    this.graphicsMode = this.graphicsMode === 'sprite' ? 'classic' : 'sprite';
    saveSettings({ graphics: this.graphicsMode });
    this.renderer.setGraphicsMode(this.graphicsMode);
    this.syncGraphicsUi();
    this.sound.play('toggle');
    if (this.graphicsMode === 'sprite' && this.atlas.status === 'failed') {
      this.hud.toast('스프라이트 에셋을 사용할 수 없어 클래식 벡터로 폴백합니다.', 2400);
    } else {
      this.hud.toast(this.graphicsMode === 'sprite' ? '그래픽 모드: 스프라이트' : '그래픽 모드: 클래식 벡터');
    }
    this.markDirty();
  }

  private setResearch(id: ResearchId | null): void {
    if (id === null) {
      this.engine.cancelResearch();
      this.hud.toast('연구를 중지했습니다(진행분은 보존).');
    } else {
      const r = this.engine.startResearch(id);
      this.hud.toast(r.ok ? `연구 시작: ${RESEARCH[id].name}` : r.reason);
    }
    this.markDirty();
  }

  private onResearchDone(id: ResearchId): void {
    const spec = RESEARCH[id];
    const unlocks = [...spec.unlocksBuildings.map((k) => BUILDINGS[k].name), ...spec.unlocksRecipes.map((r) => RECIPES[r].name)];
    this.hud.toast(`연구 완료: ${spec.name} — 해금: ${unlocks.join(', ')}`, 4000);
    this.sound.play('research');
    this.markDirty();
  }

  private onGoalsDone(ids: readonly GoalId[]): void {
    const names = ids.map((id) => GOAL_BY_ID[id].name).join(', ');
    this.hud.toast(`목표 달성: ${names} (${this.engine.world.goals.completed.length}/${Object.keys(GOAL_BY_ID).length})`, 3600);
    this.sound.play('research');
    this.markDirty();
  }

  private async exportBlueprint(): Promise<void> {
    const bp = this.state.paste;
    if (!bp) {
      this.hud.toast('먼저 청사진 도구(B)로 영역을 선택해 복사하세요.');
      return;
    }
    const text = serializeBlueprint(bp);
    try {
      await navigator.clipboard.writeText(text);
      this.hud.toast(`청사진 JSON(v2)을 클립보드에 복사했습니다(건물 ${bp.entries.length}개 · 신호선 ${bp.wires.length}칸).`);
    } catch {
      window.prompt('클립보드 접근이 거부되었습니다. 아래 문자열을 복사하세요.', text);
    }
  }

  private importBlueprint(): void {
    const text = window.prompt('청사진 JSON 문자열을 붙여넣으세요.');
    if (text === null || text.trim() === '') return;
    const r = parseBlueprint(text);
    if (!r.ok) {
      this.hud.toast(`청사진 가져오기 실패: ${r.error}`, 3000);
      return;
    }
    this.controller.setPaste(r.blueprint);
    this.hud.toast(
      `청사진 가져오기: 건물 ${r.blueprint.entries.length}개 · 신호선 ${r.blueprint.wires.length}칸 (클릭 붙여넣기 · R 회전 · Esc 취소)`,
      3000,
    );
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
        const done = this.engine.lastCompletedResearch;
        if (done !== null) this.onResearchDone(done);
        const goals = this.engine.lastCompletedGoals;
        if (goals.length > 0) this.onGoalsDone(goals);
        this.acc -= TICK_MS;
        steps++;
      }
      if (steps >= maxSteps && this.acc > TICK_MS) this.acc = TICK_MS;
    }

    this.renderer.render(this.engine, Math.min(1, this.acc / TICK_MS), this.state);

    this.hudAcc += dt;
    if (this.hudDirty || this.hudAcc >= HUD_INTERVAL_MS) {
      if (this.hudAcc >= HUD_INTERVAL_MS) this.controller.refreshPaste(); // 재고 변동 반영
      this.hud.update(this.engine, this.state, this.history);
      this.minimap.update(this.engine);
      this.hudAcc = 0;
      this.hudDirty = false;
    }
  };

  /** 디버그/검증용 상태 조회 */
  debugInfo(): {
    tick: number;
    buildings: number;
    seed: number;
    sandbox: boolean;
    research: readonly string[];
    width: number;
    drones: number;
    wires: number;
    explorations: number;
    preset: string;
    goals: number;
    audio: string;
    muted: boolean;
    graphics: GraphicsMode;
    assets: AtlasStatus;
  } {
    const w = this.engine.world;
    return {
      tick: this.engine.tick,
      buildings: w.buildingList.length,
      seed: w.seed,
      sandbox: this.engine.sandbox,
      research: w.research.completed,
      width: w.width,
      drones: w.drones.length,
      wires: this.engine.signals.wireTiles,
      explorations: w.explorations.length,
      preset: w.preset,
      goals: w.goals.completed.length,
      audio: this.sound.state,
      muted: this.sound.muted,
      graphics: this.graphicsMode,
      assets: this.atlas.status,
    };
  }

  getEngine(): SimulationEngine {
    return this.engine;
  }

  getHistory(): CommandHistory {
    return this.history;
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
    this.atlas.dispose();
    this.minimap.dispose();
    this.sound.dispose();
  }
}

const app = new App();

if (import.meta.env.DEV) {
  (window as unknown as { __gridforge: App }).__gridforge = app;
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => app.dispose());
}
