/**
 * GridForge 시뮬레이션 코어 공용 타입.
 * 이 디렉터리(src/sim)는 DOM/Canvas API에 의존하지 않는다.
 */

/** 0 = 북, 1 = 동, 2 = 남, 3 = 서 */
export type Direction = 0 | 1 | 2 | 3;

export const DX: readonly number[] = [0, 1, 0, -1];
export const DY: readonly number[] = [-1, 0, 1, 0];

export function rotateCW(d: Direction): Direction {
  return ((d + 1) & 3) as Direction;
}

export function rotateCCW(d: Direction): Direction {
  return ((d + 3) & 3) as Direction;
}

export function opposite(d: Direction): Direction {
  return ((d + 2) & 3) as Direction;
}

export function isDirection(v: unknown): v is Direction {
  return v === 0 || v === 1 || v === 2 || v === 3;
}

export interface TileCoord {
  x: number;
  y: number;
}

export type ResourceType = 'iron_ore' | 'copper_ore' | 'coal';
export type ItemId =
  | ResourceType
  | 'iron_plate'
  | 'copper_plate'
  | 'gear'
  | 'copper_cable'
  | 'circuit'
  | 'advanced_circuit'
  | 'grid_core';
export type BuildingKind =
  | 'belt'
  | 'fast_belt'
  | 'splitter'
  | 'filter_splitter'
  | 'tunnel_in'
  | 'tunnel_out'
  | 'miner'
  | 'electric_miner'
  | 'furnace'
  | 'assembler'
  | 'electric_assembler'
  | 'advanced_assembler'
  | 'chest'
  | 'generator'
  | 'pole'
  | 'belt_sensor'
  | 'logic_gate'
  | 'chest_sensor'
  | 'drone_port'
  | 'provider_chest'
  | 'requester_chest'
  | 'hub';
export type RecipeId = 'smelt_iron' | 'smelt_copper' | 'gear' | 'copper_cable' | 'circuit' | 'advanced_circuit' | 'grid_core';
/** 레시피를 보유하는 생산 설비 종류 */
export type MachineKind = 'furnace' | 'assembler' | 'electric_assembler' | 'advanced_assembler';
/** 레시피가 속하는 설비 계열(전기 조립기는 조립기 레시피를, 고급 조립기는 조립기 + 고급 레시피를 사용) */
export type RecipeClass = 'furnace' | 'assembler' | 'advanced';

export type ItemStacks = Partial<Record<ItemId, number>>;

/** 조건 게이트 연산: A = 좌측 네트워크 값, B = 우측 네트워크 값, K = amount */
export type GateOp = 'and' | 'or' | 'not' | 'gt' | 'lt' | 'eq';
/** 신호 제어 모드: 0 = 무관, 1 = 값 > 0일 때 가동, 2 = 값 = 0일 때 가동 */
export type ControlMode = 0 | 1 | 2;

/** 건물별 사용자 설정(신호·드론). UI 변경은 CommandHistory 경유. */
export interface BuildingConfig {
  filter?: ItemId | null;
  amount?: number;
  gateOp?: GateOp;
  control?: ControlMode;
}

/**
 * 모든 건물을 단일 구조체로 표현한다(직렬화 단순화 목적).
 * 종류별로 사용하지 않는 필드는 기본값을 유지한다.
 */
export interface BuildingEntity {
  id: number;
  kind: BuildingKind;
  /** 점유 영역의 좌상단 타일 좌표 */
  x: number;
  y: number;
  dir: Direction;
  /** 운송 노드(belt/splitter)가 운반 중인 아이템 */
  item: ItemId | null;
  /** 운송 노드: 타일 내 진행도 0..1 / 생산 설비: 현재 제작 경과 틱 */
  progress: number;
  /** 생산 설비 입력 버퍼(용광로의 연료 coal 포함) */
  input: ItemStacks;
  /** 생산 설비/채굴기 출력 버퍼 */
  output: ItemStacks;
  /** 용광로 잔여 연료 틱 */
  fuelTicks: number;
  recipe: RecipeId | null;
  /** 분배기 다음 출력 측(0 = 좌, 1 = 우) */
  splitterToggle: 0 | 1;
  /** 채굴기 채굴 쿨다운 틱 */
  cooldown: number;
  /** 직전 틱 가동 여부(렌더링 전용 표시값) */
  active: boolean;
  /** 벨트/지하 입구 합류 라운드로빈 커서: 다음 우선 입력 측 방향(0..3) */
  inputCursor: Direction;
  /** 채굴기/생산 설비 연속 비가동 틱(병목 표시용, 상한 IDLE_TICKS_CAP) */
  idleTicks: number;
  /** 벨트 센서 감지 아이템 / 재고 센서 집계 아이템 / 요청 상자 요청 아이템 / 필터 분배기 선별 아이템(null = 전체/미지정) */
  filter: ItemId | null;
  /** 조건 게이트 비교 상수 / 요청 상자 요청 수량 */
  amount: number;
  /** 조건 게이트 연산 */
  gateOp: GateOp;
  /** 신호 제어 모드 */
  control: ControlMode;
  /** 조건 게이트 현재 출력(0/1, 1틱 지연 의미론을 위해 저장) */
  signal: number;
}

