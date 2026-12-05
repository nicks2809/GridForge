import {
  CHEST_CAPACITY,
  DRONES_PER_PORT,
  DRONE_ASSIGN_INTERVAL,
  DRONE_CAPACITY,
  DRONE_CHARGE_RATE,
  DRONE_ENERGY_MAX,
  DRONE_LAUNCH_ENERGY,
  DRONE_PORT_RANGE,
  DRONE_SLOW_SPEED,
  DRONE_SPEED,
  ITEM_IDS,
} from './registry';
import type { BuildingEntity, DroneState, ItemId, WorldState } from './types';

/**
 * 물류 드론(헤드리스, 결정론).
 *
 * - 드론 포트 1기 = 드론 DRONES_PER_PORT기(배치 시 생성, 철거 시 소멸). 드론 상태는 세이브에 포함된다.
 * - 배정(DRONE_ASSIGN_INTERVAL틱마다): 요청 상자 id 순으로 부족량 = 요청량 − (보유 + 이동 중)을 구하고,
 *   거리·id 순 최근접 공급 상자(가용 = 보유 − 예약)와 그 상자에 가장 가까운 유휴 드론(소속 포트 반경 안에 두 상자 모두 포함)을 짝짓는다.
 *   예약·이동 중 수량은 저장하지 않고 드론 목록에서 매번 파생한다(철거·로드 후에도 불일치 불가).
 * - 이동: 직선 비행, 비행 1틱당 에너지 1 소모, 에너지 0이면 저속 비행. 하역 후 귀환, 포트에서 충전(속도 × 전력 만족도).
 * - 대상 상자가 사라지면 작업을 취소하고 귀환한다(운반 중 화물은 소멸 — 철거 시 내부 아이템 소멸 정책과 동일).
 */

function stackTotal(s: Partial<Record<ItemId, number>>): number {
  let t = 0;
  for (const id of ITEM_IDS) t += s[id] ?? 0;
  return t;
}

function cheb(ax: number, ay: number, bx: number, by: number): number {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
}

