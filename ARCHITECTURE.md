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
  engine --> save
  transport --> production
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
2. `TransportSolver.advance` — 벨트/분배기 아이템 진행도 += `BELT_SPEED`(1/8)
3. `TransportSolver.resolveAll` — 진행도 1 도달 아이템 이송
4. 채굴기/생산 설비 `tick`
5. 채굴기/생산 설비 정면 배출(`pushToFront`)
6. `tick += 1`

### 운송 규칙
- 벨트 1칸 = 아이템 최대 1개. 8틱/타일(분당 150개).
- 벨트는 뒤/옆에서 입력, **정면 타일로부터의 입력은 거부**(마주보기 방지).
- 분배기(1×1)는 **후면에서만 입력**, 좌/우 교대 출력, 한쪽 불가 시 다른 쪽.
- 해석은 하류 우선 재귀. 각 노드는 틱당 1회만 해석 → 아이템은 틱당 최대 1칸 이동.
- 모든 칸이 가득 차고 전부 준비된 **순수 벨트 순환**은 동시 회전(교착·복제 방지). 분배기가 포함된 순환은 막힘으로 처리.
- 생산 설비/채굴기는 1×1, 모든 면 입력(설비), 정면 1칸으로 출력.

### 생산 규칙
- 채굴기: 자원 타일 위에서만 설치, 20틱/개, 출력 버퍼 1, 매장량 무한(후속 주차에서 유한화 검토).
- 용광로: 연료(석탄) 1개 = 128틱. 레시피 `null`이면 첫 광석으로 자동 고정. 입력 버퍼 재료당 10, 출력 10.
- 조립기: 기본 레시피 `gear`(철판 2 → 톱니 1, 40틱).
- 제작 시작 시 재료 즉시 소모, 출력 공간 부족 시 시작하지 않음.
- 레시피 변경은 제작 중이거나 무관한 재료가 남아 있으면 거부(아이템 소실 방지).

## 3. 세이브 스키마 (`schemaVersion: 1`)
```ts
interface SaveSnapshotV1 {
  schemaVersion: 1; seed; width; height; tick; nextId; hubId;
  buildings: BuildingEntity[]; // id 오름차순
  stats: { delivered; buckets /* 아이템별 60칸 */; bucketIndex };
}
```
- `localStorage` 키: `gridforge.save.v1`, 10초 주기 + 탭 숨김/종료 시 자동 저장.
- `deserializeWorld`는 예외 대신 `{ok:false, error}`를 반환하며 스키마 버전·좌표 범위·레지스트리 ID·점유 충돌·허브 유일성·채굴기 자원 위치를 검증한다.
- 스키마 변경 시: `schemaVersion` 증가 + `migrateV1toV2` 형태의 순수 함수 + 테스트 추가.

## 4. 렌더링 / 루프 불변식
- `requestAnimationFrame` 루프에서 프레임 `dt`는 최대 250ms로 클램핑, 틱 어큐뮬레이터로 고정 스텝 실행(배속 시 상한 = 5틱 × 배속).
- 렌더러는 `alpha = acc / TICK_MS`로 벨트 아이템 위치를 보간한다(시뮬레이션 상태는 변경하지 않음).
- `devicePixelRatio`는 `Math.min(dpr, 2)`로 상한.
- 렌더 핫루프에서 객체/배열/문자열 생성 금지(스크래치 객체 재사용, 폰트 문자열 캐시).
- `Renderer.dispose()`는 `ResizeObserver`를, `App.dispose()`는 `requestAnimationFrame`·타이머·이벤트 리스너를 해제한다(Vite HMR 대응).

## 5. 확장 지점
| 추가 대상 | 위치 |
| :--- | :--- |
| 아이템 / 레시피 | `registry.ts`의 `ITEM_IDS`, `ITEMS`, `RECIPES` (+ 세이브 검증은 자동 반영) |
| 신규 건물 | `types.ts` `BuildingKind` → `registry.ts` `BUILDINGS` → `engine.step` 처리 → `renderer.drawShape` → `controller.TOOL_ORDER` |
| 신규 시스템(전력 등) | `src/sim/<system>.ts` 모듈 + `engine.step`에 단계 추가 + `ARCHITECTURE.md` 틱 순서 갱신 |