export interface HubStats {
  /** 누적 납품량 */
  delivered: Record<ItemId, number>;
  /** 초 단위 60칸 링 버퍼(분당 처리량 집계용) */
  buckets: Record<ItemId, number[]>;
  bucketIndex: number;
  /** 10초 단위 60칸 링 버퍼(최근 10분 처리량 그래프용) */
  history: Record<ItemId, number[]>;
  historyIndex: number;
}

export type ResearchId =
  | 'logistics'
  | 'electronics'
  | 'electricity'
  | 'automation'
  | 'circuit_network'
  | 'robotics'
  | 'fast_logistics'
  | 'advanced_assembly'
  | 'core_project';

/** 맵 생성 프리셋(매장량 배율·추가 패치 밀도) */
export type MapPresetId = 'standard' | 'rich' | 'sparse';

/** 목표(업적) id — registry.GOALS 참조 */
export type GoalId =
  | 'first_plates'
  | 'first_gears'
  | 'first_research'
  | 'electronics'
  | 'circuits_50'
  | 'power_on'
  | 'automation'
  | 'circuit_network'
  | 'stock_control'
  | 'robotics'
  | 'drone_deliveries'
  | 'explorer'
  | 'circuits_500'
  | 'power_grid'
  | 'fast_logistics'
  | 'advanced_assembly'
  | 'advanced_factory'
  | 'advanced_circuits_100'
  | 'core_project'
  | 'grid_core_25';

export interface GoalState {
  /** 달성한 목표와 달성 tick(달성 순서) */
  completed: Array<[GoalId, number]>;
}

/** 드론 단계: 0 = 포트 대기(충전), 1 = 적재 이동, 2 = 하역 이동, 3 = 귀환 */
export type DronePhase = 0 | 1 | 2 | 3;

export interface DroneState {
  id: number;
  /** 소속 드론 포트 건물 id */
  port: number;
  /** 현재 위치(타일 좌표, 타일 중심 = 정수 + 0.5) */
  x: number;
  y: number;
  /** 직전 틱 위치(렌더링 보간용) */
  px: number;
  py: number;
  phase: DronePhase;
  /** 공급 상자 id(0 = 없음) */
  src: number;
  /** 요청 상자 id(0 = 없음) */
  dst: number;
  /** 예약/운반 아이템 */
  item: ItemId | null;
  /** 예약(단계 1) 또는 운반(단계 2) 수량 */
  count: number;
  /** 잔여 에너지(0..DRONE_ENERGY_MAX) */
  energy: number;
}

/** 신규 패치 탐사 기록(로드 시 시드 + 순번으로 재현) */
export interface Exploration {
  resource: ResourceType;
  x: number;
  y: number;
  radius: number;
}

export interface ResearchState {
  /** 진행 중인 연구(없으면 null) */
  active: ResearchId | null;
  /** 연구별 투입 누적량(연구 전환 시에도 보존) */
  progress: Record<ResearchId, ItemStacks>;
  /** 완료한 연구(완료 순서) */
  completed: ResearchId[];
}

