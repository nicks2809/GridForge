import type { BuildingKind, ItemId, ItemStacks, MachineKind, RecipeClass, RecipeId, ResearchId, ResourceType } from './types';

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
/** 처리량 이력(그래프): 1칸 = 10초, 60칸 = 최근 10분 */
export const STATS_HISTORY_TICKS = TPS * 10;
export const STATS_HISTORY_COUNT = 60;
/** 병목 표시 기준: 연속 비가동 1초 이상 */
export const BOTTLENECK_IDLE_TICKS = TPS;
/** idleTicks 상한(무한 증가 방지) */
export const IDLE_TICKS_CAP = 1_000_000;

/** 저장 상자 총 보관 상한(아이템 종류 합계) */
export const CHEST_CAPACITY = 48;
/** 지하 벨트 입구-출구 사이 최대 지하 칸 수(입구-출구 거리 최대 = 이 값 + 1) */
export const TUNNEL_MAX_GAP = 4;

/** 전신주 배선 반경(전신주 간 유클리드 거리 상한, 타일) */
export const POLE_WIRE_RANGE = 6;
/** 전신주 공급 영역 반경(Chebyshev, 2 = 5×5) */
export const POLE_SUPPLY_RADIUS = 2;
/** 발전기 석탄 1개당 발전 틱 */
export const GENERATOR_TICKS_PER_COAL = 160;
/** 발전기 석탄 버퍼 상한 */
export const GENERATOR_FUEL_CAP = 5;

export interface ItemSpec {
  id: ItemId;
  name: string;
  color: string;
  shape: 'ore' | 'plate' | 'gear' | 'cable' | 'circuit';
}

export const ITEM_IDS: readonly ItemId[] = [
  'iron_ore',
  'copper_ore',
  'coal',
  'iron_plate',
  'copper_plate',
  'gear',
  'copper_cable',
  'circuit',
];

export const ITEMS: Readonly<Record<ItemId, ItemSpec>> = {
  iron_ore: { id: 'iron_ore', name: '철광석', color: '#8fa6bf', shape: 'ore' },
  copper_ore: { id: 'copper_ore', name: '구리광석', color: '#d9844a', shape: 'ore' },
  coal: { id: 'coal', name: '석탄', color: '#3a3a40', shape: 'ore' },
  iron_plate: { id: 'iron_plate', name: '철판', color: '#d3dce6', shape: 'plate' },
  copper_plate: { id: 'copper_plate', name: '구리판', color: '#f2a65e', shape: 'plate' },
  gear: { id: 'gear', name: '톱니바퀴', color: '#a9b4be', shape: 'gear' },
  copper_cable: { id: 'copper_cable', name: '구리선', color: '#e8913f', shape: 'cable' },
  circuit: { id: 'circuit', name: '회로', color: '#4caf6a', shape: 'circuit' },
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
  machine: RecipeClass;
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
  copper_cable: {
    id: 'copper_cable',
    name: '구리선 조립',
    machine: 'assembler',
    inputs: { copper_plate: 1 },
    outputs: { copper_cable: 2 },
    ticks: 20,
  },
  circuit: {
    id: 'circuit',
    name: '회로 조립',
    machine: 'assembler',
    inputs: { iron_plate: 1, copper_cable: 3 },
    outputs: { circuit: 1 },
    ticks: 60,
  },
};

export const RECIPE_IDS: readonly RecipeId[] = ['smelt_iron', 'smelt_copper', 'gear', 'copper_cable', 'circuit'];

export function isRecipeId(v: unknown): v is RecipeId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(RECIPES, v);
}

/** 설비 종류 → 레시피 계열(전기 조립기는 조립기 레시피 공유) */
export function recipeClassOf(kind: MachineKind): RecipeClass {
  return kind === 'furnace' ? 'furnace' : 'assembler';
}

