import { BUILDINGS, CHEST_CAPACITY, ITEMS, ITEM_IDS, RECIPES, TPS, recipesFor } from '../sim/registry';
import { deliveryRatePerMinute, stackTotal } from '../sim/production';
import { isMachineKind } from '../sim/registry';
import type { SimulationEngine } from '../sim/engine';
import type { BuildingEntity, ItemId, ItemStacks, RecipeId } from '../sim/types';
import { TOOL_ORDER, toolKeyLabel, toolMatches } from '../input/controller';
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
  remove: '드래그로 연속 철거(우클릭도 가능)',
};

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

/** DOM 오버레이 HUD. 노드는 생성 시 1회 구성하고 update()에서는 텍스트만 갱신한다. */
export class Hud {
  private readonly pauseBtn = must<HTMLButtonElement>('btn-pause');
  private readonly speedBtns: HTMLButtonElement[] = [];
  private readonly clock = must<HTMLElement>('clock');
  private readonly seedInput = must<HTMLInputElement>('seed-input');
  private readonly toolBtns = new Map<ToolId, HTMLButtonElement>();
  private readonly statCells = new Map<ItemId, { total: HTMLElement; rate: HTMLElement }>();
  private readonly inspector = must<HTMLElement>('inspector');
  private readonly inspTitle = must<HTMLElement>('insp-title');
  private readonly inspBody = must<HTMLElement>('insp-body');
  private readonly inspRecipes = must<HTMLElement>('insp-recipes');
  private readonly toastEl = must<HTMLElement>('toast');
  private readonly powerSat = must<HTMLElement>('power-sat');
  private readonly powerFill = must<HTMLElement>('power-fill');
  private readonly powerSupply = must<HTMLElement>('power-supply');
  private readonly powerGrids = must<HTMLElement>('power-grids');
  private readonly cleanups: Array<() => void> = [];
  private recipeKey = '';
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

    const toolbar = must<HTMLElement>('toolbar');
    TOOL_ORDER.forEach((tool) => {
      const b = el('button', 'tool');
      const sw = el('span', 'swatch');
      sw.style.background = TOOL_SWATCH[tool];
      b.append(el('kbd', undefined, toolKeyLabel(tool)), sw, el('span', 'label', TOOL_LABELS[tool]));
      b.title = TOOL_TITLES[tool];
      this.on(b, 'click', () => cb.onTool(tool));
      toolbar.appendChild(b);
      this.toolBtns.set(tool, b);
    });

    const table = must<HTMLTableElement>('stats-table');
    const head = el('tr');
    head.append(el('th', undefined, '아이템'), el('th', 'num', '누적'), el('th', 'num', '/분'));
    table.appendChild(head);
    for (const id of ITEM_IDS) {
      const row = el('tr');
      const name = el('td');
      const dot = el('span', 'dot');
      dot.style.background = ITEMS[id].color;
      name.append(dot, document.createTextNode(ITEMS[id].name));
      const total = el('td', 'num', '0');
      const rate = el('td', 'num', '0');
      row.append(name, total, rate);
      table.appendChild(row);
      this.statCells.set(id, { total, rate });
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

  toast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('show'), 1800);
  }

  update(engine: SimulationEngine, state: InteractionState): void {
    const world = engine.world;
    this.pauseBtn.textContent = state.paused ? '▶ 재개' : '⏸ 일시정지';
    this.pauseBtn.classList.toggle('active', state.paused);
    this.speedBtns.forEach((b, i) => b.classList.toggle('active', SPEEDS[i] === state.speed));
    this.clock.textContent = `${formatClock(world.tick)} · tick ${world.tick}`;
    for (const [tool, b] of this.toolBtns) {
      b.classList.toggle('active', toolMatches(state.tool, tool));
    }
    for (const id of ITEM_IDS) {
      const cells = this.statCells.get(id)!;
      cells.total.textContent = String(world.stats.delivered[id]);
      cells.rate.textContent = String(deliveryRatePerMinute(world, id));
    }
    this.updatePower(engine);
    this.updateInspector(engine, state);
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

    const key = `${b.id}:${b.recipe ?? ''}`;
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
      const btn = el('button', 'btn small', r.name);
      btn.classList.toggle('active', b.recipe === r.id);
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
        rows.push(['상태', b.active ? '채굴 중' : b.kind === 'electric_miner' && engine.power.satisfactionOf(b) === 0 ? '전력 없음' : '출력 대기']);
        rows.push(['출력', formatStacks(b.output)]);
        if (b.kind === 'electric_miner') this.powerRows(engine, b, rows);
        break;
      }
      case 'furnace':
      case 'assembler':
      case 'electric_assembler': {
        const recipe = b.recipe ? RECIPES[b.recipe] : null;
        rows.push(['레시피', recipe ? recipe.name : '자동(미정)']);
        rows.push(['상태', b.active ? '가동 중' : '대기']);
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
        for (const id of ITEM_IDS) total += engine.world.stats.delivered[id];
        rows.push(['총 납품', String(total)]);
        break;
      }
    }
    return rows;
  }
}
