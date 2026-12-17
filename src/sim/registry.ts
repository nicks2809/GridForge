import type {
  BuildingConfig,
  BuildingEntity,
  BuildingKind,
  GateOp,
  GoalId,
  ItemId,
  ItemStacks,
  MachineKind,
  MapPresetId,
  RecipeClass,
  RecipeId,
  ResearchId,
  ResourceType,
} from './types';

/** 고정 시뮬레이션 틱 속도 */
export const TPS = 20;
export const TICK_MS = 1000 / TPS;

export const MAP_WIDTH = 64;
export const MAP_HEIGHT = 64;

/** 벨트 이동 속도(타일/틱): 8틱에 1타일 = 분당 150개 */
export const BELT_SPEED = 1 / 8;
/** 고속 벨트 이동 속도(타일/틱): 4틱에 1타일 = 분당 300개 */
export const FAST_BELT_SPEED = 1 / 4;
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

/** 조건 게이트 비교 상수 상한 */
export const GATE_CONST_MAX = 9999;
/** 신호선 1칸 건설 비용 */
export const WIRE_COST: Readonly<ItemStacks> = { copper_cable: 1 };
/** 신호선을 해금하는 연구 */
export const WIRE_UNLOCKED_BY: ResearchId = 'circuit_network';

/** 드론 포트 1기당 드론 수(배치 시 생성, 철거 시 소멸) */
export const DRONES_PER_PORT = 2;
/** 드론 비행 속도(타일/틱) */
export const DRONE_SPEED = 0.25;
/** 에너지 0인 드론의 저속 비행 속도(고립 방지) */
export const DRONE_SLOW_SPEED = 0.05;
/** 드론 1회 운반 상한 */
export const DRONE_CAPACITY = 4;
/** 드론 최대 에너지(비행 1틱 = 1 소모) */
export const DRONE_ENERGY_MAX = 600;
/** 작업 배정 최소 에너지 */
export const DRONE_LAUNCH_ENERGY = 300;
/** 포트 충전 속도(틱당, × 전력 만족도) */
export const DRONE_CHARGE_RATE = 4;
/** 드론 포트 서비스 반경(Chebyshev): 공급·요청 상자 모두 반경 내여야 배정 */
export const DRONE_PORT_RANGE = 12;
/** 드론 작업 배정 주기(틱) */
export const DRONE_ASSIGN_INTERVAL = 10;

/** 타일 매장 용량 범위(시드·좌표 해시). 채굴기 1기 기준 약 25~50분 */
export const DEPOSIT_MIN = 1500;
export const DEPOSIT_MAX = 3000;
/** 탐사 비용 = 기본 + 회차 × 증가분(철판) */
export const EXPLORE_BASE_COST = 20;
export const EXPLORE_COST_STEP = 10;

export interface ItemSpec {
  id: ItemId;
  name: string;
  color: string;
  shape: 'ore' | 'plate' | 'gear' | 'cable' | 'circuit' | 'core';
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
  'advanced_circuit',
  'grid_core',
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
  advanced_circuit: { id: 'advanced_circuit', name: '고급 회로', color: '#6a5be0', shape: 'circuit' },
  grid_core: { id: 'grid_core', name: '그리드 코어', color: '#3fe0c8', shape: 'core' },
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
  advanced_circuit: {
    id: 'advanced_circuit',
    name: '고급 회로 조립',
    machine: 'advanced',
    inputs: { iron_plate: 2, copper_cable: 4, circuit: 2 },
    outputs: { advanced_circuit: 1 },
    ticks: 120,
  },
  grid_core: {
    id: 'grid_core',
    name: '그리드 코어 조립',
    machine: 'advanced',
    inputs: { gear: 6, circuit: 4, advanced_circuit: 2 },
    outputs: { grid_core: 1 },
    ticks: 200,
  },
};

export const RECIPE_IDS: readonly RecipeId[] = ['smelt_iron', 'smelt_copper', 'gear', 'copper_cable', 'circuit', 'advanced_circuit', 'grid_core'];

export function isRecipeId(v: unknown): v is RecipeId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(RECIPES, v);
}