export function recipesFor(machine: MachineKind): RecipeSpec[] {
  const cls = recipeClassOf(machine);
  return RECIPE_IDS.map((id) => RECIPES[id]).filter((r) => r.machine === cls);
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
  /** 전력 소비량(틱당 전력 단위, 0 = 비전력 설비) */
  powerDemand: number;
  /** 전력 생산량(가동 시 틱당 전력 단위) */
  powerSupply: number;
  /** 기본 작업 속도 배율(만족도 1 기준) */
  speed: number;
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
    description: '아이템을 진행 방향으로 운송합니다. 뒤/옆에서 입력받으며 합류는 라운드로빈입니다.',
    powerDemand: 0,
    powerSupply: 0,
    speed: 1,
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
    powerDemand: 0,
    powerSupply: 0,
    speed: 1,
  },
  tunnel_in: {
    kind: 'tunnel_in',
    name: '지하 벨트 입구',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: true,
    description: '진행 방향 최대 4칸 아래를 지나 같은 방향의 출구로 아이템을 보냅니다.',
    powerDemand: 0,
    powerSupply: 0,
    speed: 1,
  },
  tunnel_out: {
    kind: 'tunnel_out',
    name: '지하 벨트 출구',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: true,
    description: '연결된 입구에서 온 아이템만 받아 정면으로 내보냅니다.',
    powerDemand: 0,
    powerSupply: 0,
    speed: 1,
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
    powerDemand: 0,
    powerSupply: 0,
    speed: 1,
  },
  electric_miner: {
    kind: 'electric_miner',
    name: '전기 채굴기',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: true,
    description: '전력(4)을 소비해 2배 속도로 채굴합니다. 자원 타일 위에만 설치, 전신주 공급 영역 필요.',
    powerDemand: 4,
    powerSupply: 0,
    speed: 2,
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
    powerDemand: 0,
    powerSupply: 0,
    speed: 1,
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
    powerDemand: 0,
    powerSupply: 0,
    speed: 1,
  },
  electric_assembler: {
    kind: 'electric_assembler',
    name: '전기 조립기',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: true,
    description: '전력(6)을 소비해 1.5배 속도로 조립합니다. 전신주 공급 영역 필요.',
    powerDemand: 6,
    powerSupply: 0,
    speed: 1.5,
  },
  chest: {
    kind: 'chest',
    name: '저장 상자',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: true,
    description: `모든 면에서 받아 최대 ${CHEST_CAPACITY}개를 보관하고 정면으로 내보냅니다(버퍼).`,
    powerDemand: 0,
    powerSupply: 0,
    speed: 1,
  },
  generator: {
    kind: 'generator',
    name: '석탄 발전기',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: false,
    description: '석탄을 태워 전력 12를 공급합니다. 전신주 공급 영역 안에 설치하세요.',
    powerDemand: 0,
    powerSupply: 12,
    speed: 1,
  },
  pole: {
    kind: 'pole',
    name: '전신주',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: false,
    description: `반경 ${POLE_WIRE_RANGE}칸 내 전신주와 연결되고, 주변 5×5 영역에 전력을 공급합니다.`,
    powerDemand: 0,
    powerSupply: 0,
    speed: 1,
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
    powerDemand: 0,
    powerSupply: 0,
    speed: 1,
  },
};

export function isBuildingKind(v: unknown): v is BuildingKind {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(BUILDINGS, v);
}

export function isMachineKind(kind: BuildingKind): kind is MachineKind {
  return kind === 'furnace' || kind === 'assembler' || kind === 'electric_assembler';
}

export function isMinerKind(kind: BuildingKind): boolean {
  return kind === 'miner' || kind === 'electric_miner';
}

/** 운송 노드(아이템 1개를 진행도와 함께 운반) */
export function isTransportKind(kind: BuildingKind): boolean {
  return kind === 'belt' || kind === 'splitter' || kind === 'tunnel_in' || kind === 'tunnel_out';
}

/** 출력 버퍼에서 정면으로 배출하는 건물 */
export function isOutputKind(kind: BuildingKind): boolean {
  return isMinerKind(kind) || isMachineKind(kind) || kind === 'chest';
}

/** 전력을 소비하는 건물 */
export function isPowerConsumer(kind: BuildingKind): boolean {
  return BUILDINGS[kind].powerDemand > 0;
}

/** 배치 가능한 건물 목록(툴바 순서) */
export const BUILDABLE_KINDS: readonly BuildingKind[] = [
  'belt',
  'splitter',
  'tunnel_in',
  'tunnel_out',
  'chest',
  'miner',
  'furnace',
  'assembler',
  'electric_miner',
  'electric_assembler',
  'generator',
  'pole',
];

