import {
  BUILDINGS,
  CHEST_CAPACITY,
  DRONE_ENERGY_MAX,
  GATE_CONST_MAX,
  GATE_OPS,
  GATE_OP_LABELS,
  GOALS,
  GOAL_STAGE_NAMES,
  ITEMS,
  ITEM_IDS,
  MAP_PRESETS,
  MAP_PRESET_IDS,
  RECIPES,
  RESEARCH,
  RESEARCH_IDS,
  TPS,
  WIRE_COST,
  isMachineKind,
  isMinerKind,
  recipesFor,
} from '../sim/registry';
import { MACHINE_STATUS_LABELS, MachineStatus, deliveryHistory, deliveryRatePerMinute, stackTotal } from '../sim/production';
import { formatCost, researchFraction, researchStatus } from '../sim/research';
import { remainingByResource } from '../sim/deposits';
import { chestSensorReading, sensorReads } from '../sim/signals';
import { currentGoalStage, isGoalCompleted } from '../sim/goals';
import type { ResearchStatus } from '../sim/research';
import type { SimulationEngine } from '../sim/engine';
import type { CommandHistory } from '../sim/history';
import type {
  BuildingConfig,
  BuildingEntity,
  ControlMode,
  GateOp,
  GoalId,
  ItemId,
  ItemStacks,
  MapPresetId,
  RecipeId,
  ResearchId,
  ResourceType,
} from '../sim/types';
import { TOOL_ORDER, toolBuildingKind, toolKeyLabel, toolMatches } from '../input/controller';
import type { InteractionState, ToolId } from '../input/controller';
import { hudIconSlot } from '../render/assets';
import type { AtlasStatus, BadgeFrameName, HudIconId } from '../render/assets';
import type { GraphicsMode } from '../settings';

export const SPEEDS: readonly number[] = [1, 2, 4];
/** 새 맵 크기 선택지 */
export const MAP_SIZES: readonly number[] = [64, 128];
const EXPLORE_RESOURCES: readonly ResourceType[] = ['iron_ore', 'copper_ore', 'coal'];
const CONTROL_LABELS: readonly string[] = ['신호 무관', '신호 > 0일 때 가동', '신호 = 0일 때 가동'];

const DIR_NAMES = ['북', '동', '남', '서'];
const TOOL_LABELS: Record<ToolId, string> = {
  belt: '벨트',
  fast_belt: '고속 벨트',
  splitter: BUILDINGS.splitter.name,
  filter_splitter: '필터 분배',
  tunnel: '지하 벨트',
  chest: '상자',
  miner: BUILDINGS.miner.name,
  furnace: BUILDINGS.furnace.name,
  assembler: BUILDINGS.assembler.name,
  electric_miner: BUILDINGS.electric_miner.name,
  electric_assembler: BUILDINGS.electric_assembler.name,
  advanced_assembler: BUILDINGS.advanced_assembler.name,
  generator: '발전기',
  pole: BUILDINGS.pole.name,
  wire: '신호선',
  belt_sensor: '센서',
  logic_gate: '게이트',
  chest_sensor: '재고 센서',
  drone_port: '드론 포트',
  provider_chest: '공급 상자',
  requester_chest: '요청 상자',
  blueprint: '청사진',
  remove: '철거',
};
const TOOL_SWATCH: Record<ToolId, string> = {
  belt: '#d6b13a',
  fast_belt: '#e0533a',
  splitter: '#3b6a8f',
  filter_splitter: '#3fbfae',
  tunnel: '#8a6d2a',
  chest: '#8b6a3e',
  miner: '#a8925f',
  furnace: '#ff8a3a',
  assembler: '#9fc1de',
  electric_miner: '#d8c26a',
  electric_assembler: '#7fd1ff',
  advanced_assembler: '#7f86e0',
  generator: '#c95b3c',
  pole: '#b8a07a',
  wire: '#6effaa',
  belt_sensor: '#5dd6a0',
  logic_gate: '#9fd3ff',
  chest_sensor: '#7fe0c8',
  drone_port: '#c8ccff',
  provider_chest: '#ff8f6b',
  requester_chest: '#7fb2ff',
  blueprint: '#6ec6ff',
  remove: '#ff6b6b',
};
const TOOL_TITLES: Record<ToolId, string> = {
  belt: BUILDINGS.belt.description,
  fast_belt: BUILDINGS.fast_belt.description,
  splitter: BUILDINGS.splitter.description,
  filter_splitter: `${BUILDINGS.filter_splitter.description} 인스펙터에서 선별 아이템을 지정하세요.`,
  tunnel: '입구를 놓으면 다음 클릭은 출구(같은 방향, 사이 최대 4칸)가 됩니다.',
  chest: BUILDINGS.chest.description,
  miner: BUILDINGS.miner.description,
  furnace: BUILDINGS.furnace.description,
  assembler: BUILDINGS.assembler.description,
  electric_miner: BUILDINGS.electric_miner.description,
  electric_assembler: BUILDINGS.electric_assembler.description,
  advanced_assembler: `${BUILDINGS.advanced_assembler.description} 커서 칸이 좌상단이며, 화살표가 출력 포트 칸을 가리킵니다.`,
  generator: BUILDINGS.generator.description,
  pole: BUILDINGS.pole.description,
  wire: '드래그로 신호선을 칠합니다(건물 아래에도 가능). 우클릭 드래그 = 신호선 철거. 4방향 인접 칸이 하나의 네트워크.',
  belt_sensor: BUILDINGS.belt_sensor.description,
  logic_gate: BUILDINGS.logic_gate.description,
  chest_sensor: `${BUILDINGS.chest_sensor.description} 비교 게이트(A > K / A < K)와 결합해 재고 임계치로 벨트·설비를 제어하세요.`,
  drone_port: BUILDINGS.drone_port.description,
  provider_chest: BUILDINGS.provider_chest.description,
  requester_chest: BUILDINGS.requester_chest.description,
  blueprint: '드래그로 영역을 선택해 복사합니다. 이후 클릭으로 붙여넣기, R 회전, Esc/우클릭 취소.',
  remove: '드래그로 연속 철거(우클릭도 가능). 빈 칸의 신호선도 철거합니다. 진행 모드에서는 건설 비용을 환불합니다.',
};
const TOOL_ICONS: Readonly<Record<ToolId, HudIconId>> = {
  belt: 'belt',
  fast_belt: 'fast_belt',
  splitter: 'splitter',
  filter_splitter: 'filter_splitter',
  tunnel: 'tunnel_in',
  chest: 'chest',
  miner: 'miner',
  furnace: 'furnace',
  assembler: 'assembler',
  electric_miner: 'electric_miner',
  electric_assembler: 'electric_assembler',
  advanced_assembler: 'advanced_assembler',
  generator: 'generator',
  pole: 'pole',
  wire: 'icon_wire',
  belt_sensor: 'belt_sensor',
  logic_gate: 'logic_gate',
  chest_sensor: 'chest_sensor',
  drone_port: 'drone_port',
  provider_chest: 'provider_chest',
  requester_chest: 'requester_chest',
  blueprint: 'icon_blueprint',
  remove: 'icon_remove',
};
const RESEARCH_ICONS: Readonly<Record<ResearchId, HudIconId>> = {
  logistics: 'splitter',
  electronics: 'circuit',
  electricity: 'generator',
  automation: 'electric_assembler',
  circuit_network: 'logic_gate',
  robotics: 'drone_port',
  fast_logistics: 'fast_belt',
  advanced_assembly: 'advanced_assembler',
  core_project: 'grid_core',
};
const RESEARCH_STATUS_LABELS: Record<ResearchStatus, string> = {
  done: '완료',
  active: '진행 중',
  available: '연구 가능',
  locked: '선행 필요',
};

