# ARCHITECTURE.md — GridForge 설계 계약

> 이 문서의 "불변식"은 후속 주차에서도 유지해야 하는 계약이다. 변경이 불가피하면 이 문서와 테스트를 먼저 갱신한다.

## 1. 레이어 구조

```mermaid
flowchart LR
  subgraph Browser
    main["main.ts (고정 틱 루프 / 저장)"]
    input["input/controller.ts"]
    hud["ui/hud.ts (DOM)"]
    render["render/renderer.ts + camera.ts (Canvas2D)"]
  end
  subgraph Headless["src/sim (DOM 의존성 0)"]
    engine["engine.ts (SimulationEngine)"]
    transport["transport.ts"]
    production["production.ts"]
    power["power.ts (PowerSystem)"]
    registry["registry.ts (데이터 테이블)"]
    worldGen["worldGen.ts"]
    save["save.ts"]
  end
  input -->|커맨드 API| engine
  hud -->|커맨드 API| engine
  render -->|읽기 전용| engine
  main --> engine
  engine --> transport
  engine --> production
  engine --> power
  engine --> save
  transport --> production
  power --> production
  worldGen --> registry
```

## 2. 시뮬레이션 불변식
| 항목 | 값 / 규칙 |
| :--- | :--- |
| 틱 속도 | 고정 20 TPS (`TICK_MS = 50`) |
| 맵 | 64×64, 좌표 원점 좌상단, `x` 우측 증가, `y` 하단 증가 |
| 방향 | `0=북, 1=동, 2=남, 3=서`, `DX/DY` 테이블 사용 |
| 점유 | `occupancy[y*width+x] = buildingId` (0 = 빈 타일). 모든 배치/철거는 `SimulationEngine.place/remove` 단일 관문 |
| 순회 순서 | `world.buildingList`(id 오름차순)만 사용 → 결정론 보장 |
| 난수 | `mulberry32(seed)`만 사용. 지형은 시드로 재생성(세이브에 미포함) |
| 허브 | 2×2, 맵 중앙(31,31), 철거·회전 불가, 모든 아이템 수락 |

### 틱 처리 순서 (`SimulationEngine.step`)
1. `rollStats` — 20틱마다 처리량 링 버퍼 회전
2. `TransportSolver.advance` — 운송 노드(벨트/분배기/지하 입·출구) 아이템 진행도 += `BELT_SPEED`(1/8)
3. `TransportSolver.resolveAll` — 진행도 1 도달 아이템 이송(지하 벨트 페어 이송, 합류 라운드로빈 포함)
4. `PowerSystem.settle` — 전력망(dirty 시 재구성) 수요/공급 정산, 발전기 연소, 망별 만족도 산출
5. 채굴기/생산 설비 `tick` — 속도 = 기본 속도 × 만족도(비전력 설비는 1)
6. 채굴기/생산 설비/저장 상자 정면 배출(`pushToFront`, 합류 라운드로빈 포함)
7. `tick += 1`

### 운송 규칙
- 벨트 1칸 = 아이템 최대 1개. 8틱/타일(분당 150개).
- 벨트는 뒤/옆에서 입력, **정면 타일로부터의 입력은 거부**(마주보기 방지).
- 분배기(1×1)는 **후면에서만 입력**, 좌/우 교대 출력, 한쪽 불가 시 다른 쪽.
- 해석은 하류 우선 재귀. 각 노드는 틱당 1회만 해석 → 아이템은 틱당 최대 1칸 이동.
- 모든 칸이 가득 차고 전부 준비된 **순수 벨트 순환**은 동시 회전(교착·복제 방지). 분배기·지하 벨트가 포함된 순환은 막힘으로 처리.
- 생산 설비/채굴기/상자는 1×1, 모든 면 입력(설비), 정면 1칸으로 출력.

### 지하 벨트
- 입구(`tunnel_in`)는 벨트와 같은 입력 규칙(정면 제외), 출구(`tunnel_out`)는 **연결된 입구로부터만** 입력.
- 페어링: 입구 진행 방향 1..`TUNNEL_MAX_GAP+1`(=5)칸 내 **같은 방향 첫 출구**(사이 최대 4칸). 같은 방향 입구를 먼저 만나면 미연결. 출구의 역방향 스캔은 대칭 규칙 → 1:1 보장.
- 페어는 저장하지 않고 매번 점유 맵 스캔으로 판정(≤5회 조회). 지하 구간 이동은 즉시(입구 8틱 + 출구 8틱).

### 합류 라운드로빈
- 대상: **비어 있는** 벨트/지하 입구. 목표의 `inputCursor`(0..3)부터 정면을 제외한 측을 순회해 **첫 번째 준비된 공급원만** 이송을 허용한다.
- 준비된 공급원: 운송 단계 = 아직 해석되지 않은(marks 없음) 진행도 1의 운송 노드 + 출력 버퍼가 있는 정면 지향 설비 / 배출 단계 = 출력 버퍼 설비만.
- 이송 성공 시 `inputCursor = 입력 측 + 1`. 후보 집합은 단계 내 단조 감소하므로 승자는 같은 틱에 반드시 이송(분배기가 반대쪽을 택하는 경우 1틱 지연만 발생) → 교착 없음.