export interface WorldState {
  seed: number;
  width: number;
  height: number;
  tick: number;
  /** 타일별 자원 코드(0 = 없음, registry.RESOURCE_BY_CODE 참조) */
  resources: Uint8Array;
  /** 타일별 점유 건물 id(0 = 비어 있음) */
  occupancy: Int32Array;
  buildings: Map<number, BuildingEntity>;
  /** id 오름차순 정렬 목록(결정론적 순회 및 렌더링 핫루프 전용) */
  buildingList: BuildingEntity[];
  nextId: number;
  hubId: number;
  stats: HubStats;
  /** 허브 재고(납품 시 증가, 건설·연구로 소모) */
  inventory: Record<ItemId, number>;
  /** 샌드박스 모드: 건설 비용·해금 무시 */
  sandbox: boolean;
  research: ResearchState;
  /** 신호선 오버레이(타일별 0/1, 점유 맵과 독립) */
  wires: Uint8Array;
  /** 물류 드론(id 오름차순) */
  drones: DroneState[];
  nextDroneId: number;
  /** 타일별 누적 채굴량(유한 매장량) */
  mined: Int32Array;
  /** 탐사 기록(순서 = 적용 순서) */
  explorations: Exploration[];
  /** 맵 생성 프리셋(지형·매장 용량 재생성에 사용) */
  preset: MapPresetId;
  /** 목표·업적 달성 상태 */
  goals: GoalState;
  /** 드론 하역 누적 횟수(목표 카운터) */
  droneDeliveries: number;
  /** [파생] 타일별 매장 용량(시드·좌표 해시·프리셋 배율, 세이브 미포함) */
  depositCap: Uint16Array;
  /** [파생] 이번 틱 신호로 정지된 건물 타일(1 = 정지, 세이브 미포함) */
  signalOff: Uint8Array;
}

/** v3 세이브의 건물 레코드(신호·드론 설정 없음) */
export type BuildingEntityV3 = Omit<BuildingEntity, 'filter' | 'amount' | 'gateOp' | 'control' | 'signal'>;
/** v2 세이브의 건물 레코드(idleTicks 없음) */
export type BuildingEntityV2 = Omit<BuildingEntityV3, 'idleTicks'>;
/** v1 세이브의 건물 레코드(inputCursor 없음, v1 아이템/건물만 존재) */
export type BuildingEntityV1 = Omit<BuildingEntityV2, 'inputCursor'>;
/** v1/v2 통계(10분 이력 없음) */
export type HubStatsV2 = Omit<HubStats, 'history' | 'historyIndex'>;

export interface SaveSnapshotV1 {
  schemaVersion: 1;
  seed: number;
  width: number;
  height: number;
  tick: number;
  nextId: number;
  hubId: number;
  buildings: BuildingEntityV1[];
  stats: HubStatsV2;
}

export interface SaveSnapshotV2 {
  schemaVersion: 2;
  seed: number;
  width: number;
  height: number;
  tick: number;
  nextId: number;
  hubId: number;
  buildings: BuildingEntityV2[];
  stats: HubStatsV2;
}

export interface SaveSnapshotV3 {
  schemaVersion: 3;
  seed: number;
  width: number;
  height: number;
  tick: number;
  nextId: number;
  hubId: number;
  buildings: BuildingEntityV3[];
  stats: HubStats;
  inventory: Record<ItemId, number>;
  sandbox: boolean;
  research: ResearchState;
}

export interface SaveSnapshotV4 {
  schemaVersion: 4;
  seed: number;
  width: number;
  height: number;
  tick: number;
  nextId: number;
  hubId: number;
  buildings: BuildingEntity[];
  stats: HubStats;
  inventory: Record<ItemId, number>;
  sandbox: boolean;
  research: ResearchState;
  /** 신호선이 있는 타일 인덱스(오름차순) */
  wires: number[];
  drones: DroneState[];
  nextDroneId: number;
  /** [타일 인덱스, 누적 채굴량] 희소 목록(인덱스 오름차순, 0 제외) */
  mined: Array<[number, number]>;
  explorations: Exploration[];
}

export interface SaveSnapshotV5 extends Omit<SaveSnapshotV4, 'schemaVersion'> {
  schemaVersion: 5;
  preset: MapPresetId;
  goals: GoalState;
  droneDeliveries: number;
}

/** v6: 7주차 아이템(고급 회로·그리드 코어) 통계·재고 항목 포함, 신규 건물 종류(고속 벨트·필터 분배기·2×2 고급 조립기) */
export interface SaveSnapshotV6 extends Omit<SaveSnapshotV5, 'schemaVersion'> {
  schemaVersion: 6;
}

export type PlaceResult = { ok: true; id: number } | { ok: false; reason: string };