/** 그래프 크기(CSS 픽셀) */
const GRAPH_W = 220;
const GRAPH_H = 72;

export interface HudCallbacks {
  onTool(tool: ToolId): void;
  onTogglePause(): void;
  onSpeed(speed: number): void;
  onNewMap(seed: number | null, size: number, preset: MapPresetId): void;
  onSave(): void;
  onReset(): void;
  onRecipe(recipe: RecipeId | null): void;
  onConfigure(patch: BuildingConfig): boolean;
  onExplore(resource: ResourceType): void;
  onToggleMute(): void;
  onToggleGraphics(): void;
  onRotateSelected(): void;
  onRemoveSelected(): void;
  onUndo(): void;
  onRedo(): void;
  onSandbox(on: boolean): void;
  onExportBlueprint(): void;
  onImportBlueprint(): void;
  onResearch(id: ResearchId | null): void;
  onToggleBottlenecks(on: boolean): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function makeItemDot(id: ItemId): HTMLSpanElement {
  const dot = el('span', 'dot');
  dot.style.setProperty('--dot', ITEMS[id].color);
  dot.style.setProperty('--ic-pos', hudIconSlot(id).posCss);
  dot.dataset.icon = id;
  return dot;
}

function makeUiIcon(kindClass: string, icon: HudIconId): HTMLSpanElement {
  const node = el('span', `ui-icon ${kindClass}`);
  node.style.setProperty('--ic-pos', hudIconSlot(icon).posCss);
  node.dataset.icon = icon;
  return node;
}

function must<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`HUD element #${id} not found`);
  return node as T;
}

function formatStacks(stacks: ItemStacks): string {
  const parts: string[] = [];
  for (const id of ITEM_IDS) {
    const n = stacks[id];
    if (n) parts.push(`${ITEMS[id].name} ×${n}`);
  }
  return parts.length ? parts.join(', ') : '비어 있음';
}