### 생산 규칙
- 채굴기: 자원 타일 위에서만 설치, 20틱/개, 출력 버퍼 1, 매장량 무한(후속 주차에서 유한화 검토).
- 전기 채굴기: 동일 규칙 + 진행 `cooldown += 2 × 만족도`(만족도 1에서 10틱/개).
- 용광로: 연료(석탄) 1개 = 128틱. 레시피 `null`이면 첫 광석으로 자동 고정. 입력 버퍼 재료당 10, 출력 10.
- 조립기: 기본 레시피 `gear`(철판 2 → 톱니 1, 40틱). 구리선(구리판 1 → 구리선 2, 20틱), 회로(철판 1 + 구리선 3 → 회로 1, 60틱).
- 전기 조립기: 조립기 레시피 공유(`recipeClassOf`), 진행 `progress += 1.5 × 만족도`.
- 제작 시작 시 재료 즉시 소모, 출력 공간 부족 또는 속도 0(무전력)이면 시작하지 않음.
- 레시피 변경은 제작 중이거나 무관한 재료가 남아 있으면 거부(아이템 소실 방지).
- 저장 상자: 모든 면 입력, 총 48개 상한, 정면으로 틱당 1개 배출(레지스트리 순서).

### 전력 규칙 (`power.ts`)
| 항목 | 값 / 규칙 |
| :--- | :--- |
| 석탄 발전기 | 석탄만 수락(버퍼 5), 석탄 1개 = 160틱, 출력 12. **소속 망 수요 > 0일 때만** 연소(부분 부하도 1틱/틱) |
| 전신주 | 배선 반경 유클리드 ≤ 6(전신주 간), 공급 영역 Chebyshev 반경 2(5×5) |
| 망 구성 | 유니온-파인드(루트 = 최소 id). 발전기/소비 설비는 자신을 덮는 전신주 중 **최소 id** 전신주의 망에 귀속 |
| 수요 | 이번 틱 작업 가능한 소비 설비만 계상(`wantsToWork`): 전기 채굴기 4, 전기 조립기 6 |
| 만족도 | `demand === 0 ? 1 : min(1, supply / demand)`. 미연결 소비 설비 = 0 |
| HUD 전체 만족도 | Σ min(공급, 수요) / 전체 수요(미연결 설비 수요 포함) |
| 파생 상태 | 망 구조·만족도는 세이브 미포함. `place/remove` 시 dirty → 다음 정산 시 재구성(결정론적 id 순회) |

## 3. 세이브 스키마 (`schemaVersion: 2`)
```ts
interface SaveSnapshotV2 {
  schemaVersion: 2; seed; width; height; tick; nextId; hubId;
  buildings: BuildingEntity[]; // id 오름차순, inputCursor(0..3) 포함
  stats: { delivered; buckets /* 아이템별 60칸, copper_cable·circuit 포함 */; bucketIndex };
}
```
- `localStorage` 키: `gridforge.save.v2`, 10초 주기 + 탭 숨김/종료 시 자동 저장. v2 키가 없으면 `gridforge.save.v1`을 읽어 마이그레이션(기존 키는 삭제하지 않음).
- `deserializeWorld`는 예외 대신 `{ok:false, error}`를 반환하며 스키마 버전·좌표 범위·레지스트리 ID·점유 충돌·허브 유일성·(전기) 채굴기 자원 위치·레시피-설비 계열·`inputCursor` 범위를 검증한다.
- `progress`/`cooldown`은 유한 비음수 실수(전력 만족도에 따른 소수 진행), `fuelTicks`는 정수.
- `migrateV1toV2`(순수 함수): `schemaVersion=2`, 모든 건물 `inputCursor=0`, 통계에 신규 아이템 0 보충. v1 픽스처(`tests/fixtures/save-v1.json`, v1 코드로 생성)로 회귀 테스트.
- 스키마 변경 시: `schemaVersion` 증가 + `migrateV2toV3` 형태의 순수 함수 + 테스트 추가.

## 4. 렌더링 / 루프 불변식
- `requestAnimationFrame` 루프에서 프레임 `dt`는 최대 250ms로 클램핑, 틱 어큐뮬레이터로 고정 스텝 실행(배속 시 상한 = 5틱 × 배속).
- 렌더러는 `alpha = acc / TICK_MS`로 벨트 아이템 위치를 보간한다(시뮬레이션 상태는 변경하지 않음).
- `devicePixelRatio`는 `Math.min(dpr, 2)`로 상한.
- 렌더 핫루프에서 객체/배열/문자열 생성 금지(스크래치 객체 재사용, 폰트 문자열 캐시).
- `Renderer.dispose()`는 `ResizeObserver`를, `App.dispose()`는 `requestAnimationFrame`·타이머·이벤트 리스너를 해제한다(Vite HMR 대응).

## 5. 확장 지점
| 추가 대상 | 위치 |
| :--- | :--- |
| 아이템 / 레시피 | `registry.ts`의 `ITEM_IDS`, `ITEMS`, `RECIPES` (+ 세이브 검증은 자동 반영, 통계 항목 추가 시 마이그레이션에 보충 로직 필요) |
| 신규 건물 | `types.ts` `BuildingKind` → `registry.ts` `BUILDINGS`(전력 소비/공급·속도 포함) → `engine.step` 처리 → `transport.acceptItem` → `renderer.drawShape` → `controller.TOOL_ORDER/TOOL_KEYS` → `hud` 라벨·인스펙터 |
| 신규 시스템(전력 등) | `src/sim/<system>.ts` 모듈 + `engine.step`에 단계 추가 + `ARCHITECTURE.md` 틱 순서 갱신 |
