import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../src/sim/engine';
import { currentGoalStage, isGoalCompleted } from '../src/sim/goals';
import { BUILDINGS, GOALS, GOAL_BY_ID, GOAL_CHECK_INTERVAL, GOAL_IDS, GOAL_STAGE_NAMES, RESEARCH } from '../src/sim/registry';
import { setResource } from './helpers';

function progressMode(seed = 7): SimulationEngine {
  return SimulationEngine.create(seed, { sandbox: false });
}

describe('목표·업적 (goals)', () => {
  it('데이터 테이블: id 유일, 단계 1..N 연속·이름 존재, 조건 참조가 유효하다', () => {
    expect(new Set(GOAL_IDS).size).toBe(GOALS.length);
    const stages = [...new Set(GOALS.map((g) => g.stage))].sort((a, b) => a - b);
    expect(stages).toEqual(Array.from({ length: stages.length }, (_, i) => i + 1));
    for (const s of stages) expect(GOAL_STAGE_NAMES[s]?.length).toBeGreaterThan(0);
    for (const g of GOALS) {
      const c = g.condition;
      if (c.type === 'research') expect(RESEARCH[c.id]).toBeDefined();
      if (c.type === 'build') expect(BUILDINGS[c.kind].placeable).toBe(true);
      expect(GOAL_BY_ID[g.id]).toBe(g);
    }
  });

  it('평가는 20틱 주기이며 달성 tick을 기록하고 그 step에서만 lastCompletedGoals로 알린다', () => {
    const e = progressMode();
    e.stepMany(5);
    e.world.stats.delivered.iron_plate = 100; // tick 5
    for (let t = 5; t < GOAL_CHECK_INTERVAL; t++) {
      e.step();
      expect(isGoalCompleted(e.world, 'first_plates')).toBe(false);
      expect(e.lastCompletedGoals).toEqual([]);
    }
    e.step(); // tick 20 평가
    expect(e.lastCompletedGoals).toEqual(['first_plates']);
    expect(e.world.goals.completed).toEqual([['first_plates', 20]]);
    e.step();
    expect(e.lastCompletedGoals).toEqual([]);
  });

  it('샌드박스에서는 진행하지 않고, 진행 모드로 돌아오면 누적 조건으로 소급 달성한다', () => {
    const e = SimulationEngine.create(7); // 헤드리스 기본 = 샌드박스
    e.place('chest', 10, 10, 0);
    e.place('chest_sensor', 10, 11, 0);
    e.world.stats.delivered.gear = 60;
    e.stepMany(100);
    expect(e.world.goals.completed).toEqual([]);
    e.setSandbox(false);
    e.stepMany(GOAL_CHECK_INTERVAL);
    expect(isGoalCompleted(e.world, 'first_gears')).toBe(true);
    expect(isGoalCompleted(e.world, 'stock_control')).toBe(true);
  });

  it('달성은 영구적이다(건물 철거로 조건이 내려가도 유지)', () => {
    const e = progressMode();
    e.setSandbox(true);
    e.place('chest_sensor', 12, 12, 0);
    e.setSandbox(false);
    e.stepMany(GOAL_CHECK_INTERVAL + 1);
    expect(isGoalCompleted(e.world, 'stock_control')).toBe(true);
    expect(e.remove(12, 12)).toBe(true);
    e.stepMany(GOAL_CHECK_INTERVAL * 2);
    expect(isGoalCompleted(e.world, 'stock_control')).toBe(true);
    const g = GOAL_BY_ID.stock_control;
    expect(e.goalProgress(g)).toEqual({ current: 1, target: 1 });
  });

  it('연구 수·연구 완료·탐사·드론 하역 조건', () => {
    const e = progressMode();
    e.world.research.completed.push('electronics');
    expect(e.explore('iron_ore').ok).toBe(true);
    e.world.droneDeliveries = 19;
    e.stepMany(GOAL_CHECK_INTERVAL);
    expect(isGoalCompleted(e.world, 'first_research')).toBe(true);
    expect(isGoalCompleted(e.world, 'electronics')).toBe(true);
    expect(isGoalCompleted(e.world, 'explorer')).toBe(true);
    expect(isGoalCompleted(e.world, 'drone_deliveries')).toBe(false);
    expect(e.goalProgress(GOAL_BY_ID.drone_deliveries)).toEqual({ current: 19, target: 20 });
    e.world.droneDeliveries = 20;
    e.stepMany(GOAL_CHECK_INTERVAL);
    expect(isGoalCompleted(e.world, 'drone_deliveries')).toBe(true);
  });

  it('전력 조건: 공급 ≥ 12이고 실제 수요가 있을 때만 달성', () => {
    const e = progressMode(11);
    e.setSandbox(true);
    setResource(e, 10, 10, 'iron_ore');
    e.place('pole', 10, 12, 0);
    e.place('generator', 11, 12, 0);
    for (let i = 0; i < 3; i++) e.insertItem(11, 12, 'coal');
    e.setSandbox(false);
    e.stepMany(GOAL_CHECK_INTERVAL * 2);
    expect(isGoalCompleted(e.world, 'power_on')).toBe(false); // 수요 없음 → 발전기 미연소
    e.setSandbox(true);
    e.place('electric_miner', 10, 10, 1);
    e.place('chest', 11, 10, 1);
    e.setSandbox(false);
    e.stepMany(GOAL_CHECK_INTERVAL * 2);
    expect(e.powerStats.demand).toBeGreaterThan(0);
    expect(isGoalCompleted(e.world, 'power_on')).toBe(true);
    expect(isGoalCompleted(e.world, 'power_grid')).toBe(false);
  });

  it('드론 하역 카운터는 실제 하역마다 증가한다', () => {
    const e = SimulationEngine.create(3);
    e.place('drone_port', 20, 20, 0);
    e.place('provider_chest', 23, 20, 0);
    e.place('requester_chest', 26, 20, 0);
    e.configure(26, 20, { filter: 'gear', amount: 8 });
    for (let i = 0; i < 8; i++) e.insertItem(23, 20, 'gear');
    e.stepMany(600);
    expect(e.getBuildingAt(26, 20)!.output.gear).toBe(8);
    expect(e.world.droneDeliveries).toBe(2); // 4개씩 2회
  });

  it('현재 단계: 미달성 목표가 남은 가장 낮은 단계, 전부 달성 시 null', () => {
    const e = progressMode();
    expect(currentGoalStage(e.world)).toBe(1);
    for (const g of GOALS.filter((x) => x.stage === 1)) e.world.goals.completed.push([g.id, 0]);
    expect(currentGoalStage(e.world)).toBe(2);
    for (const g of GOALS.filter((x) => x.stage > 1)) e.world.goals.completed.push([g.id, 0]);
    expect(currentGoalStage(e.world)).toBeNull();
    e.stepMany(GOAL_CHECK_INTERVAL);
    expect(e.lastCompletedGoals).toEqual([]);
  });

  it('목표 진행이 있는 진행 모드 세이브도 저장 후 동일하게 진행한다', () => {
    const a = progressMode(99);
    a.world.stats.delivered.iron_plate = 150;
    a.world.research.completed.push('logistics');
    a.stepMany(333);
    expect(a.world.goals.completed.length).toBe(2);
    const r = SimulationEngine.fromJSON(JSON.stringify(a.serialize()));
    if (!r.ok) throw new Error(r.error);
    expect(r.engine.world.goals.completed).toEqual(a.world.goals.completed);
    a.world.stats.delivered.gear = 50;
    r.engine.world.stats.delivered.gear = 50;
    a.stepMany(200);
    r.engine.stepMany(200);
    expect(JSON.stringify(r.engine.serialize())).toBe(JSON.stringify(a.serialize()));
    expect(isGoalCompleted(a.world, 'first_gears')).toBe(true);
  });
});