/** 건설 비용(진행 모드에서 허브 재고 차감, 철거 시 100% 환불) */
export const BUILD_COSTS: Readonly<Record<BuildingKind, ItemStacks>> = {
  belt: { iron_plate: 1 },
  splitter: { iron_plate: 5, gear: 2 },
  tunnel_in: { iron_plate: 5, gear: 2 },
  tunnel_out: { iron_plate: 5, gear: 2 },
  chest: { iron_plate: 4 },
  miner: { iron_plate: 8 },
  furnace: { iron_plate: 6 },
  // 톱니는 조립기로만 생산되므로 조립기 비용에 톱니를 넣으면 시작 톱니를 연구에 모두 쓴 경우 소프트락이 된다.
  assembler: { iron_plate: 12 },
  electric_miner: { iron_plate: 10, gear: 4, circuit: 3 },
  electric_assembler: { iron_plate: 8, gear: 4, circuit: 4 },
  generator: { iron_plate: 12, gear: 6 },
  pole: { iron_plate: 2, copper_cable: 2 },
  hub: {},
};

/** 신규 맵 허브 시작 재고(채굴·제련 라인 2~3개 분량) */
export const START_INVENTORY: Readonly<ItemStacks> = { iron_plate: 150, gear: 12 };

/** 연구 없이 사용 가능한 건물 */
export const INITIAL_BUILDINGS: readonly BuildingKind[] = ['belt', 'chest', 'miner', 'furnace', 'assembler'];
/** 연구 없이 사용 가능한 레시피 */
export const INITIAL_RECIPES: readonly RecipeId[] = ['smelt_iron', 'smelt_copper', 'gear'];

export interface ResearchSpec {
  id: ResearchId;
  name: string;
  description: string;
  /** 허브 재고에서 투입할 아이템 총량 */
  cost: ItemStacks;
  /** 선행 연구 */
  requires: readonly ResearchId[];
  unlocksBuildings: readonly BuildingKind[];
  unlocksRecipes: readonly RecipeId[];
}

export const RESEARCH_IDS: readonly ResearchId[] = ['logistics', 'electronics', 'electricity', 'automation'];

export const RESEARCH: Readonly<Record<ResearchId, ResearchSpec>> = {
  logistics: {
    id: 'logistics',
    name: '물류',
    description: '분배기와 지하 벨트를 해금합니다.',
    cost: { iron_plate: 30, gear: 15 },
    requires: [],
    unlocksBuildings: ['splitter', 'tunnel_in', 'tunnel_out'],
    unlocksRecipes: [],
  },
  electronics: {
    id: 'electronics',
    name: '전자공학',
    description: '구리선·회로 조립 레시피를 해금합니다.',
    cost: { copper_plate: 30, iron_plate: 20 },
    requires: [],
    unlocksBuildings: [],
    unlocksRecipes: ['copper_cable', 'circuit'],
  },
  electricity: {
    id: 'electricity',
    name: '전력',
    description: '석탄 발전기와 전신주를 해금합니다.',
    cost: { copper_cable: 40, gear: 15, iron_plate: 20 },
    requires: ['electronics'],
    unlocksBuildings: ['generator', 'pole'],
    unlocksRecipes: [],
  },
  automation: {
    id: 'automation',
    name: '전기 자동화',
    description: '전기 채굴기와 전기 조립기를 해금합니다.',
    cost: { circuit: 20, gear: 20 },
    requires: ['electricity'],
    unlocksBuildings: ['electric_miner', 'electric_assembler'],
    unlocksRecipes: [],
  },
};

export function isResearchId(v: unknown): v is ResearchId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(RESEARCH, v);
}

/** 건물 → 해금 연구(초기 해금 건물은 없음) */
export const BUILDING_UNLOCKED_BY: Readonly<Partial<Record<BuildingKind, ResearchId>>> = (() => {
  const map: Partial<Record<BuildingKind, ResearchId>> = {};
  for (const id of RESEARCH_IDS) for (const k of RESEARCH[id].unlocksBuildings) map[k] = id;
  return map;
})();

/** 레시피 → 해금 연구(초기 해금 레시피는 없음) */
export const RECIPE_UNLOCKED_BY: Readonly<Partial<Record<RecipeId, ResearchId>>> = (() => {
  const map: Partial<Record<RecipeId, ResearchId>> = {};
  for (const id of RESEARCH_IDS) for (const r of RESEARCH[id].unlocksRecipes) map[r] = id;
  return map;
})();