/** 설비 종류 → 기본 레시피 계열(전기 조립기·고급 조립기는 조립기 레시피 공유) */
export function recipeClassOf(kind: MachineKind): RecipeClass {
  return kind === 'furnace' ? 'furnace' : 'assembler';
}

const FURNACE_CLASSES: readonly RecipeClass[] = ['furnace'];
const ASSEMBLER_CLASSES: readonly RecipeClass[] = ['assembler'];
const ADVANCED_CLASSES: readonly RecipeClass[] = ['assembler', 'advanced'];

/** 설비가 실행할 수 있는 레시피 계열 목록(고급 조립기 = 조립기 + 고급) */
export function recipeClassesOf(kind: MachineKind): readonly RecipeClass[] {
  return kind === 'furnace' ? FURNACE_CLASSES : kind === 'advanced_assembler' ? ADVANCED_CLASSES : ASSEMBLER_CLASSES;
}

/** 레시피가 설비 종류에서 실행 가능한지(엔진·세이브·청사진 공용 규칙) */
export function isRecipeAllowed(kind: BuildingKind, recipe: RecipeId): boolean {
  return isMachineKind(kind) && recipeClassesOf(kind).includes(RECIPES[recipe].machine);
}

export function recipesFor(machine: MachineKind): RecipeSpec[] {
  const classes = recipeClassesOf(machine);
  return RECIPE_IDS.map((id) => RECIPES[id]).filter((r) => classes.includes(r.machine));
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
  fast_belt: {
    kind: 'fast_belt',
    name: '고속 벨트',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: true,
    description: '일반 벨트의 2배 속도(분당 300개)로 운송합니다. 입출력 규칙은 벨트와 같습니다.',
    powerDemand: 0,
    powerSupply: 0,
    speed: 2,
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
  filter_splitter: {
    kind: 'filter_splitter',
    name: '필터 분배기',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: true,
    description: '뒤쪽 입력 중 선별 아이템은 정면으로만, 나머지는 좌/우로 번갈아 보냅니다(미지정 = 일반 분배기).',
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
  advanced_assembler: {
    kind: 'advanced_assembler',
    name: '고급 조립기',
    width: 2,
    height: 2,
    placeable: true,
    removable: true,
    rotatable: true,
    description: '2×2 대형 설비. 전력(12)을 소비해 2배 속도로 조립하며 고급 레시피를 실행합니다. 둘레 8칸에서 입력, 정면 앞-왼쪽 포트로 출력.',
    powerDemand: 12,
    powerSupply: 0,
    speed: 2,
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
  belt_sensor: {
    kind: 'belt_sensor',
    name: '벨트 센서',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: true,
    description: '벨트처럼 운송하며, 필터와 일치하는 아이템을 실고 있으면 자기 칸 신호선에 1을 출력합니다.',
    powerDemand: 0,
    powerSupply: 0,
    speed: 1,
  },
  logic_gate: {
    kind: 'logic_gate',
    name: '조건 게이트',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: true,
    description: '좌측(A)·우측(B) 신호선 값을 연산(AND/OR/NOT/비교)해 정면 신호선에 0/1을 출력합니다(1틱 지연).',
    powerDemand: 0,
    powerSupply: 0,
    speed: 1,
  },
  chest_sensor: {
    kind: 'chest_sensor',
    name: '재고 센서',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: true,
    description: '정면 상자(저장·공급·요청)의 보유량(필터 없음 = 총량)을 자기 칸 신호선에 정수로 출력합니다.',
    powerDemand: 0,
    powerSupply: 0,
    speed: 1,
  },
  drone_port: {
    kind: 'drone_port',
    name: '드론 포트',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: false,
    description: `드론 ${DRONES_PER_PORT}기를 운용합니다. 반경 ${DRONE_PORT_RANGE}칸 내 공급 상자 → 요청 상자 운반, 충전 중 전력 5 소비.`,
    powerDemand: 5,
    powerSupply: 0,
    speed: 1,
  },
  provider_chest: {
    kind: 'provider_chest',
    name: '공급 상자',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: false,
    description: `모든 면에서 최대 ${CHEST_CAPACITY}개를 받아 드론에 제공합니다(벨트로 배출하지 않음).`,
    powerDemand: 0,
    powerSupply: 0,
    speed: 1,
  },
  requester_chest: {
    kind: 'requester_chest',
    name: '요청 상자',
    width: 1,
    height: 1,
    placeable: true,
    removable: true,
    rotatable: true,
    description: '지정 아이템을 요청 수량까지 드론으로 받아 정면으로 내보냅니다(벨트 입력 불가).',
    powerDemand: 0,
    powerSupply: 0,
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
  return kind === 'furnace' || kind === 'assembler' || kind === 'electric_assembler' || kind === 'advanced_assembler';
}

export function isMinerKind(kind: BuildingKind): boolean {
  return kind === 'miner' || kind === 'electric_miner';
}

/** 운송 노드(아이템 1개를 진행도와 함께 운반) */
export function isTransportKind(kind: BuildingKind): boolean {
  return (
    kind === 'belt' ||
    kind === 'fast_belt' ||
    kind === 'belt_sensor' ||
    kind === 'splitter' ||
    kind === 'filter_splitter' ||
    kind === 'tunnel_in' ||
    kind === 'tunnel_out'
  );
}

/** 벨트와 동일한 입출력 규칙을 따르는 운송 노드(벨트·고속 벨트·벨트 센서) */
export function isBeltLike(kind: BuildingKind): boolean {
  return kind === 'belt' || kind === 'fast_belt' || kind === 'belt_sensor';
}

/** 후면 입력·측면 분배 규칙을 따르는 분배기류 */
export function isSplitterKind(kind: BuildingKind): boolean {
  return kind === 'splitter' || kind === 'filter_splitter';
}

/** 같은 종류 위 배치 시 방향만 교체(무료)하는 건물(벨트·고속 벨트, 이종 간 교체 없음) */
export function isInPlaceReplace(existing: BuildingKind, kind: BuildingKind): boolean {
  return existing === kind && (kind === 'belt' || kind === 'fast_belt');
}

/** 운송 노드의 틱당 진행도 증가량 */
export function transportSpeedOf(kind: BuildingKind): number {
  return kind === 'fast_belt' ? FAST_BELT_SPEED : BELT_SPEED;
}

/** 출력 버퍼에서 정면으로 배출하는 건물 */
export function isOutputKind(kind: BuildingKind): boolean {
  return isMinerKind(kind) || isMachineKind(kind) || kind === 'chest' || kind === 'requester_chest';
}

/** 저장형 상자(보관 상한 CHEST_CAPACITY, output 버퍼 사용) */
export function isChestKind(kind: BuildingKind): boolean {
  return kind === 'chest' || kind === 'provider_chest' || kind === 'requester_chest';
}

/** 신호 on/off 제어를 지원하는 건물 */
export function isControllable(kind: BuildingKind): boolean {
  return isTransportKind(kind) || isMinerKind(kind) || isMachineKind(kind) || kind === 'chest' || kind === 'requester_chest';
}

/** 아이템 필터 설정을 가지는 건물(벨트 센서·재고 센서·요청 상자·필터 분배기) */
export function hasFilter(kind: BuildingKind): boolean {
  return kind === 'belt_sensor' || kind === 'chest_sensor' || kind === 'requester_chest' || kind === 'filter_splitter';
}

/** `amount` 설정 상한(요청 상자 = 상자 용량, 조건 게이트 = 비교 상수 상한, 그 외 = -1 설정 불가) */
export function amountMaxOf(kind: BuildingKind): number {
  return kind === 'requester_chest' ? CHEST_CAPACITY : kind === 'logic_gate' ? GATE_CONST_MAX : -1;
}

/** 건물 설정의 현재값(종류별 적용 항목만) */
export function buildingConfigOf(b: BuildingEntity): BuildingConfig {
  const c: BuildingConfig = {};
  if (hasFilter(b.kind)) c.filter = b.filter;
  if (amountMaxOf(b.kind) >= 0) c.amount = b.amount;
  if (b.kind === 'logic_gate') c.gateOp = b.gateOp;
  if (isControllable(b.kind)) c.control = b.control;
  return c;
}

/** 설정 패치가 건물 종류에 적용 가능하고 값이 범위 안인지(엔진·청사진 공용 규칙) */
export function isValidConfig(kind: BuildingKind, patch: BuildingConfig): boolean {
  if (patch.filter !== undefined) {
    if (!hasFilter(kind)) return false;
    if (patch.filter !== null && !isItemId(patch.filter)) return false;
  }
  if (patch.amount !== undefined) {
    const max = amountMaxOf(kind);
    if (max < 0 || !Number.isInteger(patch.amount) || patch.amount < 0 || patch.amount > max) return false;
  }
  if (patch.gateOp !== undefined && (kind !== 'logic_gate' || !isGateOp(patch.gateOp))) return false;
  if (patch.control !== undefined) {
    if (!isControllable(kind) || (patch.control !== 0 && patch.control !== 1 && patch.control !== 2)) return false;
  }
  return true;
}

export const GATE_OPS: readonly GateOp[] = ['and', 'or', 'not', 'gt', 'lt', 'eq'];
export const GATE_OP_LABELS: Readonly<Record<GateOp, string>> = {
  and: 'A AND B',
  or: 'A OR B',
  not: 'NOT A',
  gt: 'A > K',
  lt: 'A < K',
  eq: 'A = K',
};

export function isGateOp(v: unknown): v is GateOp {
  return typeof v === 'string' && (GATE_OPS as readonly string[]).includes(v);
}

/** 전력을 소비하는 건물 */
export function isPowerConsumer(kind: BuildingKind): boolean {
  return BUILDINGS[kind].powerDemand > 0;
}

/** 배치 가능한 건물 목록(툴바 순서) */
export const BUILDABLE_KINDS: readonly BuildingKind[] = [
  'belt',
  'fast_belt',
  'splitter',
  'filter_splitter',
  'tunnel_in',
  'tunnel_out',
  'chest',
  'miner',
  'furnace',
  'assembler',
  'electric_miner',
  'electric_assembler',
  'advanced_assembler',
  'generator',
  'pole',
  'belt_sensor',
  'logic_gate',
  'chest_sensor',
  'drone_port',
  'provider_chest',
  'requester_chest',
];

/** 건설 비용(진행 모드에서 허브 재고 차감, 철거 시 100% 환불) */
export const BUILD_COSTS: Readonly<Record<BuildingKind, ItemStacks>> = {
  belt: { iron_plate: 1 },
  fast_belt: { iron_plate: 1, gear: 1 },
  splitter: { iron_plate: 5, gear: 2 },
  filter_splitter: { iron_plate: 5, gear: 2, circuit: 2 },
  tunnel_in: { iron_plate: 5, gear: 2 },
  tunnel_out: { iron_plate: 5, gear: 2 },
  chest: { iron_plate: 4 },
  miner: { iron_plate: 8 },
  furnace: { iron_plate: 6 },
  // 톱니는 조립기로만 생산되므로 조립기 비용에 톱니를 넣으면 시작 톱니를 연구에 모두 쓴 경우 소프트락이 된다.
  assembler: { iron_plate: 12 },
  electric_miner: { iron_plate: 10, gear: 4, circuit: 3 },
  electric_assembler: { iron_plate: 8, gear: 4, circuit: 4 },
  // 고급 회로는 고급 조립기로만 생산되므로 비용에 넣지 않는다(소프트락 방지).
  advanced_assembler: { iron_plate: 30, gear: 15, circuit: 15 },
  generator: { iron_plate: 12, gear: 6 },
  pole: { iron_plate: 2, copper_cable: 2 },
  belt_sensor: { iron_plate: 2, circuit: 1 },
  logic_gate: { iron_plate: 2, copper_cable: 2, circuit: 2 },
  chest_sensor: { iron_plate: 2, circuit: 1 },
  drone_port: { iron_plate: 20, gear: 10, circuit: 10 },
  provider_chest: { iron_plate: 6, circuit: 1 },
  requester_chest: { iron_plate: 6, circuit: 2 },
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

/** 위상 정렬 순서(선행 연구가 항상 앞) */
export const RESEARCH_IDS: readonly ResearchId[] = [
  'logistics',
  'electronics',
  'electricity',
  'automation',
  'circuit_network',
  'robotics',
  'fast_logistics',
  'advanced_assembly',
  'core_project',
];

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
  circuit_network: {
    id: 'circuit_network',
    name: '회로망',
    description: '신호선·벨트 센서·재고 센서·조건 게이트를 해금합니다(벨트/설비 on/off 제어).',
    cost: { iron_plate: 30, gear: 10, circuit: 25 },
    requires: ['electronics'],
    unlocksBuildings: ['belt_sensor', 'logic_gate', 'chest_sensor'],
    unlocksRecipes: [],
  },
  robotics: {
    id: 'robotics',
    name: '로보틱스',
    description: '드론 포트와 공급/요청 상자(물류 드론)를 해금합니다.',
    cost: { iron_plate: 40, gear: 30, circuit: 40 },
    requires: ['automation', 'circuit_network'],
    unlocksBuildings: ['drone_port', 'provider_chest', 'requester_chest'],
    unlocksRecipes: [],
  },
  fast_logistics: {
    id: 'fast_logistics',
    name: '고속 물류',
    description: '고속 벨트(2배속)와 필터 분배기(아이템 선별)를 해금합니다.',
    cost: { iron_plate: 60, gear: 40, circuit: 30 },
    requires: ['logistics', 'automation'],
    unlocksBuildings: ['fast_belt', 'filter_splitter'],
    unlocksRecipes: [],
  },
  advanced_assembly: {
    id: 'advanced_assembly',
    name: '고급 조립',
    description: '2×2 고급 조립기와 고급 회로 레시피를 해금합니다.',
    cost: { copper_cable: 60, gear: 40, circuit: 60 },
    requires: ['automation', 'circuit_network'],
    unlocksBuildings: ['advanced_assembler'],
    unlocksRecipes: ['advanced_circuit'],
  },
  core_project: {
    id: 'core_project',
    name: '그리드 코어 프로젝트',
    description: '최종 연구. 그리드 코어 레시피를 해금합니다.',
    cost: { gear: 50, circuit: 100, advanced_circuit: 50 },
    requires: ['fast_logistics', 'advanced_assembly', 'robotics'],
    unlocksBuildings: [],
    unlocksRecipes: ['grid_core'],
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

// ---- 맵 프리셋 ----

export interface MapPresetSpec {
  id: MapPresetId;
  name: string;
  description: string;
  /** 타일 매장 용량 배율(표준 1) */
  depositMul: number;
  /** 원거리 추가 패치 수 배율(표준 1, 보장 패치 3개는 전 프리셋 동일) */
  patchMul: number;
}

export const MAP_PRESET_IDS: readonly MapPresetId[] = ['standard', 'rich', 'sparse'];

export const MAP_PRESETS: Readonly<Record<MapPresetId, MapPresetSpec>> = {
  standard: { id: 'standard', name: '표준', description: '기본 매장량과 패치 밀도', depositMul: 1, patchMul: 1 },
  rich: { id: 'rich', name: '풍부', description: '매장량 2배 · 추가 패치 1.6배', depositMul: 2, patchMul: 1.6 },
  sparse: { id: 'sparse', name: '희소', description: '매장량 0.5배 · 추가 패치 0.5배', depositMul: 0.5, patchMul: 0.5 },
};

export function isMapPresetId(v: unknown): v is MapPresetId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(MAP_PRESETS, v);
}

// ---- 목표·업적 ----

/** 목표 달성 조건(데이터 주도) */
export type GoalCondition =
  | { type: 'deliver'; item: ItemId; amount: number }
  | { type: 'research'; id: ResearchId }
  | { type: 'researchCount'; count: number }
  | { type: 'build'; kind: BuildingKind; count: number }
  | { type: 'power'; supply: number }
  | { type: 'drone'; count: number }
  | { type: 'explore'; count: number };

export interface GoalSpec {
  id: GoalId;
  /** 단계(1부터, HUD는 미달성 목표가 남은 가장 낮은 단계를 표시) */
  stage: number;
  name: string;
  description: string;
  condition: GoalCondition;
}

/** 목표 평가 주기(틱) */
export const GOAL_CHECK_INTERVAL = 20;

export const GOAL_STAGE_NAMES: readonly string[] = ['', '기초 생산', '전자공학과 전력', '자동화', '물류 네트워크', '대규모 공장', '정식 가동'];

export const GOALS: readonly GoalSpec[] = [
  { id: 'first_plates', stage: 1, name: '첫 철판', description: '허브에 철판 100개 납품', condition: { type: 'deliver', item: 'iron_plate', amount: 100 } },
  { id: 'first_gears', stage: 1, name: '톱니 공장', description: '허브에 톱니바퀴 50개 납품', condition: { type: 'deliver', item: 'gear', amount: 50 } },
  { id: 'first_research', stage: 1, name: '첫 연구', description: '연구 1종 완료', condition: { type: 'researchCount', count: 1 } },
  { id: 'electronics', stage: 2, name: '전자공학', description: '연구 「전자공학」 완료', condition: { type: 'research', id: 'electronics' } },
  { id: 'circuits_50', stage: 2, name: '회로 생산', description: '허브에 회로 50개 납품', condition: { type: 'deliver', item: 'circuit', amount: 50 } },
  { id: 'power_on', stage: 2, name: '전력 가동', description: '전력 공급 12 이상으로 설비 가동', condition: { type: 'power', supply: 12 } },
  { id: 'automation', stage: 3, name: '전기 자동화', description: '연구 「전기 자동화」 완료', condition: { type: 'research', id: 'automation' } },
  { id: 'circuit_network', stage: 3, name: '회로망', description: '연구 「회로망」 완료', condition: { type: 'research', id: 'circuit_network' } },
  { id: 'stock_control', stage: 3, name: '재고 관리', description: '재고 센서 1기 설치', condition: { type: 'build', kind: 'chest_sensor', count: 1 } },
  { id: 'robotics', stage: 4, name: '로보틱스', description: '연구 「로보틱스」 완료', condition: { type: 'research', id: 'robotics' } },
  { id: 'drone_deliveries', stage: 4, name: '하늘길 물류', description: '드론 하역 20회', condition: { type: 'drone', count: 20 } },
  { id: 'explorer', stage: 4, name: '탐사가', description: '신규 자원 패치 탐사 1회', condition: { type: 'explore', count: 1 } },
  { id: 'circuits_500', stage: 5, name: '회로 공장', description: '허브에 회로 500개 납품', condition: { type: 'deliver', item: 'circuit', amount: 500 } },
  { id: 'power_grid', stage: 5, name: '발전 단지', description: '전력 공급 96 이상(발전기 8기)으로 설비 가동', condition: { type: 'power', supply: 96 } },
  { id: 'fast_logistics', stage: 6, name: '고속 물류', description: '연구 「고속 물류」 완료', condition: { type: 'research', id: 'fast_logistics' } },
  { id: 'advanced_assembly', stage: 6, name: '고급 조립', description: '연구 「고급 조립」 완료', condition: { type: 'research', id: 'advanced_assembly' } },
  { id: 'advanced_factory', stage: 6, name: '대형 설비', description: '고급 조립기 2기 설치', condition: { type: 'build', kind: 'advanced_assembler', count: 2 } },
  { id: 'advanced_circuits_100', stage: 6, name: '고급 회로 생산', description: '허브에 고급 회로 100개 납품', condition: { type: 'deliver', item: 'advanced_circuit', amount: 100 } },
  { id: 'core_project', stage: 6, name: '그리드 코어 프로젝트', description: '최종 연구 「그리드 코어 프로젝트」 완료', condition: { type: 'research', id: 'core_project' } },
  { id: 'grid_core_25', stage: 6, name: '그리드 포지 완성', description: '허브에 그리드 코어 25개 납품', condition: { type: 'deliver', item: 'grid_core', amount: 25 } },
];

export const GOAL_IDS: readonly GoalId[] = GOALS.map((g) => g.id);

export const GOAL_BY_ID: Readonly<Record<GoalId, GoalSpec>> = (() => {
  const map = {} as Record<GoalId, GoalSpec>;
  for (const g of GOALS) map[g.id] = g;
  return map;
})();

export function isGoalId(v: unknown): v is GoalId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(GOAL_BY_ID, v);
}