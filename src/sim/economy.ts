import { BUILD_COSTS, ITEMS, ITEM_IDS, START_INVENTORY } from './registry';
import type { BuildingKind, ItemId, ItemStacks, WorldState } from './types';

/**
 * 허브 재고 기반 건설 경제(정수 연산, 결정론적).
 * 샌드박스 모드에서는 차감·환불을 하지 않는다.
 */

export function createInventory(initial: Readonly<ItemStacks> = START_INVENTORY): Record<ItemId, number> {
  const inv = {} as Record<ItemId, number>;
  for (const id of ITEM_IDS) inv[id] = initial[id] ?? 0;
  return inv;
}

export function buildCostOf(kind: BuildingKind): Readonly<ItemStacks> {
  return BUILD_COSTS[kind];
}

/** target에 cost × times를 누적한다. */
export function addStacks(target: ItemStacks, cost: Readonly<ItemStacks>, times = 1): void {
  for (const id of ITEM_IDS) {
    const n = cost[id];
    if (n) target[id] = (target[id] ?? 0) + n * times;
  }
}

/** 재고 부족분 설명(충분하면 null). 샌드박스는 항상 null. */
export function shortageOf(world: WorldState, cost: Readonly<ItemStacks>): string | null {
  if (world.sandbox) return null;
  const parts: string[] = [];
  for (const id of ITEM_IDS) {
    const need = cost[id];
    if (need === undefined) continue;
    const have = world.inventory[id];
    if (have < need) parts.push(`${ITEMS[id].name} ${need - have}`);
  }
  return parts.length ? `재고 부족: ${parts.join(', ')} 더 필요` : null;
}

export function canAfford(world: WorldState, cost: Readonly<ItemStacks>): boolean {
  return shortageOf(world, cost) === null;
}

/** 비용 차감(호출 전 canAfford 확인 필수). */
export function pay(world: WorldState, cost: Readonly<ItemStacks>): void {
  if (world.sandbox) return;
  for (const id of ITEM_IDS) {
    const n = cost[id];
    if (n) world.inventory[id] -= n;
  }
}

export function refund(world: WorldState, cost: Readonly<ItemStacks>): void {
  if (world.sandbox) return;
  for (const id of ITEM_IDS) {
    const n = cost[id];
    if (n) world.inventory[id] += n;
  }
}