function dist2(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

export class DroneSystem {
  /** 충전이 필요한 대기 드론이 있는 포트 id(파생, 드론 단계 종료 시 갱신) */
  private readonly charging = new Set<number>();
  private chargeDirty = true;

  constructor(private readonly world: WorldState) {}

  /** 포트 배치 시 드론 생성(포트 중심, 대기·만충전) */
  spawnFor(port: BuildingEntity): void {
    const w = this.world;
    for (let i = 0; i < DRONES_PER_PORT; i++) {
      const cx = port.x + 0.5;
      const cy = port.y + 0.5;
      w.drones.push({ id: w.nextDroneId++, port: port.id, x: cx, y: cy, px: cx, py: cy, phase: 0, src: 0, dst: 0, item: null, count: 0, energy: DRONE_ENERGY_MAX });
    }
    this.chargeDirty = true;
  }

  /** 포트 철거 시 소속 드론 소멸(운반 중 화물 포함) */
  removeFor(portId: number): void {
    const w = this.world;
    w.drones = w.drones.filter((d) => d.port !== portId);
    this.chargeDirty = true;
  }

  markDirty(): void {
    this.chargeDirty = true;
  }

  /** 전력 수요 판정: 포트에 충전 중인 대기 드론이 있는지 */
  portNeedsCharge(port: BuildingEntity): boolean {
    if (this.chargeDirty) this.refreshCharging();
    return this.charging.has(port.id);
  }

  private refreshCharging(): void {
    this.charging.clear();
    for (const d of this.world.drones) if (d.phase === 0 && d.energy < DRONE_ENERGY_MAX) this.charging.add(d.port);
    this.chargeDirty = false;
  }

  /** 틱 단계: 배정 → 이동·적재·하역 → 충전 */
  step(satisfactionOf: (b: BuildingEntity) => number): void {
    const w = this.world;
    if (w.drones.length === 0) return;
    if (w.tick % DRONE_ASSIGN_INTERVAL === 0) this.assign();
    let removed = false;
    for (let i = 0; i < w.drones.length; i++) {
      const d = w.drones[i]!;
      d.px = d.x;
      d.py = d.y;
      const port = w.buildings.get(d.port);
      if (!port || port.kind !== 'drone_port') {
        removed = true; // 방어: 포트 없는 드론 제거
        d.port = 0;
        continue;
      }
      if (d.phase === 0) {
        if (d.energy < DRONE_ENERGY_MAX) d.energy = Math.min(DRONE_ENERGY_MAX, d.energy + DRONE_CHARGE_RATE * satisfactionOf(port));
        continue;
      }
      let target: BuildingEntity | undefined = port;
      if (d.phase === 1) {
        const src = w.buildings.get(d.src);
        const dst = w.buildings.get(d.dst);
        if (!src || src.kind !== 'provider_chest' || !dst || dst.kind !== 'requester_chest') {
          cancel(d);
          target = port;
        } else {
          target = src;
        }
      } else if (d.phase === 2) {
        const dst = w.buildings.get(d.dst);
        if (!dst || dst.kind !== 'requester_chest') {
          cancel(d);
          target = port;
        } else {
          target = dst;
        }
      }
      const tx = target.x + 0.5;
      const ty = target.y + 0.5;
      const dx = tx - d.x;
      const dy = ty - d.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const speed = d.energy > 0 ? DRONE_SPEED : DRONE_SLOW_SPEED;
      if (dist > 0) d.energy = Math.max(0, d.energy - 1);
      if (dist <= speed) {
        d.x = tx;
        d.y = ty;
        arrive(d, target);
      } else {
        d.x += (dx / dist) * speed;
        d.y += (dy / dist) * speed;
      }
    }
    if (removed) w.drones = w.drones.filter((d) => d.port !== 0);
    this.refreshCharging();
  }

  private assign(): void {
    const w = this.world;
    const providers: BuildingEntity[] = [];
    const requesters: BuildingEntity[] = [];
    for (const b of w.buildingList) {
      if (b.kind === 'provider_chest') providers.push(b);
      else if (b.kind === 'requester_chest' && b.filter !== null && b.amount > 0) requesters.push(b);
    }
    if (providers.length === 0 || requesters.length === 0) return;
    const reserved = new Map<number, Partial<Record<ItemId, number>>>();
    const incomingTotal = new Map<number, number>();
    const incomingByItem = new Map<number, Partial<Record<ItemId, number>>>();
    for (const d of w.drones) {
      if ((d.phase === 1 || d.phase === 2) && d.item !== null) {
        incomingTotal.set(d.dst, (incomingTotal.get(d.dst) ?? 0) + d.count);
        const byItem = incomingByItem.get(d.dst) ?? {};
        byItem[d.item] = (byItem[d.item] ?? 0) + d.count;
        incomingByItem.set(d.dst, byItem);
        if (d.phase === 1) {
          const r = reserved.get(d.src) ?? {};
          r[d.item] = (r[d.item] ?? 0) + d.count;
          reserved.set(d.src, r);
        }
      }
    }
    const idle: Array<{ d: DroneState; port: BuildingEntity }> = [];
    for (const d of w.drones) {
      if ((d.phase !== 0 && d.phase !== 3) || d.energy < DRONE_LAUNCH_ENERGY) continue;
      const port = w.buildings.get(d.port);
      if (port) idle.push({ d, port });
    }
    if (idle.length === 0) return;
    const used = new Set<number>();
    const availOf = (p: BuildingEntity, item: ItemId): number => (p.output[item] ?? 0) - (reserved.get(p.id)?.[item] ?? 0);

    for (const r of requesters) {
      const item = r.filter!;
      const incTotal = incomingTotal.get(r.id) ?? 0;
      const incItem = incomingByItem.get(r.id)?.[item] ?? 0;
      const room = CHEST_CAPACITY - stackTotal(r.output) - incTotal;
      let need = Math.min(r.amount - (r.output[item] ?? 0) - incItem, room);
      if (need <= 0) continue;
      // 이 요청 상자를 반경에 포함하는 포트의 유휴 드론
      const elig = idle.filter(({ d, port }) => !used.has(d.id) && cheb(port.x, port.y, r.x, r.y) <= DRONE_PORT_RANGE);
      if (elig.length === 0) continue;
      // 후보 공급 상자: 같은 포트 반경에 함께 들 수 있는 거리(Chebyshev ≤ 2R), 거리·id 오름차순
      const cands = providers.filter((p) => cheb(p.x, p.y, r.x, r.y) <= 2 * DRONE_PORT_RANGE && availOf(p, item) > 0);
      cands.sort((a, b) => dist2(a.x, a.y, r.x, r.y) - dist2(b.x, b.y, r.x, r.y) || a.id - b.id);
      let ci = 0;
      while (need > 0 && ci < cands.length) {
        const p = cands[ci]!;
        const avail = availOf(p, item);
        if (avail <= 0) {
          ci++;
          continue;
        }
        // 이 공급 상자에 가장 가까운 유휴 드론(포트 반경 안에 두 상자 모두 포함, 동률은 드론 id 순)
        let cand: DroneState | null = null;
        let cd = Infinity;
        for (const { d, port } of elig) {
          if (used.has(d.id) || cheb(port.x, port.y, p.x, p.y) > DRONE_PORT_RANGE) continue;
          const dd = dist2(d.x, d.y, p.x + 0.5, p.y + 0.5);
          if (dd < cd) {
            cd = dd;
            cand = d;
          }
        }
        if (!cand) {
          ci++;
          continue;
        }
        const n = Math.min(need, avail, DRONE_CAPACITY);
        cand.phase = 1;
        cand.src = p.id;
        cand.dst = r.id;
        cand.item = item;
        cand.count = n;
        used.add(cand.id);
        const res = reserved.get(p.id) ?? {};
        res[item] = (res[item] ?? 0) + n;
        reserved.set(p.id, res);
        need -= n;
      }
    }
    this.chargeDirty = true;
  }
}

function cancel(d: DroneState): void {
  d.phase = 3;
  d.src = 0;
  d.dst = 0;
  d.item = null;
  d.count = 0;
}

function arrive(d: DroneState, target: BuildingEntity): void {
  if (d.phase === 1) {
    const item = d.item!;
    const have = target.output[item] ?? 0;
    const take = Math.min(d.count, have);
    if (take <= 0) {
      cancel(d);
      return;
    }
    if (have - take <= 0) delete target.output[item];
    else target.output[item] = have - take;
    d.count = take;
    d.phase = 2;
    return;
  }
  if (d.phase === 2) {
    const item = d.item!;
    const room = CHEST_CAPACITY - stackTotal(target.output);
    const put = Math.min(d.count, Math.max(0, room));
    if (put > 0) target.output[item] = (target.output[item] ?? 0) + put;
    cancel(d); // 잔여분(예약으로 발생하지 않음)은 소멸
    return;
  }
  d.phase = 0; // 귀환 완료
}

/** 드론이 운반 중인 아이템 수(보존 법칙 검증용) */
export function droneCargo(world: WorldState): number {
  let n = 0;
  for (const d of world.drones) if (d.phase === 2) n += d.count;
  return n;
}
