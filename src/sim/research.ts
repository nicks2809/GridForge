import {
  BUILDINGS,
  BUILDING_UNLOCKED_BY,
  INITIAL_BUILDINGS,
  INITIAL_RECIPES,
  ITEMS,
  ITEM_IDS,
  RECIPE_UNLOCKED_BY,
  RESEARCH,
  RESEARCH_IDS,
} from './registry';
import type { BuildingKind, ItemStacks, RecipeId, ResearchId, ResearchState, WorldState } from './types';

/**
 * 연구 트리 진행(결정론적, DOM 비의존).
 * - 활성 연구는 1개. 매 틱 허브 재고에서 남은 필요량만큼 진행으로 이전한다.
 * - 연구별 투입량은 연구를 전환해도 보존된다.
 * - 샌드박스 모드에서는 모든 건물·레시피가 해금된 것으로 간주한다(연구 진행 자체는 동일하게 동작).
 */

export function createResearchState(): ResearchState {
  const progress = {} as Record<ResearchId, ItemStacks>;
  for (const id of RESEARCH_IDS) progress[id] = {};
  return { active: null, progress, completed: [] };
}

export function isResearchDone(state: ResearchState, id: ResearchId): boolean {
  return state.completed.includes(id);
}

export function prerequisitesMet(state: ResearchState, id: ResearchId): boolean {
  const req = RESEARCH[id].requires;
  for (let i = 0; i < req.length; i++) if (!state.completed.includes(req[i]!)) return false;
  return true;
}

export type ResearchStatus = 'done' | 'active' | 'available' | 'locked';

export function researchStatus(state: ResearchState, id: ResearchId): ResearchStatus {
  if (isResearchDone(state, id)) return 'done';
  if (state.active === id) return 'active';
  return prerequisitesMet(state, id) ? 'available' : 'locked';
}

/** 진행 모드 기준 해금 여부(샌드박스 무시) */
export function isBuildingResearched(state: ResearchState, kind: BuildingKind): boolean {
  if (INITIAL_BUILDINGS.includes(kind)) return true;
  const by = BUILDING_UNLOCKED_BY[kind];
  return by !== undefined && state.completed.includes(by);
}

export function isRecipeResearched(state: ResearchState, recipe: RecipeId): boolean {
  if (INITIAL_RECIPES.includes(recipe)) return true;
  const by = RECIPE_UNLOCKED_BY[recipe];
  return by !== undefined && state.completed.includes(by);
}

/** 배치 가능 건물의 해금 여부(샌드박스면 항상 true) */
export function isBuildingUnlocked(world: WorldState, kind: BuildingKind): boolean {
  if (!BUILDINGS[kind].placeable) return false;
  return world.sandbox || isBuildingResearched(world.research, kind);
}

export function isRecipeUnlocked(world: WorldState, recipe: RecipeId): boolean {
  return world.sandbox || isRecipeResearched(world.research, recipe);
}

/** 건물을 해금하는 연구 이름(초기 해금 또는 미존재 시 null) */
export function unlockResearchName(kind: BuildingKind): string | null {
  const by = BUILDING_UNLOCKED_BY[kind];
  return by ? RESEARCH[by].name : null;
}

export function recipeUnlockResearchName(recipe: RecipeId): string | null {
  const by = RECIPE_UNLOCKED_BY[recipe];
  return by ? RESEARCH[by].name : null;
}

export type ResearchCommandResult = { ok: true } | { ok: false; reason: string };

/** 연구 시작(진행 중인 다른 연구는 진행분을 보존한 채 교체) */
export function startResearch(state: ResearchState, id: ResearchId): ResearchCommandResult {
  if (isResearchDone(state, id)) return { ok: false, reason: '이미 완료한 연구입니다.' };
  if (!prerequisitesMet(state, id)) {
    const missing = RESEARCH[id].requires.filter((r) => !state.completed.includes(r)).map((r) => RESEARCH[r].name);
    return { ok: false, reason: `선행 연구 필요: ${missing.join(', ')}` };
  }
  state.active = id;
  return { ok: true };
}

export function cancelResearch(state: ResearchState): void {
  state.active = null;
}

/** 연구 진행률 0..1(투입 총량 / 필요 총량) */
export function researchFraction(state: ResearchState, id: ResearchId): number {
  if (isResearchDone(state, id)) return 1;
  const cost = RESEARCH[id].cost;
  const prog = state.progress[id];
  let need = 0;
  let have = 0;
  for (const item of ITEM_IDS) {
    const n = cost[item];
    if (n === undefined) continue;
    need += n;
    have += Math.min(n, prog[item] ?? 0);
  }
  return need === 0 ? 1 : have / need;
}

/**
 * 틱 단계: 활성 연구에 허브 재고를 투입한다. 모든 비용이 충족되면 완료 처리한다.
 * @returns 이번 틱에 완료된 연구(없으면 null)
 */
export function advanceResearch(world: WorldState): ResearchId | null {
  const state = world.research;
  const id = state.active;
  if (id === null) return null;
  const cost = RESEARCH[id].cost;
  const prog = state.progress[id];
  let complete = true;
  for (let i = 0; i < ITEM_IDS.length; i++) {
    const item = ITEM_IDS[i]!;
    const need = cost[item];
    if (need === undefined) continue;
    const have = prog[item] ?? 0;
    if (have < need) {
      const take = Math.min(need - have, world.inventory[item]);
      if (take > 0) {
        world.inventory[item] -= take;
        prog[item] = have + take;
      }
      if (have + take < need) complete = false;
    }
  }
  if (!complete) return null;
  state.completed.push(id);
  state.active = null;
  return id;
}

/** 비용 표기 문자열(예: "철판 30 · 톱니바퀴 15") */
export function formatCost(cost: ItemStacks): string {
  const parts: string[] = [];
  for (const id of ITEM_IDS) {
    const n = cost[id];
    if (n) parts.push(`${ITEMS[id].name} ${n}`);
  }
  return parts.length ? parts.join(' · ') : '무료';
}
