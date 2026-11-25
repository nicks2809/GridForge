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
export type ItemId = ResourceType | 'iron_plate' | 'copper_plate' | 'gear' | 'copper_cable' | 'circuit';
export type BuildingKind =
  | 'belt'
  | 'splitter'
  | 'tunnel_in'
  | 'tunnel_out'
  | 'miner'
  | 'electric_miner'
  | 'furnace'
  | 'assembler'
  | 'electric_assembler'
  | 'chest'
  | 'generator'
  | 'pole'
  | 'hub';
export type RecipeId = 'smelt_iron' | 'smelt_copper' | 'gear' | 'copper_cable' | 'circuit';
/** 레시피를 보유하는 생산 설비 종류 */
export type MachineKind = 'furnace' | 'assembler' | 'electric_assembler';
/** 레시피가 속하는 설비 계열(전기 조립기는 조립기 레시피를 공유) */
export type RecipeClass = 'furnace' | 'assembler';

export type ItemStacks = Partial<Record<ItemId, number>>;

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

export type ResearchId = 'logistics' | 'electronics' | 'electricity' | 'automation';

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
}

/** v2 세이브의 건물 레코드(idleTicks 없음) */
export type BuildingEntityV2 = Omit<BuildingEntity, 'idleTicks'>;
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
  buildings: BuildingEntity[];
  stats: HubStats;
  inventory: Record<ItemId, number>;
  sandbox: boolean;
  research: ResearchState;
}

export type PlaceResult = { ok: true; id: number } | { ok: false; reason: string };
