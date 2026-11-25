import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../src/sim/engine';
import { MachineStatus, deliveryHistory } from '../src/sim/production';
import { BOTTLENECK_IDLE_TICKS, STATS_HISTORY_TICKS } from '../src/sim/registry';
import { HUB_Y, beltLine, newEngine, setResource } from './helpers';

describe('처리량 이력(최근 10분)', () => {
  it('10초 버킷에 납품량을 기록하고 이력을 오래된 순으로 반환한다', () => {
    const e = newEngine();
    beltLine(e, 25, HUB_Y, 1, 6);
    // 첫 10초 구간에 2개, 두 번째 구간에 1개 납품
    e.insertItem(25, HUB_Y, 'gear');
    e.stepMany(10);
    e.insertItem(25, HUB_Y, 'gear');
    e.stepMany(STATS_HISTORY_TICKS - 10);
    e.insertItem(25, HUB_Y, 'gear');
    e.stepMany(STATS_HISTORY_TICKS);
    e.step(); // tick 400 회전 → 세 번째 칸 시작
    const out: number[] = [];
    deliveryHistory(e.world, 'gear', out);
    expect(out).toHaveLength(60);
    expect(out.reduce((a, n) => a + n, 0)).toBe(3);
    // 최신 칸(진행 중 구간)은 0, 그 이전 칸 1, 그 이전 칸 2
    expect(out[59]).toBe(0);
    expect(out[58]).toBe(1);
    expect(out[57]).toBe(2);
    expect(e.world.stats.historyIndex).toBe(2);
  });

  it('60칸(10분)을 넘기면 가장 오래된 칸을 덮어쓴다', () => {
    const e = newEngine();
    beltLine(e, 25, HUB_Y, 1, 6);
    e.insertItem(25, HUB_Y, 'iron_plate');
    e.stepMany(STATS_HISTORY_TICKS * 61);
    const out = deliveryHistory(e.world, 'iron_plate', []);
    expect(out.reduce((a, n) => a + n, 0)).toBe(0);
    expect(e.world.stats.delivered.iron_plate).toBe(1);
  });
});

describe('병목 분류', () => {
  it('입력이 없는 조립기는 1초 연속 대기 후 입력 부족으로 표시된다', () => {
    const e = newEngine();
    e.place('assembler', 5, 5, 1);
    const b = e.getBuildingAt(5, 5)!;
    e.stepMany(BOTTLENECK_IDLE_TICKS - 1);
    expect(e.statusOf(b)).toBe(MachineStatus.INPUT_STARVED);
    expect(e.bottleneckOf(b)).toBe(MachineStatus.WORKING);
    e.step();
    expect(e.bottleneckOf(b)).toBe(MachineStatus.INPUT_STARVED);
  });

  it('출력이 막힌 채굴기는 출력 막힘, 가동하면 idleTicks가 0으로 돌아간다', () => {
    const e = newEngine();
    setResource(e, 5, 5, 'iron_ore');
    e.place('miner', 5, 5, 1); // 정면이 비어 있어 배출 불가
    e.stepMany(80);
    const m = e.getBuildingAt(5, 5)!;
    expect(e.bottleneckOf(m)).toBe(MachineStatus.OUTPUT_BLOCKED);
    e.place('chest', 6, 5, 1);
    e.stepMany(3);
    expect(m.idleTicks).toBe(0);
    expect(e.bottleneckOf(m)).toBe(MachineStatus.WORKING);
  });

  it('석탄 없는 용광로는 연료 없음, 전력 없는 전기 조립기는 전력 없음', () => {
    const e = newEngine();
    e.place('furnace', 5, 5, 1);
    e.insertItem(5, 5, 'iron_ore');
    e.place('electric_assembler', 8, 5, 1);
    e.insertItem(8, 5, 'iron_plate');
    e.insertItem(8, 5, 'iron_plate');
    e.stepMany(30);
    expect(e.bottleneckOf(e.getBuildingAt(5, 5)!)).toBe(MachineStatus.NO_FUEL);
    expect(e.bottleneckOf(e.getBuildingAt(8, 5)!)).toBe(MachineStatus.NO_POWER);
  });

  it('자원 없는 위치의 채굴기 상태(세이브 외 강제 변경)는 자원 없음', () => {
    const e = newEngine();
    setResource(e, 5, 5, 'coal');
    e.place('miner', 5, 5, 1);
    setResource(e, 5, 5, null);
    e.stepMany(25);
    expect(e.bottleneckOf(e.getBuildingAt(5, 5)!)).toBe(MachineStatus.NO_RESOURCE);
  });

  it('벨트·상자 등 비설비는 항상 WORKING', () => {
    const e = SimulationEngine.create(1);
    e.place('belt', 5, 5, 1);
    e.place('chest', 7, 5, 1);
    e.stepMany(30);
    expect(e.bottleneckOf(e.getBuildingAt(5, 5)!)).toBe(MachineStatus.WORKING);
    expect(e.bottleneckOf(e.getBuildingAt(7, 5)!)).toBe(MachineStatus.WORKING);
  });
});