function formatClock(tick: number): string {
  const sec = Math.floor(tick / TPS);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

interface ResearchRow {
  root: HTMLElement;
  status: HTMLElement;
  button: HTMLButtonElement;
  bars: Array<{ item: ItemId; need: number; fill: HTMLElement; text: HTMLElement }>;
}

interface GoalRow {
  root: HTMLElement;
  fill: HTMLElement;
  text: HTMLElement;
}

/** DOM 오버레이 HUD. 노드는 생성 시 1회 구성하고 update()에서는 텍스트·클래스만 갱신한다. */
export class Hud {
  private readonly pauseBtn = must<HTMLButtonElement>('btn-pause');
  private readonly speedBtns: HTMLButtonElement[] = [];
  private readonly clock = must<HTMLElement>('clock');
  private readonly seedInput = must<HTMLInputElement>('seed-input');
  private readonly undoBtn = must<HTMLButtonElement>('btn-undo');
  private readonly redoBtn = must<HTMLButtonElement>('btn-redo');
  private readonly sandboxBtn = must<HTMLButtonElement>('btn-sandbox');
  private readonly exportBtn = must<HTMLButtonElement>('btn-bp-export');
  private readonly modeBadge = must<HTMLElement>('mode-badge');
  private readonly toolBtns = new Map<ToolId, HTMLButtonElement>();
  private readonly statCells = new Map<ItemId, { stock: HTMLElement; total: HTMLElement; rate: HTMLElement }>();
  private readonly inspector = must<HTMLElement>('inspector');
  private readonly inspTitle = must<HTMLElement>('insp-title');
  private readonly inspIcon = el('span', 'ui-icon insp-icon');
  private readonly inspTitleText = el('span');
  private readonly inspBody = must<HTMLElement>('insp-body');
  private readonly inspRecipes = must<HTMLElement>('insp-recipes');
  private readonly toastEl = must<HTMLElement>('toast');
  private readonly powerSat = must<HTMLElement>('power-sat');
  private readonly powerFill = must<HTMLElement>('power-fill');
  private readonly powerSupply = must<HTMLElement>('power-supply');
  private readonly powerGrids = must<HTMLElement>('power-grids');
  private readonly graph = must<HTMLCanvasElement>('throughput');
  private readonly graphCtx: CanvasRenderingContext2D | null;
  private readonly graphLegend = must<HTMLElement>('graph-legend');
  private readonly bottleneckChk = must<HTMLInputElement>('chk-bottleneck');
  private readonly bottleneckSummary = must<HTMLElement>('bottleneck-summary');
  private readonly researchRows = new Map<ResearchId, ResearchRow>();
  private readonly researchNote = must<HTMLElement>('research-note');
  private readonly mapSize = must<HTMLSelectElement>('map-size');
  private readonly mapPreset = must<HTMLSelectElement>('map-preset');
  private readonly goalRows = new Map<GoalId, GoalRow>();
  private readonly goalCount = must<HTMLElement>('goal-count');
  private readonly goalNote = must<HTMLElement>('goal-note');
  private readonly muteBtn = must<HTMLButtonElement>('btn-mute');
  private readonly graphicsBtn = must<HTMLButtonElement>('btn-graphics');
  private readonly inspConfig = must<HTMLElement>('insp-config');
  private readonly exploreRows = new Map<ResourceType, { btn: HTMLButtonElement; left: HTMLElement }>();
  private configKey = '';
  private inspBottom = '';
  /** 상단 바 높이(줄바꿈 포함) → 좌우 패널 시작 위치(--hud-top) 동기화 */
  private readonly topbarRo: ResizeObserver;
  /** 하단 툴바 높이(줄바꿈 포함) → 우측 패널·토스트 하단 위치(--hud-bottom) 동기화 */
  private readonly toolbarRo: ResizeObserver;
  /** 토스트 줄(최대 3줄, 줄별 만료 시각) — 연속 알림(세이브 변환 직후 목표 달성 등)이 서로 덮어쓰지 않도록 */
  private toastLines: Array<{ text: string; until: number }> = [];
  private readonly cleanups: Array<() => void> = [];
  private readonly histScratch: number[] = [];
  private recipeKey = '';
  private legendKey = '';
  private toastTimer = 0;

  constructor(private readonly cb: HudCallbacks) {
    const topbar = must<HTMLElement>('topbar');
    this.topbarRo = new ResizeObserver(() => {
      const r = topbar.getBoundingClientRect();
      document.documentElement.style.setProperty('--hud-top', `${Math.round(r.bottom + 8)}px`);
      this.syncInspectorBottom();
    });
    this.topbarRo.observe(topbar);
    const toolbarEl = must<HTMLElement>('toolbar');
    this.toolbarRo = new ResizeObserver(() => {
      // 툴바는 하단 34px에 고정 → 점유 높이 = 34 + 툴바 높이 + 여백 8(1줄일 때 기존 96px 유지)
      const h = Math.max(96, Math.round(34 + toolbarEl.getBoundingClientRect().height + 8));
      document.documentElement.style.setProperty('--hud-bottom', `${h}px`);
    });
    this.toolbarRo.observe(toolbarEl);
    this.on(this.pauseBtn, 'click', () => cb.onTogglePause());

    const speedGroup = must<HTMLElement>('speed-group');
    for (const sp of SPEEDS) {
      const b = el('button', 'btn speed', `${sp}x`);
      b.title = `배속 ${sp}x (-/= 키)`;
      this.on(b, 'click', () => cb.onSpeed(sp));
      speedGroup.appendChild(b);
      this.speedBtns.push(b);
    }

    this.on(must('btn-newmap'), 'click', () => {
      const raw = this.seedInput.value.trim();
      const n = raw === '' ? null : Number(raw);
      cb.onNewMap(
        n !== null && Number.isFinite(n) ? Math.floor(Math.abs(n)) : null,
        Number(this.mapSize.value) || 64,
        (this.mapPreset.value as MapPresetId) || 'standard',
      );
    });
    for (const size of MAP_SIZES) {
      const opt = el('option', undefined, `${size}×${size}`);
      opt.value = String(size);
      this.mapSize.appendChild(opt);
    }
    for (const id of MAP_PRESET_IDS) {
      const opt = el('option', undefined, MAP_PRESETS[id].name);
      opt.value = id;
      opt.title = MAP_PRESETS[id].description;
      this.mapPreset.appendChild(opt);
    }
    const goalList = must<HTMLElement>('goal-list');
    for (const g of GOALS) {
      const root = el('div', 'goal-item');
      root.dataset.stage = String(g.stage);
      root.title = g.description;
      const head = el('div', 'goal-head');
      const gname = el('span', 'gname');
      const badgeId = `badge_stage${Math.max(1, Math.min(6, g.stage))}` as BadgeFrameName;
      gname.append(makeUiIcon('goal-badge', badgeId), document.createTextNode(g.name));
      head.append(gname, el('span', 'gdesc', g.description));
      const line = el('div', 'goal-bar');
      const track = el('div', 'rtrack');
      const fill = el('div', 'rfill');
      track.appendChild(fill);
      const text = el('span', 'rbar-text mono', '0/0');
      line.append(track, text);
      root.append(head, line);
      goalList.appendChild(root);
      this.goalRows.set(g.id, { root, fill, text });
    }
    this.on(this.muteBtn, 'click', () => cb.onToggleMute());
    this.on(this.graphicsBtn, 'click', () => cb.onToggleGraphics());
    this.inspTitle.textContent = '';
    this.inspTitle.append(this.inspIcon, this.inspTitleText);
    const explore = must<HTMLElement>('explore-list');
    for (const res of EXPLORE_RESOURCES) {
      const row = el('div', 'explore-row');
      const name = el('span', 'explore-name');
      name.append(makeItemDot(res), document.createTextNode(ITEMS[res].name));
      const left = el('span', 'mono small muted', '-');
      const btn = el('button', 'btn small', '탐사');
      this.on(btn, 'click', () => cb.onExplore(res));
      row.append(name, left, btn);
      explore.appendChild(row);
      this.exploreRows.set(res, { btn, left });
    }
    this.on(must('btn-save'), 'click', () => cb.onSave());
    this.on(must('btn-reset'), 'click', () => cb.onReset());
    this.on(this.undoBtn, 'click', () => cb.onUndo());
    this.on(this.redoBtn, 'click', () => cb.onRedo());
    this.on(this.sandboxBtn, 'click', () => cb.onSandbox(!this.sandboxBtn.classList.contains('active')));
    this.on(this.exportBtn, 'click', () => cb.onExportBlueprint());
    this.on(must('btn-bp-import'), 'click', () => cb.onImportBlueprint());
    this.on(this.bottleneckChk, 'change', () => cb.onToggleBottlenecks(this.bottleneckChk.checked));

    const toolbar = must<HTMLElement>('toolbar');
    TOOL_ORDER.forEach((tool) => {
      const b = el('button', 'tool');
      const sw = el('span', 'swatch');
      const iconId = TOOL_ICONS[tool];
      sw.style.setProperty('--swatch', TOOL_SWATCH[tool]);
      sw.style.setProperty('--ic-pos', hudIconSlot(iconId).posCss);
      sw.dataset.icon = iconId;
      b.append(el('kbd', undefined, toolKeyLabel(tool)), sw, el('span', 'label', TOOL_LABELS[tool]), el('span', 'lock', '🔒'));
      b.title = TOOL_TITLES[tool];
      this.on(b, 'click', () => cb.onTool(tool));
      toolbar.appendChild(b);
      this.toolBtns.set(tool, b);
    });

    const table = must<HTMLTableElement>('stats-table');
    const head = el('tr');
    head.append(el('th', undefined, '아이템'), el('th', 'num', '재고'), el('th', 'num', '누적'), el('th', 'num', '/분'));
    table.appendChild(head);
    for (const id of ITEM_IDS) {
      const row = el('tr');
      const name = el('td');
      name.append(makeItemDot(id), document.createTextNode(ITEMS[id].name));
      const stock = el('td', 'num', '0');
      const total = el('td', 'num muted', '0');
      const rate = el('td', 'num', '0');
      row.append(name, stock, total, rate);
      table.appendChild(row);
      this.statCells.set(id, { stock, total, rate });
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.graph.width = Math.round(GRAPH_W * dpr);
    this.graph.height = Math.round(GRAPH_H * dpr);
    this.graph.style.width = `${GRAPH_W}px`;
    this.graph.style.height = `${GRAPH_H}px`;
    this.graphCtx = this.graph.getContext('2d');
    this.graphCtx?.setTransform(dpr, 0, 0, dpr, 0, 0);

    const list = must<HTMLElement>('research-list');
    for (const id of RESEARCH_IDS) {
      const spec = RESEARCH[id];
      const root = el('div', 'research-item');
      const header = el('div', 'research-head');
      const status = el('span', 'rstatus');
      const rname = el('span', 'rname');
      rname.append(makeUiIcon('research-icon', RESEARCH_ICONS[id]), document.createTextNode(spec.name));
      header.append(rname, status);
      const desc = el('div', 'rdesc', spec.description + (spec.requires.length ? ` (선행: ${spec.requires.map((r) => RESEARCH[r].name).join(', ')})` : ''));
      const bars: ResearchRow['bars'] = [];
      const barBox = el('div', 'rbars');
      for (const item of ITEM_IDS) {
        const need = spec.cost[item];
        if (need === undefined) continue;
        const line = el('div', 'rbar');
        const label = el('span', 'rbar-label');
        label.append(makeItemDot(item), document.createTextNode(ITEMS[item].name));
        const track = el('div', 'rtrack');
        const fill = el('div', 'rfill');
        track.appendChild(fill);
        const text = el('span', 'rbar-text mono', `0/${need}`);
        line.append(label, track, text);
        barBox.appendChild(line);
        bars.push({ item, need, fill, text });
      }
      const button = el('button', 'btn small', '연구 시작');
      this.on(button, 'click', () => cb.onResearch(button.dataset.action === 'stop' ? null : id));
      root.append(header, desc, barBox, button);
      list.appendChild(root);
      this.researchRows.set(id, { root, status, button, bars });
    }

    this.on(must('insp-rotate'), 'click', () => cb.onRotateSelected());
    this.on(must('insp-remove'), 'click', () => cb.onRemoveSelected());
  }

  private on(target: EventTarget, type: string, fn: (e: Event) => void): void {
    target.addEventListener(type, fn);
    this.cleanups.push(() => target.removeEventListener(type, fn));
  }

  dispose(): void {
    for (const c of this.cleanups) c();
    this.cleanups.length = 0;
    this.topbarRo.disconnect();
    this.toolbarRo.disconnect();
    window.clearTimeout(this.toastTimer);
  }

  setSeed(seed: number): void {
    this.seedInput.value = String(seed);
  }

  setMapSize(size: number): void {
    this.mapSize.value = String(size);
  }

  setPreset(preset: MapPresetId): void {
    this.mapPreset.value = preset;
  }

  setMuted(muted: boolean): void {
    this.muteBtn.textContent = muted ? '🔇 소리 끔' : '🔊 소리';
    this.muteBtn.classList.toggle('active', !muted);
  }

  setHudIconSheet(url: string | null): void {
    if (url) document.documentElement.style.setProperty('--hud-sheet', `url("${url}")`);
    else document.documentElement.style.removeProperty('--hud-sheet');
  }

  setGraphicsMode(mode: GraphicsMode, assets: AtlasStatus): void {
    document.documentElement.dataset.graphics = mode;
    document.documentElement.dataset.assets = assets;
    if (mode === 'classic') {
      this.graphicsBtn.textContent = '◻ 클래식';
      this.graphicsBtn.classList.remove('active');
    } else if (assets === 'failed') {
      this.graphicsBtn.textContent = '◻ 폴백';
      this.graphicsBtn.classList.remove('active');
    } else if (assets === 'ready') {
      this.graphicsBtn.textContent = '🎨 스프라이트';
      this.graphicsBtn.classList.add('active');
    } else {
      this.graphicsBtn.textContent = '🎨 로딩…';
      this.graphicsBtn.classList.add('active');
    }
  }

  toast(message: string, ms = 1800): void {
    if (!message) return;
    const now = performance.now();
    this.toastLines = this.toastLines.filter((l) => l.until > now && l.text !== message);
    this.toastLines.push({ text: message, until: now + ms });
    if (this.toastLines.length > 3) this.toastLines.splice(0, this.toastLines.length - 3);
    this.renderToast();
  }

  private renderToast(): void {
    const now = performance.now();
    this.toastLines = this.toastLines.filter((l) => l.until > now);
    window.clearTimeout(this.toastTimer);
    if (this.toastLines.length === 0) {
      this.toastEl.classList.remove('show');
      return;
    }
    this.toastEl.textContent = this.toastLines.map((l) => l.text).join('\n');
    this.toastEl.classList.add('show');
    const next = Math.min(...this.toastLines.map((l) => l.until));
    this.toastTimer = window.setTimeout(() => this.renderToast(), Math.max(16, next - now));
  }

  update(engine: SimulationEngine, state: InteractionState, history: CommandHistory): void {
    const world = engine.world;
    this.pauseBtn.textContent = state.paused ? '▶ 재개' : '⏸ 일시정지';
    this.pauseBtn.classList.toggle('active', state.paused);
    this.speedBtns.forEach((b, i) => b.classList.toggle('active', SPEEDS[i] === state.speed));
    this.clock.textContent = `${formatClock(world.tick)} · tick ${world.tick}`;
    this.undoBtn.disabled = !history.canUndo;
    this.undoBtn.title = history.canUndo ? `실행 취소: ${history.undoLabel} (Ctrl+Z)` : '실행 취소 (Ctrl+Z)';
    this.redoBtn.disabled = !history.canRedo;
    this.redoBtn.title = history.canRedo ? `다시 실행: ${history.redoLabel} (Ctrl+Y)` : '다시 실행 (Ctrl+Y)';
    this.sandboxBtn.classList.toggle('active', world.sandbox);
    this.sandboxBtn.textContent = world.sandbox ? '샌드박스 켬' : '샌드박스 끔';
    this.modeBadge.textContent = `${world.sandbox ? '샌드박스' : '진행 모드'} · ${MAP_PRESETS[world.preset].name}`;
    this.modeBadge.title = `맵 프리셋: ${MAP_PRESETS[world.preset].name} (${MAP_PRESETS[world.preset].description})`;
    this.modeBadge.dataset.mode = world.sandbox ? 'sandbox' : 'progression';
    this.exportBtn.disabled = state.paste === null;
    this.bottleneckChk.checked = state.showBottlenecks;

    this.updateToolbar(engine, state);
    for (const id of ITEM_IDS) {
      const cells = this.statCells.get(id)!;
      cells.stock.textContent = String(world.inventory[id]);
      cells.total.textContent = String(world.stats.delivered[id]);
      cells.rate.textContent = String(deliveryRatePerMinute(world, id));
    }
    this.updateGraph(engine);
    this.updateBottlenecks(engine);
    this.updatePower(engine);
    this.updateResearch(engine);
    this.updateGoals(engine);
    this.updateExplore(engine);
    this.updateInspector(engine, state);
  }

  /** 목표 패널: 현재 단계(미달성 목표가 남은 최저 단계)의 목표만 진행률과 함께 표시 */
  private updateGoals(engine: SimulationEngine): void {
    const world = engine.world;
    const stage = currentGoalStage(world);
    const done = world.goals.completed.length;
    this.goalCount.textContent = `${done}/${GOALS.length}`;
    const note =
      stage === null
        ? '모든 목표를 달성했습니다.'
        : `${stage}단계 · ${GOAL_STAGE_NAMES[stage] ?? ''}${world.sandbox ? ' (샌드박스: 목표 진행 일시정지)' : ''}`;
    if (this.goalNote.textContent !== note) this.goalNote.textContent = note;
    for (const g of GOALS) {
      const row = this.goalRows.get(g.id)!;
      const visible = stage !== null && g.stage === stage;
      row.root.hidden = !visible;
      if (!visible) continue;
      const completed = isGoalCompleted(world, g.id);
      row.root.dataset.status = completed ? 'done' : 'open';
      const p = engine.goalProgress(g);
      row.fill.style.width = `${p.target > 0 ? (p.current / p.target) * 100 : 100}%`;
      row.text.textContent = completed ? '달성' : `${p.current}/${p.target}`;
    }
  }

  private updateExplore(engine: SimulationEngine): void {
    const totals = remainingByResource(engine.world);
    for (const res of EXPLORE_RESOURCES) {
      const row = this.exploreRows.get(res)!;
      const left = totals[res];
      row.left.textContent = left >= 10000 ? `${(left / 1000).toFixed(0)}k` : String(left);
      const cost = engine.explorationCost(res, left);
      const free = Object.keys(cost).length === 0;
      const shortage = engine.shortageOf(cost);
      row.btn.disabled = shortage !== null;
      row.btn.textContent = free ? '탐사(무료)' : '탐사';
      const title = `새 ${ITEMS[res].name} 패치 탐사 — 비용: ${engine.sandbox ? '무료(샌드박스)' : formatCost(cost)}${shortage ? `\n${shortage}` : ''}`;
      if (row.btn.title !== title) row.btn.title = title;
    }
  }

  private updateToolbar(engine: SimulationEngine, state: InteractionState): void {
    for (const [tool, b] of this.toolBtns) {
      b.classList.toggle('active', toolMatches(state.tool, tool));
      if (tool === 'wire') {
        const locked = !engine.isWireUnlocked();
        const poor = !locked && !engine.canAfford(WIRE_COST);
        b.classList.toggle('locked', locked);
        b.classList.toggle('poor', poor);
        let title = TOOL_TITLES.wire;
        if (!engine.sandbox) title += `\n비용: ${formatCost(WIRE_COST)} / 칸`;
        if (locked) title += `\n🔒 연구 필요: ${RESEARCH.circuit_network.name}`;
        else if (poor) title += `\n${engine.shortageOf(WIRE_COST) ?? ''}`;
        if (b.title !== title) b.title = title;
        continue;
      }
      const kind = toolBuildingKind(tool);
      if (kind === null) continue;
      const locked = !engine.isUnlocked(kind);
      const cost = engine.costOf(kind);
      const poor = !locked && !engine.canAfford(cost);
      b.classList.toggle('locked', locked);
      b.classList.toggle('poor', poor);
      let title = TOOL_TITLES[tool];
      if (!engine.sandbox) title += `\n비용: ${formatCost(cost)}${tool === 'tunnel' ? ' (입구·출구 각각)' : ''}`;
      if (locked) {
        const r = engine.canPlace(kind, -1, -1);
        if (!r.ok) title += `\n🔒 ${r.reason}`;
      } else if (poor) {
        title += `\n${engine.shortageOf(cost) ?? ''}`;
      }
      if (b.title !== title) b.title = title;
    }
  }

  /** 최근 10분 처리량 그래프(10초 버킷 → 분당 환산). 데이터가 있는 아이템만 표시. */
  private updateGraph(engine: SimulationEngine): void {
    const ctx = this.graphCtx;
    if (!ctx) return;
    const world = engine.world;
    ctx.clearRect(0, 0, GRAPH_W, GRAPH_H);
    ctx.fillStyle = '#11161d';
    ctx.fillRect(0, 0, GRAPH_W, GRAPH_H);
    let max = 0;
    let legend = '';
    const shown: ItemId[] = [];
    for (const id of ITEM_IDS) {
      const h = world.stats.history[id];
      let any = false;
      for (let i = 0; i < h.length; i++) {
        const v = h[i]! * 6;
        if (v > 0) any = true;
        if (v > max) max = v;
      }
      if (any) {
        shown.push(id);
        legend += id + ',';
      }
    }
    // 격자(1분 간격 세로선)
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let m = 1; m < 10; m++) {
      const x = (m / 10) * GRAPH_W + 0.5;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, GRAPH_H);
    }
    ctx.stroke();
    if (max > 0) {
      const top = max * 1.1;
      const n = world.stats.history.gear.length;
      for (const id of shown) {
        const data = deliveryHistory(world, id, this.histScratch);
        ctx.strokeStyle = ITEMS[id].color;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const x = (i / (n - 1)) * (GRAPH_W - 2) + 1;
          const y = GRAPH_H - 2 - ((data[i]! * 6) / top) * (GRAPH_H - 6);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.fillStyle = '#8a96a6';
      ctx.font = '10px system-ui, sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillText(`최대 ${Math.round(max)}/분`, 4, 3);
    } else {
      ctx.fillStyle = '#5c6775';
      ctx.font = '11px system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText('허브 납품 기록 없음', 8, GRAPH_H / 2);
    }
    if (legend !== this.legendKey) {
      this.legendKey = legend;
      this.graphLegend.textContent = '';
      for (const id of shown) {
        const item = el('span', 'legend-item');
        item.append(makeItemDot(id), document.createTextNode(ITEMS[id].name));
        this.graphLegend.appendChild(item);
      }
    }
  }

  private updateBottlenecks(engine: SimulationEngine): void {
    let blocked = 0;
    let starved = 0;
    let energy = 0;
    let signal = 0;
    let other = 0;
    for (const b of engine.world.buildingList) {
      if (!isMinerKind(b.kind) && !isMachineKind(b.kind)) continue;
      const code = engine.bottleneckOf(b);
      if (code === MachineStatus.WORKING) continue;
      if (code === MachineStatus.OUTPUT_BLOCKED) blocked++;
      else if (code === MachineStatus.INPUT_STARVED) starved++;
      else if (code === MachineStatus.NO_POWER || code === MachineStatus.NO_FUEL) energy++;
      else if (code === MachineStatus.DISABLED) signal++;
      else other++;
    }
    const total = blocked + starved + energy + signal + other;
    this.bottleneckSummary.textContent =
      total === 0
        ? '대기 중인 설비 없음'
        : `출력 막힘 ${blocked} · 입력 부족 ${starved} · 전력/연료 ${energy}${signal ? ` · 신호 정지 ${signal}` : ''}${other ? ` · 기타 ${other}` : ''}`;
  }

  private updatePower(engine: SimulationEngine): void {
    const p = engine.powerStats;
    const pct = Math.round(p.satisfaction * 100);
    this.powerSat.textContent = p.demand === 0 ? '수요 없음' : `${pct}%`;
    this.powerFill.style.width = `${p.demand === 0 ? 100 : pct}%`;
    this.powerFill.dataset.level = p.satisfaction >= 0.999 ? 'ok' : p.satisfaction >= 0.5 ? 'low' : 'bad';
    this.powerSupply.textContent = `${p.supply} / ${p.demand}`;
    this.powerGrids.textContent = p.unpowered > 0 ? `${p.grids} (미연결 설비 ${p.unpowered})` : String(p.grids);
  }

  private updateResearch(engine: SimulationEngine): void {
    const state = engine.world.research;
    let done = 0;
    for (const id of RESEARCH_IDS) {
      const row = this.researchRows.get(id)!;
      const st = researchStatus(state, id);
      if (st === 'done') done++;
      row.root.dataset.status = st;
      row.status.textContent = st === 'active' || st === 'available' ? `${RESEARCH_STATUS_LABELS[st]} · ${Math.floor(researchFraction(state, id) * 100)}%` : RESEARCH_STATUS_LABELS[st];
      const prog = state.progress[id];
      for (const bar of row.bars) {
        const have = st === 'done' ? bar.need : Math.min(bar.need, prog[bar.item] ?? 0);
        bar.fill.style.width = `${(have / bar.need) * 100}%`;
        bar.text.textContent = `${have}/${bar.need}`;
      }
      row.button.hidden = st === 'done';
      row.button.disabled = st === 'locked';
      row.button.textContent = st === 'active' ? '연구 중지' : '연구 시작';
      row.button.dataset.action = st === 'active' ? 'stop' : 'start';
    }
    this.researchNote.textContent =
      done === RESEARCH_IDS.length
        ? '모든 연구를 완료했습니다.'
        : state.active
          ? `허브 재고에서 '${RESEARCH[state.active].name}' 연구에 자동 투입합니다(${done}/${RESEARCH_IDS.length} 완료).`
          : `연구를 선택하면 허브 재고에서 재료를 투입합니다(${done}/${RESEARCH_IDS.length} 완료).`;
  }

  private updateInspector(engine: SimulationEngine, state: InteractionState): void {
    const b = state.selectedId !== null ? engine.getBuilding(state.selectedId) : null;
    if (!b) {
      this.inspector.hidden = true;
      this.recipeKey = '';
      this.configKey = '';
      this.syncInspectorBottom();
      return;
    }
    this.inspector.hidden = false;
    const spec = BUILDINGS[b.kind];
    this.inspIcon.style.setProperty('--ic-pos', hudIconSlot(b.kind).posCss);
    this.inspIcon.dataset.icon = b.kind;
    this.inspTitleText.textContent = spec.name;
    this.inspBody.textContent = '';
    for (const [k, v] of this.describe(engine, b)) {
      const row = el('div', 'kv');
      row.append(el('span', 'k', k), el('span', 'v', v));
      this.inspBody.appendChild(row);
    }
    must<HTMLButtonElement>('insp-rotate').disabled = !spec.rotatable;
    must<HTMLButtonElement>('insp-remove').disabled = !spec.removable;
    this.updateConfig(engine, b);
    this.updateRecipes(engine, b);
    this.syncInspectorBottom();
  }

  /** 연구 패널이 인스펙터와 겹치지 않도록 인스펙터 하단(또는 상단 바 아래) 위치를 CSS 변수로 전달 */
  private syncInspectorBottom(): void {
    const bottom = this.inspector.hidden ? must<HTMLElement>('topbar').getBoundingClientRect().bottom : this.inspector.getBoundingClientRect().bottom;
    const v = `${Math.round(bottom)}px`;
    if (v !== this.inspBottom) {
      this.inspBottom = v;
      document.documentElement.style.setProperty('--insp-bottom', v);
    }
  }

  private updateRecipes(engine: SimulationEngine, b: BuildingEntity): void {
    const key = `${b.id}:${b.recipe ?? ''}:${engine.world.research.completed.length}:${engine.sandbox}`;
    if (key === this.recipeKey) return;
    this.recipeKey = key;
    this.inspRecipes.textContent = '';
    if (!isMachineKind(b.kind)) return;
    if (b.kind === 'furnace') {
      const auto = el('button', 'btn small', '자동');
      auto.classList.toggle('active', b.recipe === null);
      auto.title = '처음 들어온 광석으로 레시피를 자동 고정';
      auto.addEventListener('click', () => this.cb.onRecipe(null));
      this.inspRecipes.appendChild(auto);
    }
    for (const r of recipesFor(b.kind)) {
      const lock = engine.recipeLockReason(r.id);
      const btn = el('button', 'btn small', lock ? `🔒 ${r.name}` : r.name);
      btn.classList.toggle('active', b.recipe === r.id);
      btn.disabled = lock !== null;
      btn.title = lock ?? `${formatCost(r.inputs)} → ${formatCost(r.outputs)} (${r.ticks}틱)`;
      btn.addEventListener('click', () => this.cb.onRecipe(r.id));
      this.inspRecipes.appendChild(btn);
    }
  }

  /** 설정 컨트롤(설정값이 바뀔 때만 DOM 재구성 → 사용자 조작 중 포커스 유지) */
  private updateConfig(engine: SimulationEngine, b: BuildingEntity): void {
    const cfg = engine.configOf(b);
    const key = `${b.id}:${JSON.stringify(cfg)}`;
    if (key === this.configKey) return;
    this.configKey = key;
    const box = this.inspConfig;
    box.textContent = '';
    const field = (label: string, control: HTMLElement): void => {
      const row = el('label', 'cfg-row');
      row.append(el('span', 'k', label), control);
      box.appendChild(row);
    };
    if (cfg.filter !== undefined) {
      const sel = el('select', 'cfg-input');
      const none = el('option', undefined, b.kind === 'requester_chest' ? '(미지정)' : b.kind === 'filter_splitter' ? '(없음 · 일반 분배)' : '(전체)');
      none.value = '';
      sel.appendChild(none);
      for (const id of ITEM_IDS) {
        const opt = el('option', undefined, ITEMS[id].name);
        opt.value = id;
        sel.appendChild(opt);
      }
      sel.value = cfg.filter ?? '';
      sel.addEventListener('change', () => this.cb.onConfigure({ filter: sel.value === '' ? null : (sel.value as ItemId) }));
      field(
        b.kind === 'belt_sensor' ? '감지 아이템' : b.kind === 'chest_sensor' ? '집계 아이템' : b.kind === 'filter_splitter' ? '선별 아이템(정면)' : '요청 아이템',
        sel,
      );
    }
    if (cfg.gateOp !== undefined) {
      const sel = el('select', 'cfg-input');
      for (const op of GATE_OPS) {
        const opt = el('option', undefined, GATE_OP_LABELS[op]);
        opt.value = op;
        sel.appendChild(opt);
      }
      sel.value = cfg.gateOp;
      sel.addEventListener('change', () => this.cb.onConfigure({ gateOp: sel.value as GateOp }));
      field('연산', sel);
    }
    if (cfg.amount !== undefined) {
      const input = el('input', 'cfg-input');
      input.type = 'number';
      input.min = '0';
      input.max = String(b.kind === 'requester_chest' ? CHEST_CAPACITY : GATE_CONST_MAX);
      input.step = '1';
      input.value = String(cfg.amount);
      input.addEventListener('change', () => {
        const raw = input.value.trim();
        const n = raw === '' ? Number.NaN : Math.floor(Number(raw));
        if (!this.cb.onConfigure({ amount: Number.isFinite(n) ? n : -1 })) {
          input.value = String(b.amount);
        }
      });
      field(b.kind === 'requester_chest' ? '요청 수량' : '비교 상수 K', input);
    }
    if (cfg.control !== undefined) {
      const sel = el('select', 'cfg-input');
      CONTROL_LABELS.forEach((label, i) => {
        const opt = el('option', undefined, label);
        opt.value = String(i);
        sel.appendChild(opt);
      });
      sel.value = String(cfg.control);
      sel.addEventListener('change', () => this.cb.onConfigure({ control: Number(sel.value) as ControlMode }));
      field('신호 제어', sel);
    }
  }

  private powerRows(engine: SimulationEngine, b: BuildingEntity, rows: Array<[string, string]>): void {
    const g = engine.powerGridOf(b);
    if (!g) {
      rows.push(['전력망', b.kind === 'pole' ? '-' : '미연결(전신주 공급 영역 밖)']);
      return;
    }
    rows.push(['전력망', `#${g.id} (전신주 ${g.poles.length})`]);
    rows.push(['공급 / 수요', `${g.supply} / ${g.demand}`]);
    rows.push(['만족도', `${Math.round(g.satisfaction * 100)}%`]);
  }

  private statusText(engine: SimulationEngine, b: BuildingEntity): string {
    const code = engine.statusOf(b);
    const label = MACHINE_STATUS_LABELS[code] ?? '?';
    if (code === MachineStatus.WORKING) return b.active ? label : '대기';
    const sec = Math.floor(b.idleTicks / TPS);
    return sec > 0 ? `${label} (${sec}초)` : label;
  }

  private describe(engine: SimulationEngine, b: BuildingEntity): Array<[string, string]> {
    const rows: Array<[string, string]> = [['위치', `(${b.x}, ${b.y})`]];
    if (BUILDINGS[b.kind].rotatable) rows.push(['방향', DIR_NAMES[b.dir] ?? '?']);
    switch (b.kind) {
      case 'belt':
      case 'fast_belt':
      case 'splitter':
        rows.push(['운반', b.item ? ITEMS[b.item].name : '없음']);
        if (b.kind === 'splitter') rows.push(['다음 출력', b.splitterToggle === 0 ? '좌측' : '우측']);
        if (b.kind === 'fast_belt') rows.push(['속도', '4틱/칸 (분당 300)']);
        break;
      case 'filter_splitter':
        rows.push(['운반', b.item ? ITEMS[b.item].name : '없음']);
        rows.push(['선별(정면)', b.filter ? ITEMS[b.filter].name : '없음(일반 분배)']);
        rows.push(['다음 측면 출력', b.splitterToggle === 0 ? '좌측' : '우측']);
        break;
      case 'belt_sensor':
        rows.push(['운반', b.item ? ITEMS[b.item].name : '없음']);
        rows.push(['판독', sensorReads(b) ? '1 (감지)' : '0']);
        break;
      case 'chest_sensor': {
        const fx = b.x + [0, 1, 0, -1][b.dir]!;
        const fy = b.y + [-1, 0, 1, 0][b.dir]!;
        const target = engine.getBuildingAt(fx, fy);
        rows.push(['대상(정면)', target ? `${BUILDINGS[target.kind].name} (${fx}, ${fy})` : '없음']);
        rows.push(['판독', `${chestSensorReading(engine.world, b)}${b.filter ? ` (${ITEMS[b.filter].name})` : ' (총량)'}`]);
        break;
      }
      case 'logic_gate': {
        const net = (x: number, y: number) => (engine.signals.networkAt(x, y) >= 0 ? String(engine.signalAt(x, y)) : '미연결');
        const l = (b.dir + 3) & 3;
        const r = (b.dir + 1) & 3;
        const DXS = [0, 1, 0, -1];
        const DYS = [-1, 0, 1, 0];
        rows.push(['입력 A(좌)', net(b.x + DXS[l]!, b.y + DYS[l]!)]);
        rows.push(['입력 B(우)', net(b.x + DXS[r]!, b.y + DYS[r]!)]);
        rows.push(['출력(정면)', `${b.signal} → ${net(b.x + DXS[b.dir]!, b.y + DYS[b.dir]!)}`]);
        break;
      }
      case 'drone_port': {
        let docked = 0;
        let flying = 0;
        let energy = 0;
        let count = 0;
        for (const d of engine.world.drones) {
          if (d.port !== b.id) continue;
          count++;
          energy += d.energy;
          if (d.phase === 0) docked++;
          else flying++;
        }
        rows.push(['드론', `${count}기 (대기 ${docked} · 비행 ${flying})`]);
        rows.push(['평균 에너지', count ? `${Math.round((energy / count / DRONE_ENERGY_MAX) * 100)}%` : '-']);
        this.powerRows(engine, b, rows);
        break;
      }
      case 'provider_chest':
      case 'requester_chest':
        rows.push(['보관', `${stackTotal(b.output)} / ${CHEST_CAPACITY}`]);
        rows.push(['내용', formatStacks(b.output)]);
        if (b.kind === 'requester_chest') rows.push(['요청', b.filter ? `${ITEMS[b.filter].name} ${b.amount}개` : '미지정']);
        break;
      case 'tunnel_in':
      case 'tunnel_out': {
        rows.push(['운반', b.item ? ITEMS[b.item].name : '없음']);
        const partner = engine.tunnelPartnerOf(b);
        rows.push([b.kind === 'tunnel_in' ? '출구' : '입구', partner ? `(${partner.x}, ${partner.y})` : '미연결']);
        break;
      }
      case 'chest':
        rows.push(['보관', `${stackTotal(b.output)} / ${CHEST_CAPACITY}`]);
        rows.push(['내용', formatStacks(b.output)]);
        break;
      case 'miner':
      case 'electric_miner': {
        const dep = engine.depositAt(b.x, b.y);
        rows.push(['자원', dep ? ITEMS[dep.resource].name : '없음']);
        if (dep) rows.push(['매장량', engine.sandbox ? `${dep.remaining} / ${dep.capacity} (샌드박스 무한)` : `${dep.remaining} / ${dep.capacity}`]);
        rows.push(['상태', this.statusText(engine, b)]);
        rows.push(['출력', formatStacks(b.output)]);
        if (b.kind === 'electric_miner') this.powerRows(engine, b, rows);
        break;
      }
      case 'furnace':
      case 'assembler':
      case 'electric_assembler':
      case 'advanced_assembler': {
        const recipe = b.recipe ? RECIPES[b.recipe] : null;
        rows.push(['레시피', recipe ? recipe.name : '자동(미정)']);
        rows.push(['상태', this.statusText(engine, b)]);
        if (recipe) rows.push(['진행', `${Math.min(100, Math.round((b.progress / recipe.ticks) * 100))}%`]);
        rows.push(['입력', formatStacks(b.input)]);
        rows.push(['출력', formatStacks(b.output)]);
        if (b.kind === 'furnace') rows.push(['잔여 연료', `${b.fuelTicks}틱`]);
        if (b.kind === 'electric_assembler' || b.kind === 'advanced_assembler') this.powerRows(engine, b, rows);
        if (b.kind === 'advanced_assembler') {
          const DXS = [0, 1, 0, -1];
          const DYS = [-1, 0, 1, 0];
          const fx = b.dir === 1 || b.dir === 2 ? b.x + 1 : b.x;
          const fy = b.dir === 2 || b.dir === 3 ? b.y + 1 : b.y;
          rows.push(['출력 포트', `(${fx + DXS[b.dir]!}, ${fy + DYS[b.dir]!})`]);
        }
        break;
      }
      case 'generator':
        rows.push(['상태', b.active ? `발전 중 (${BUILDINGS.generator.powerSupply})` : '대기']);
        rows.push(['석탄', String(b.input.coal ?? 0)]);
        rows.push(['잔여 연소', `${b.fuelTicks}틱`]);
        this.powerRows(engine, b, rows);
        break;
      case 'pole':
        this.powerRows(engine, b, rows);
        break;
      case 'hub': {
        let total = 0;
        let stock = 0;
        for (const id of ITEM_IDS) {
          total += engine.world.stats.delivered[id];
          stock += engine.world.inventory[id];
        }
        rows.push(['총 납품', String(total)]);
        rows.push(['재고 합계', String(stock)]);
        break;
      }
    }
    if (engine.hasWire(b.x, b.y) || b.control !== 0) {
      const net = engine.signals.networkAt(b.x, b.y);
      rows.push(['신호선', net >= 0 ? `네트워크 #${net} · 값 ${engine.signalAt(b.x, b.y)}` : b.kind === 'logic_gate' ? '절연(게이트 칸)' : '없음']);
    }
    if (b.control !== 0) rows.push(['신호 제어', engine.world.signalOff[b.y * engine.world.width + b.x] === 1 ? '정지' : '가동']);
    if (!engine.sandbox && BUILDINGS[b.kind].removable) rows.push(['철거 환불', formatCost(engine.costOf(b.kind))]);
    return rows;
  }
}
