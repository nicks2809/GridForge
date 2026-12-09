import { GOALS, GOAL_CHECK_INTERVAL } from './registry';
import type { GoalCondition, GoalSpec } from './registry';
import type { GoalId, WorldState } from './types';

/**
 * 목표·업적 시스템(헤드리스, 결정론).
 *
 * - 목표 정의는 `registry.GOALS`(데이터 주도). 조건 종류: 누적 납품·연구 완료·연구 수·건물 수·전력 공급·드론 하역·탐사.
 * - `GOAL_CHECK_INTERVAL`(20틱)마다 미달성 목표만 평가한다. 달성은 영구 기록(`world.goals.completed`, [id, tick])이며
 *   이후 조건이 내려가도(건물 철거 등) 취소되지 않는다.
 * - 진행 모드에서만 진행한다(샌드박스 = 일시정지). 조건은 누적 상태 기반이므로 샌드박스를 끄면 다음 평가에서 소급 달성된다.
 */

/** 전력 조건 판정용 직전 정산 값 */
export interface GoalContext {
  powerSupply: number;
  powerDemand: number;
}

export interface GoalProgress {
  current: number;
  target: number;
}

const NONE: readonly GoalId[] = [];

function countKind(world: WorldState, kind: string): number {
  let n = 0;
  const list = world.buildingList;
  for (let i = 0; i < list.length; i++) if (list[i]!.kind === kind) n++;
  return n;
}

/** 조건의 현재 진행도(표시·판정 공용). current ≥ target이면 달성 조건 충족. */
export function conditionProgress(world: WorldState, cond: GoalCondition, ctx: GoalContext): GoalProgress {
  switch (cond.type) {
    case 'deliver':
      return { current: world.stats.delivered[cond.item], target: cond.amount };
    case 'research':
      return { current: world.research.completed.includes(cond.id) ? 1 : 0, target: 1 };
    case 'researchCount':
      return { current: world.research.completed.length, target: cond.count };
    case 'build':
      return { current: countKind(world, cond.kind), target: cond.count };
    case 'power':
      return { current: ctx.powerDemand > 0 ? ctx.powerSupply : 0, target: cond.supply };
    case 'drone':
      return { current: world.droneDeliveries, target: cond.count };
    case 'explore':
      return { current: world.explorations.length, target: cond.count };
  }
}

export function isGoalCompleted(world: WorldState, id: GoalId): boolean {
  const done = world.goals.completed;
  for (let i = 0; i < done.length; i++) if (done[i]![0] === id) return true;
  return false;
}

/** 목표 진행도(달성한 목표는 target/target) */
export function goalProgress(world: WorldState, goal: GoalSpec, ctx: GoalContext): GoalProgress {
  const p = conditionProgress(world, goal.condition, ctx);
  if (isGoalCompleted(world, goal.id)) return { current: p.target, target: p.target };
  return { current: Math.min(p.current, p.target), target: p.target };
}

/** 미달성 목표가 남은 가장 낮은 단계(전부 달성 시 null) */
export function currentGoalStage(world: WorldState): number | null {
  let stage: number | null = null;
  for (const g of GOALS) {
    if (isGoalCompleted(world, g.id)) continue;
    if (stage === null || g.stage < stage) stage = g.stage;
  }
  return stage;
}

/**
 * 틱 단계: 평가 주기마다 미달성 목표를 검사해 새로 달성한 목표를 기록하고 반환한다(없으면 공유 빈 배열).
 * 샌드박스에서는 진행하지 않는다.
 */
export function evaluateGoals(world: WorldState, ctx: GoalContext): readonly GoalId[] {
  if (world.sandbox || world.tick % GOAL_CHECK_INTERVAL !== 0) return NONE;
  const done = world.goals.completed;
  if (done.length >= GOALS.length) return NONE;
  let fresh: GoalId[] | null = null;
  for (const g of GOALS) {
    if (isGoalCompleted(world, g.id)) continue;
    const p = conditionProgress(world, g.condition, ctx);
    if (p.current < p.target) continue;
    done.push([g.id, world.tick]);
    (fresh ??= []).push(g.id);
  }
  return fresh ?? NONE;
}
