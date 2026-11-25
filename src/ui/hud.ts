import { BUILDINGS, CHEST_CAPACITY, ITEMS, ITEM_IDS, RECIPES, RESEARCH, RESEARCH_IDS, TPS, isMachineKind, isMinerKind, recipesFor } from '../sim/registry';
import { MACHINE_STATUS_LABELS, MachineStatus, deliveryHistory, deliveryRatePerMinute, stackTotal } from '../sim/production';
import { formatCost, researchFraction, researchStatus } from '../sim/research';
import type { ResearchStatus } from '../sim/research';
import type { SimulationEngine } from '../sim/engine';
import type { CommandHistory } from '../sim/history';
import type { BuildingEntity, ItemId, ItemStacks, RecipeId, ResearchId } from '../sim/types';
import { TOOL_ORDER, toolBuildingKind, toolKeyLabel, toolMatches } from '../input/controller';
import type { InteractionState, ToolId } from '../input/controller';

export const SPEEDS: readonly number[] = [1, 2, 4];

const DIR_NAMES = ['북', '동', '남', '서'];
const TOOL_LABELS: Record<ToolId, string> = {
  belt: '벨트',
  splitter: BUILDINGS.splitter.name,
  tunnel: '지하 벨트',
  chest: '상자',
  miner: BUILDINGS.miner.name,
  furnace: BUILDINGS.furnace.name,
  assembler: BUILDINGS.assembler.name,
  electric_miner: BUILDINGS.electric_miner.name,
  electric_assembler: BUILDINGS.electric_assembler.name,
  generator: '발전기',
  pole: BUILDINGS.pole.name,
  blueprint: '청사진',
  remove: '철거',
};
const TOOL_SWATCH: Record<ToolId, string> = {
  belt: '#d6b13a',
  splitter: '#3b6a8f',
  tunnel: '#8a6d2a',
  chest: '#8b6a3e',
  miner: '#a8925f',
  furnace: '#ff8a3a',
  assembler: '#9fc1de',
  electric_miner: '#d8c26a',
  electric_assembler: '#7fd1ff',
  generator: '#c95b3c',
  pole: '#b8a07a',
  blueprint: '#6ec6ff',
  remove: '#ff6b6b',
};
const TOOL_TITLES: Record<ToolId, string> = {
  belt: BUILDINGS.belt.description,
  splitter: BUILDINGS.splitter.description,
  tunnel: '입구를 놓으면 다음 클릭은 출구(같은 방향, 사이 최대 4칸)가 됩니다.',
  chest: BUILDINGS.chest.description,
  miner: BUILDINGS.miner.description,
  furnace: BUILDINGS.furnace.description,
  assembler: BUILDINGS.assembler.description,
  electric_miner: BUILDINGS.electric_miner.description,
  electric_assembler: BUILDINGS.electric_assembler.description,
  generator: BUILDINGS.generator.description,
  pole: BUILDINGS.pole.description,
  blueprint: '드래그로 영역을 선택해 복사합니다. 이후 클릭으로 붙여넣기, R 회전, Esc/우클릭 취소.',
  remove: '드래그로 연속 철거(우클릭도 가능). 진행 모드에서는 건설 비용을 환불합니다.',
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
  onNewMap(seed: number | null): void;
  onSave(): void;
  onReset(): void;
  onRecipe(recipe: RecipeId | null): void;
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
  private readonly cleanups: Array<() => void> = [];
  private readonly histScratch: number[] = [];
  private recipeKey = '';
  private legendKey = '';
  private toastTimer = 0;

  constructor(private readonly cb: HudCallbacks) {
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
      cb.onNewMap(n !== null && Number.isFinite(n) ? Math.floor(Math.abs(n)) : null);
    });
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
      sw.style.background = TOOL_SWATCH[tool];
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
      const dot = el('span', 'dot');
      dot.style.background = ITEMS[id].color;
      name.append(dot, document.createTextNode(ITEMS[id].name));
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
      header.append(el('span', 'rname', spec.name), status);
      const desc = el('div', 'rdesc', spec.description + (spec.requires.length ? ` (선행: ${spec.requires.map((r) => RESEARCH[r].name).join(', ')})` : ''));
      const bars: ResearchRow['bars'] = [];
      const barBox = el('div', 'rbars');
      for (const item of ITEM_IDS) {
        const need = spec.cost[item];
        if (need === undefined) continue;
        const line = el('div', 'rbar');
        const label = el('span', 'rbar-label');
        const dot = el('span', 'dot');
        dot.style.background = ITEMS[item].color;
        label.append(dot, document.createTextNode(ITEMS[item].name));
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
    window.clearTimeout(this.toastTimer);
  }

  setSeed(seed: number): void {
    this.seedInput.value = String(seed);
  }

  toast(message: string, ms = 1800): void {
    if (!message) return;
    this.toastEl.textContent = message;
    this.toastEl.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('show'), ms);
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
    this.modeBadge.textContent = world.sandbox ? '샌드박스' : '진행 모드';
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
    this.updateInspector(engine, state);
  }

  private updateToolbar(engine: SimulationEngine, state: InteractionState): void {
    for (const [tool, b] of this.toolBtns) {
      b.classList.toggle('active', toolMatches(state.tool, tool));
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
        const dot = el('span', 'dot');
        dot.style.background = ITEMS[id].color;
        item.append(dot, document.createTextNode(ITEMS[id].name));
        this.graphLegend.appendChild(item);
      }
    }
  }

  private updateBottlenecks(engine: SimulationEngine): void {
    let blocked = 0;
    let starved = 0;
    let energy = 0;
    let other = 0;
    for (const b of engine.world.buildingList) {
      if (!isMinerKind(b.kind) && !isMachineKind(b.kind)) continue;
      const code = engine.bottleneckOf(b);
      if (code === MachineStatus.WORKING) continue;
      if (code === MachineStatus.OUTPUT_BLOCKED) blocked++;
      else if (code === MachineStatus.INPUT_STARVED) starved++;
      else if (code === MachineStatus.NO_POWER || code === MachineStatus.NO_FUEL) energy++;
      else other++;
    }
    const total = blocked + starved + energy + other;
    this.bottleneckSummary.textContent =
      total === 0 ? '대기 중인 설비 없음' : `출력 막힘 ${blocked} · 입력 부족 ${starved} · 전력/연료 ${energy}${other ? ` · 기타 ${other}` : ''}`;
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
      return;
    }
    this.inspector.hidden = false;
    const spec = BUILDINGS[b.kind];
    this.inspTitle.textContent = spec.name;
    this.inspBody.textContent = '';
    for (const [k, v] of this.describe(engine, b)) {
      const row = el('div', 'kv');
      row.append(el('span', 'k', k), el('span', 'v', v));
      this.inspBody.appendChild(row);
    }
    must<HTMLButtonElement>('insp-rotate').disabled = !spec.rotatable;
    must<HTMLButtonElement>('insp-remove').disabled = !spec.removable;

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
      case 'splitter':
        rows.push(['운반', b.item ? ITEMS[b.item].name : '없음']);
        if (b.kind === 'splitter') rows.push(['다음 출력', b.splitterToggle === 0 ? '좌측' : '우측']);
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
        const res = engine.resourceAt(b.x, b.y);
        rows.push(['자원', res ? ITEMS[res].name : '없음']);
        rows.push(['상태', this.statusText(engine, b)]);
        rows.push(['출력', formatStacks(b.output)]);
        if (b.kind === 'electric_miner') this.powerRows(engine, b, rows);
        break;
      }
      case 'furnace':
      case 'assembler':
      case 'electric_assembler': {
        const recipe = b.recipe ? RECIPES[b.recipe] : null;
        rows.push(['레시피', recipe ? recipe.name : '자동(미정)']);
        rows.push(['상태', this.statusText(engine, b)]);
        if (recipe) rows.push(['진행', `${Math.min(100, Math.round((b.progress / recipe.ticks) * 100))}%`]);
        rows.push(['입력', formatStacks(b.input)]);
        rows.push(['출력', formatStacks(b.output)]);
        if (b.kind === 'furnace') rows.push(['잔여 연료', `${b.fuelTicks}틱`]);
        if (b.kind === 'electric_assembler') this.powerRows(engine, b, rows);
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
    if (!engine.sandbox && BUILDINGS[b.kind].removable) rows.push(['철거 환불', formatCost(engine.costOf(b.kind))]);
    return rows;
  }
}
