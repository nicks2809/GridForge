import type { BuildingKind, ItemId, ItemStacks, MachineKind, RecipeId, ResourceType } from './types';

/** 고정 시뮬레이션 틱 속도 */
export const TPS = 20;
export const TICK_MS = 1000 / TPS;

export const MAP_WIDTH = 64;
export const MAP_HEIGHT = 64;

/** 벨트 이동 속도(타일/틱): 8틱에 1타일 = 분당 150개 */
export const BELT_SPEED = 1 / 8;
/** 채굴기 채굴 주기(틱): 분당 60개 */
export const MINER_INTERVAL = 20;
export const MINER_OUTPUT_CAP = 1;
export const MACHINE_INPUT_CAP = 10;
export const MACHINE_OUTPUT_CAP = 10;
/** 용광로 연료(석탄) 버퍼 상한 */
export const FUEL_CAP = 5;
/** 석탄 1개당 연소 틱(제련 4회분) */
export const FUEL_TICKS_PER_COAL = 128;
/** 처리량 링 버퍼: 1칸 = 1초 */
export const STATS_BUCKET_TICKS = TPS;
export const STATS_BUCKET_COUNT = 60;

export interface ItemSpec {
  id: ItemId;
  name: string;
  color: string;
  shape: 'ore' | 'plate' | 'gear';
}

export const ITEM_IDS: readonly ItemId[] = [
  'iron_ore',
  'copper_ore',
  'coal',
  'iron_plate',
  'copper_plate',
  'gear',
];

export const ITEMS: Readonly<Record<ItemId, ItemSpec>> = {
  iron_ore: { id: 'iron_ore', name: '철광석', color: '#8fa6bf', shape: 'ore' },
  copper_ore: { id: 'copper_ore', name: '구리광석', color: '#d9844a', shape: 'ore' },
  coal: { id: 'coal', name: '석탄', color: '#3a3a40', shape: 'ore' },
  iron_plate: { id: 'iron_plate', name: '철판', color: '#d3dce6', shape: 'plate' },
  copper_plate: { id: 'copper_plate', name: '구리판', color: '#f2a65e', shape: 'plate' },
  gear: { id: 'gear', name: '톱니바퀴', color: '#a9b4be', shape: 'gear' },
};

export function isItemId(v: unknown): v is ItemId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(ITEMS, v);
}

/** 자원 코드 테이블(인덱스 = 코드) */
export const RESOURCE_BY_CODE: readonly (ResourceType | null)[] = [null, 'iron_ore', 'copper_ore', 'coal'];

export function resourceCode(type: ResourceType): number {
  return RESOURCE_BY_CODE.indexOf(type);
}

export interface RecipeSpec {
  id: RecipeId;
  name: string;
  machine: MachineKind;
  inputs: ItemStacks;
  outputs: ItemStacks;
  ticks: number;
}

export const RECIPES: Readonly<Record<RecipeId, RecipeSpec>> = {
  smelt_iron: {
    id: 'smelt_iron',
    name: '철판 제련',
    machine: 'furnace',
    inputs: { iron_ore: 1 },
    outputs: { iron_plate: 1 },
    ticks: 32,
  },
  smelt_copper: {
    id: 'smelt_copper',
    name: '구리판 제련',
    machine: 'furnace',
    inputs: { copper_ore: 1 },
    outputs: { copper_plate: 1 },
    ticks: 32,
  },
  gear: {
    id: 'gear',
    name: '톱니바퀴 조립',
    machine: 'assembler',
    inputs: { iron_plate: 2 },
    outputs: { gear: 1 },
    ticks: 40,
  },
};

export const RECIPE_IDS: readonly RecipeId[] = ['smelt_iron', 'smelt_copper', 'gear'];

export function isRecipeId(v: unknown): v is RecipeId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(RECIPES, v);
}

export function recipesFor(machine: MachineKind): RecipeSpec[] {
  return RECIPE_IDS.map((id) => RECIPES[id]).filter((r) => r.machine === machine);
}

export interface BuildingSpec {
  kind: BuildingKind;
  name: string;
  width: number;
  height: number;
  placeable: boolean;
  removable: boolean;
  rotatable: boolean;
  description: string;
}

export const BUILDINGS: Readonly<Record<BuildingKind, BuildingSpec>> = {
  belt: {
    kind: 'belt',
    name: '컨베이어 벨트',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: true,
    description: '아이템을 진행 방향으로 운송합니다. 뒤/옆에서 입력받습니다.',
  },
  splitter: {
    kind: 'splitter',
    name: '분배기',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: true,
    description: '뒤쪽 입력을 좌/우로 번갈아 분배합니다(한쪽이 막히면 다른 쪽).',
  },
  miner: {
    kind: 'miner',
    name: '채굴기',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: true,
    description: '자원 타일 위에서만 설치 가능. 정면으로 광물을 배출합니다.',
  },
  furnace: {
    kind: 'furnace',
    name: '용광로',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: true,
    description: '광석을 판으로 제련합니다. 석탄 연료 필요. 모든 면에서 입력, 정면으로 출력.',
  },
  assembler: {
    kind: 'assembler',
    name: '조립기',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: true,
    description: '판을 부품으로 조립합니다. 모든 면에서 입력, 정면으로 출력.',
  },
  hub: {
    kind: 'hub',
    name: '허브',
    width: 2,
    height: 2,
    placeable: false,
    removable: false,
    rotatable: false,
    description: '모든 아이템을 납품받는 중앙 기지입니다(철거 불가).',
  },
};

export function isBuildingKind(v: unknown): v is BuildingKind {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(BUILDINGS, v);
}

export function isMachineKind(kind: BuildingKind): kind is MachineKind {
  return kind === 'furnace' || kind === 'assembler';
}

export function isTransportKind(kind: BuildingKind): boolean {
  return kind === 'belt' || kind === 'splitter';
}

/** 툴바에서 배치 가능한 건물 목록(단축키 1~5 순서) */
export const BUILDABLE_KINDS: readonly BuildingKind[] = ['belt', 'splitter', 'miner', 'furnace', 'assembler'];
