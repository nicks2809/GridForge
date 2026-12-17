# ARCHITECTURE.md — GridForge 설계 계약

> 이 문서의 "불변식"은 후속 주차에서도 유지해야 하는 계약이다. 변경이 불가피하면 이 문서와 테스트를 먼저 갱신한다.

## 1. 레이어 구조

```mermaid
flowchart LR
  subgraph Browser
    main["main.ts (고정 틱 루프 / 저장)"]
    settings["settings.ts (환경 설정)"]
    input["input/controller.ts"]
    hud["ui/hud.ts (DOM)"]
    render["render/renderer.ts + camera.ts (Canvas2D)"]
    assets["render/assets.ts (아틀라스·밉·패턴)"]
    minimap["render/minimap.ts"]
    audio["audio/sound.ts (Web Audio)"]
  end
  subgraph Headless["src/sim (DOM 의존성 0)"]
    engine["engine.ts (SimulationEngine)"]
    transport["transport.ts"]
    footprint["footprint.ts (다중 타일 출력 포트)"]
    production["production.ts"]
    power["power.ts (PowerSystem)"]
    signals["signals.ts (SignalSystem)"]
    drones["drones.ts (DroneSystem)"]
    deposits["deposits.ts (매장량·탐사)"]
    goals["goals.ts (목표·업적)"]
    economy["economy.ts (허브 재고·건설 비용)"]
    research["research.ts (연구 트리·해금)"]
    history["history.ts (CommandHistory)"]
    blueprint["blueprint.ts (청사진)"]
    registry["registry.ts (데이터 테이블)"]
    worldGen["worldGen.ts"]
    save["save.ts"]
  end
  input -->|커맨드 API| history
  hud -->|커맨드 API| history
  history -->|커맨드 API| engine
  history --> blueprint
  hud -->|연구·샌드박스·탐사| engine
  render -->|읽기 전용| engine
  minimap -->|읽기 전용| engine
  main --> engine
  main --> audio
  main --> settings
  main --> assets
  audio --> settings
  render --> assets
  hud --> assets
  engine --> transport
  transport --> footprint
  engine --> production
  engine --> power
  engine --> signals
  engine --> drones
  engine --> deposits
  engine --> goals
  engine --> economy
  engine --> research
  engine --> save
  transport --> production
  transport --> signals
  power --> production
  power --> drones
  production --> deposits
  worldGen --> registry
```

## 2. 시뮬레이션 불변식
| 항목 | 값 / 규칙 |
| :--- | :--- |
| 틱 속도 | 고정 20 TPS (`TICK_MS = 50`) |
| 맵 | 기본 64×64(`MAP_WIDTH/HEIGHT`), 새 맵 옵션 128×128(`CreateOptions.width/height`, 세이브 검증 상한 256). 좌표 원점 좌상단, `x` 우측 증가, `y` 하단 증가. 추가 자원 패치 수는 면적 비례(64×64 = 10개, 기존 지형 불변) × 프리셋 배율(아래 맵 프리셋 규칙) |
| 방향 | `0=북, 1=동, 2=남, 3=서`, `DX/DY` 테이블 사용 |
| 점유 | `occupancy[y*width+x] = buildingId` (0 = 빈 타일). 모든 배치/철거는 `SimulationEngine.place/remove` 단일 관문 |
| 순회 순서 | `world.buildingList`(id 오름차순)만 사용 → 결정론 보장 |
| 난수 | `mulberry32(seed)`만 사용. 지형은 시드 + 프리셋 + 탐사 기록으로 재생성(세이브에 자원 배열 미포함) |
| 허브 | 2×2, 맵 중앙(`hubOrigin` = (w/2−1, h/2−1), 64×64에서 (31,31)), 철거·회전 불가, 모든 아이템 수락 |
| 파생 상태 | `world.depositCap`(타일 용량), `world.signalOff`(이번 틱 신호 정지 타일), 전력망·신호망 구조는 세이브하지 않고 재계산 |

### 틱 처리 순서 (`SimulationEngine.step`)
1. `rollStats` — 20틱마다 분당 처리량 링 버퍼, 200틱(10초)마다 10분 이력 링 버퍼 회전
2. `SignalSystem.evaluate` — (dirty 시 재구성) 네트워크 값 = 센서 + 직전 게이트 출력 합 → 제어 건물 `signalOff` 확정 → 게이트 새 출력 저장(다음 틱 반영)
3. `TransportSolver.advance` — 운송 노드(벨트/고속 벨트/벨트 센서/분배기/필터 분배기/지하 입·출구) 아이템 진행도 += `BELT_SPEED`(1/8, 고속 벨트만 `FAST_BELT_SPEED` 1/4), 신호 정지 노드 제외
4. `TransportSolver.resolveAll` — 진행도 1 도달 아이템 이송(지하 벨트 페어 이송, 합류 라운드로빈 포함, 신호 정지 노드는 내보내지 않음)
5. `PowerSystem.settle` — 전력망(dirty 시 재구성) 수요/공급 정산, 발전기 연소, 망별 만족도 산출(드론 포트 = 충전 중일 때만 수요)
6. 채굴기/생산 설비 `tick` — 속도 = 기본 속도 × 만족도(비전력 설비는 1), 신호 정지 시 비가동, 직후 `idleTicks` 갱신
7. 채굴기/생산 설비/저장 상자/요청 상자 정면 배출(`pushToFront`, 합류 라운드로빈 포함, 신호 정지 제외)
8. `DroneSystem.step` — (10틱마다) 배정 → 이동·적재·하역 → 포트 충전
9. `advanceResearch` — 활성 연구에 허브 재고 투입, 비용 충족 시 완료(`lastCompletedResearch`, 파생 값)
10. `evaluateGoals` — (진행 모드·`tick % 20 === 0`일 때만) 미달성 목표 검사 → 달성 기록(`lastCompletedGoals`, 파생 값). 전력 조건은 5단계 정산 값 사용
11. `tick += 1`

허브 납품(`hubAccept`)은 3·4·7단계 중 발생하며 누적 납품·분당 버킷·10분 이력·**허브 재고**를 동시에 1 증가시킨다.

### 경제 / 연구 규칙 (`economy.ts`, `research.ts`)
| 항목 | 값 / 규칙 |
| :--- | :--- |
| 모드 | `world.sandbox`. `true`면 해금·비용 무시(헤드리스 `SimulationEngine.create` 기본값 = 하위 호환). 게임 UI 첫 실행 = 진행 모드(`false`). 새 맵/초기화는 현재 모드 유지 |
| 허브 재고 | `world.inventory`(정수, 아이템별). 시작 재고 `START_INVENTORY` = 철판 150 · 톱니 12 |
| 건설 비용 | `BUILD_COSTS`(registry). `place` 성공 시 차감, `remove` 시 100% 환불, 같은 종류 벨트 위 배치(벨트→벨트, 고속 벨트→고속 벨트 = 방향 교체, `isInPlaceReplace`)는 무료이며 이종 벨트 간 교체는 거부. 내부 아이템은 환불하지 않음 |
| 배치 검사 순서 | `canPlace`: 배치 가능 종류 → **해금** → 맵 범위/겹침 → 채굴기 자원 → **비용**(`ignoreCost` 옵션으로 생략 가능, 청사진 총비용 검사용) |
| 해금 | 초기: 벨트·상자·채굴기·용광로·조립기 / 제련 2종·톱니. 연구: 물류(분배기·지하 벨트), 전자공학(구리선·회로 레시피), 전력(선행 전자공학; 발전기·전신주), 전기 자동화(선행 전력; 전기 채굴기·전기 조립기), 회로망(선행 전자공학; 신호선·벨트 센서·조건 게이트·**재고 센서**), 로보틱스(선행 전기 자동화·회로망; 드론 포트·공급/요청 상자), **7주차 최종 티어**: 고속 물류(선행 물류·전기 자동화; 고속 벨트·필터 분배기, 철판 60·톱니 40·회로 30), 고급 조립(선행 전기 자동화·회로망; 2×2 고급 조립기·고급 회로 레시피, 구리선 60·톱니 40·회로 60), 그리드 코어 프로젝트(선행 고속 물류·고급 조립·로보틱스; 그리드 코어 레시피, 톱니 50·회로 100·고급 회로 50) |
| 연구 진행 | 활성 연구 1개. 매 틱 `ITEM_IDS` 순서로 `min(남은 필요량, 재고)`를 재고 → `progress[id]`로 이전. 연구별 진행분은 전환·중지해도 보존 |
| 레시피 | `setRecipe`는 진행 모드에서 미해금 레시피 거부. 이미 배치된 건물은 샌드박스 해제 후에도 유지 |

### 병목 분류 (`production.machineStatus`)
- 대상: 채굴기·생산 설비. `active`이면 `WORKING`. 아니면 **신호 정지(`DISABLED`)** → (채굴기: 자원 없음/고갈 →) 출력 막힘 → 입력 부족 → 전력 없음 → 연료 없음 순서로 판정(레시피 없음 포함). 정수 상수(`MachineStatus`)로 반환해 렌더 핫루프 할당 없음.
- 표시용 `bottleneckStatus`는 `idleTicks ≥ BOTTLENECK_IDLE_TICKS(20)`일 때만 사유 반환(1틱 깜박임 억제).

### 실행 취소 / 청사진 (`history.ts`, `blueprint.ts`)
- UI의 모든 월드 변경(배치·철거·회전·레시피·붙여넣기·**신호선 칠하기/지우기·건물 설정**)은 `CommandHistory` 경유 → 엔진 공개 API. 철거 취소는 레시피와 설정(필터·수량·연산·제어)을 복원한다. 이력은 세이브 미포함, 새 맵/로드 시 초기화, 상한 200. 연구·샌드박스·탐사는 이력 대상이 아니다.
- 레코드는 대상 건물 id를 기억하고 id 일치 시에만 역연산. 철거 취소/배치 재실행으로 재생성된 건물의 새 id는 이력 전체 **및 처리 중인 항목(`inFlight`)**에 재매핑(같은 항목 안 후속 레시피·설정 레코드가 redo에서 실패하던 4주차 잠재 결함을 5주차에 수정, 회귀 테스트 포함). 드래그·붙여넣기는 1개 항목(배치 묶음), 하위 레코드별 `done` 플래그로 부분 실패 후에도 redo 일관성 유지.
- **청사진 v2** = `{width, height, entries[{kind,dx,dy,dir,recipe,config}], wires[{dx,dy}]}`(허브 제외, 건물·신호선 합집합 경계 상자로 트림, dy→dx 정렬, 신호선만 있는 청사진 허용). `config`는 `buildingConfigOf`(종류별 적용 항목: 필터·수량·연산·제어)의 스냅샷. 회전 `(dx,dy) → (h-1-dy, dx)`를 건물·신호선에 동일 적용, 회전 가능 건물만 방향 +1. **다중 타일(w×h) 건물은 원점 보정 `(dx,dy) → (H − dy − h, dx)`**(1×1은 기존 식과 동일), 캡처 경계 상자는 점유 영역 전체를 포함(원점이 선택 영역 안인 건물만 캡처). 게이트 좌/우 입력·재고 센서 정면·필터 분배기 정면/측면·다중 타일 출력 포트는 `dir` 기준 상대 의미이므로 설정은 회전 불변.
- 공유 문자열(v2): `{"format":"gridforge-blueprint","version":2,"width","height","entries":[[kind,dx,dy,dir,recipe,cfg|null]],"wires":[[dx,dy]]}`. `parseBlueprint`는 **v1(5-튜플, wires 없음, 설정 기본값)과 v2를 모두 수락**하고 형식·버전·크기(≤64)·엔트리 수(≤4096)·신호선 수(≤4096)·좌표(다중 타일은 점유 영역이 청사진 크기 안)·종류·레시피 계열(`isRecipeAllowed`)·설정(키 화이트리스트 + `isValidConfig`, 엔진 `configure`와 동일 규칙)·중복 칸(건물은 점유 칸 기준/신호선 각각)을 검증. 직렬화는 항상 v2.
- 붙여넣기는 all-or-nothing: `planPaste`가 전 엔트리 배치 가능(해금·지형·겹침, 벨트 위 벨트 허용)·레시피 해금·신호선(맵 범위·회로망 해금, **기존 신호선 칸은 건너뛰고 무료**)·총비용(신호선 구리선 1/칸 포함)을 사전 검증한 뒤에만 배치 → 레시피 → 설정(변경분만 기록) → 신호선 순으로 1개 이력 항목에 기록. 결과 `{placed, wires}`.

### 운송 규칙
- 벨트 1칸 = 아이템 최대 1개. 8틱/타일(분당 150개). **벨트 센서·고속 벨트는 모든 운송 규칙에서 벨트와 동일**(`isBeltLike`). 고속 벨트만 진행 속도 2배(4틱/타일, 분당 300개). 고속·일반 혼합 순수 벨트 순환도 동시 회전 대상.
- 벨트는 뒤/옆에서 입력, **정면 타일로부터의 입력은 거부**(마주보기 방지).
- 분배기(1×1)는 **후면에서만 입력**, 좌/우 교대 출력, 한쪽 불가 시 다른 쪽.
- 필터 분배기(1×1, `isSplitterKind`)는 후면 입력만. `filter`와 일치하는 아이템은 **정면으로만**(막히면 대기, 측면 우회 없음 = 순도 보장), 불일치 아이템은 분배기와 같이 좌/우 교대(`splitterToggle`). `filter = null`이면 전 아이템 불일치(일반 분배기와 동일). 합류 중재(`outputsInto`)는 운반 아이템의 실제 출력 방향만 공급원으로 본다. 신호 제어 가능, 청사진 v2 설정(`filter`) 포함, 비용 철판 5·톱니 2·회로 2.
- 해석은 하류 우선 재귀. 각 노드는 틱당 1회만 해석 → 아이템은 틱당 최대 1칸 이동.
- 모든 칸이 가득 차고 전부 준비된 **순수 벨트(벨트 센서 포함) 순환**은 동시 회전(교착·복제 방지). 분배기·지하 벨트·신호 정지 노드가 포함된 순환은 막힘으로 처리.
- 생산 설비/채굴기/상자는 모든 면 입력(설비), **출력 포트 1칸**으로 출력. 공급 상자는 모든 면 입력·배출 없음, 요청 상자는 벨트 입력 거부·정면 배출.
- **출력 포트(`footprint.outputPort`)**: n×n 건물의 정면 가장자리 **앞-왼쪽 칸** 바로 바깥. N `(x, y−1)` · E `(x+n, y)` · S `(x+n−1, y+n)` · W `(x−1, y+n−1)`(회전 대칭). 출처 칸 = 포트에 인접한 자기 점유 칸(합류 중재의 입력 측·벨트 정면 입력 거부 판정에 사용). 1×1은 기존 정면 타일·자기 칸과 동일. 포트 칸이 허브면 직접 납품, 맵 밖이면 배출 없음. 스크래치 객체 기록(핫루프 할당 없음).
- **2×2 입력**: 점유 칸 둘레 8개 인접 칸 어디서든(`machineAccept`는 출처 위치 무관).

### 지하 벨트
- 입구(`tunnel_in`)는 벨트와 같은 입력 규칙(정면 제외), 출구(`tunnel_out`)는 **연결된 입구로부터만** 입력.
- 페어링: 입구 진행 방향 1..`TUNNEL_MAX_GAP+1`(=5)칸 내 **같은 방향 첫 출구**(사이 최대 4칸). 같은 방향 입구를 먼저 만나면 미연결. 출구의 역방향 스캔은 대칭 규칙 → 1:1 보장.
- 페어는 저장하지 않고 매번 점유 맵 스캔으로 판정(≤5회 조회). 지하 구간 이동은 즉시(입구 8틱 + 출구 8틱).

### 합류 라운드로빈
- 대상: **비어 있는** 벨트/지하 입구. 목표의 `inputCursor`(0..3)부터 정면을 제외한 측을 순회해 **첫 번째 준비된 공급원만** 이송을 허용한다.
- 준비된 공급원: 운송 단계 = 아직 해석되지 않은(marks 없음) 진행도 1의 운송 노드 + 출력 버퍼가 있는 정면 지향 설비 / 배출 단계 = 출력 버퍼 설비만. **신호로 정지된 공급원은 준비된 공급원이 아니다**(양보 대상이 되면 본선 기아 발생 → `signals.test.ts` 회귀 테스트).
- 이송 성공 시 `inputCursor = 입력 측 + 1`. 후보 집합은 단계 내 단조 감소하므로 승자는 같은 틱에 반드시 이송(분배기가 반대쪽을 택하는 경우 1틱 지연만 발생) → 교착 없음.

### 생산 규칙
- 채굴기: 자원 타일 위에서만 설치, 20틱/개, 출력 버퍼 1, **유한 매장량**(아래 매장량 규칙).
- 전기 채굴기: 동일 규칙 + 진행 `cooldown += 2 × 만족도`(만족도 1에서 10틱/개).
- 용광로: 연료(석탄) 1개 = 128틱. 레시피 `null`이면 첫 광석으로 자동 고정. 입력 버퍼 재료당 10, 출력 10.
- 조립기: 기본 레시피 `gear`(철판 2 → 톱니 1, 40틱). 구리선(구리판 1 → 구리선 2, 20틱), 회로(철판 1 + 구리선 3 → 회로 1, 60틱).
- 전기 조립기: 조립기 레시피 공유(`recipeClassesOf`), 진행 `progress += 1.5 × 만족도`.
- **고급 조립기**(2×2, 회전 가능, 전력 12, 비용 철판 30·톱니 15·회로 15): 레시피 계열 `assembler` + `advanced`(`isRecipeAllowed`, 기본 `advanced_circuit`), 진행 `progress += 2 × 만족도`. 고급 회로(철판 2 + 구리선 4 + 회로 2 → 1, 120틱), 그리드 코어(톱니 6 + 회로 4 + 고급 회로 2 → 1, 200틱)는 고급 조립기 전용. 비용에 고급 회로를 넣지 않는다(소프트락 방지).
- 제작 시작 시 재료 즉시 소모, 출력 공간 부족 또는 속도 0(무전력)이면 시작하지 않음.
- 레시피 변경은 제작 중이거나 무관한 재료가 남아 있으면 거부(아이템 소실 방지).
- 저장 상자: 모든 면 입력, 총 48개 상한, 정면으로 틱당 1개 배출(레지스트리 순서).

### 전력 규칙 (`power.ts`)
| 항목 | 값 / 규칙 |
| :--- | :--- |
| 석탄 발전기 | 석탄만 수락(버퍼 5), 석탄 1개 = 160틱, 출력 12. **소속 망 수요 > 0일 때만** 연소(부분 부하도 1틱/틱) |
| 전신주 | 배선 반경 유클리드 ≤ 6(전신주 간), 공급 영역 Chebyshev 반경 2(5×5) |
| 망 구성 | 유니온-파인드(루트 = 최소 id). 발전기/소비 설비는 자신을 덮는 전신주 중 **최소 id** 전신주의 망에 귀속. 다중 타일 설비는 **점유 칸 중 하나라도** 공급 영역 안이면 연결(만족도 조회는 원점 칸 인덱스) |
| 수요 | 이번 틱 작업 가능한 소비 설비만 계상(`wantsToWork`): 전기 채굴기 4, 전기 조립기 6, 고급 조립기 12 |
| 만족도 | `demand === 0 ? 1 : min(1, supply / demand)`. 미연결 소비 설비 = 0 |
| HUD 전체 만족도 | Σ min(공급, 수요) / 전체 수요(미연결 설비 수요 포함) |
| 파생 상태 | 망 구조·만족도는 세이브 미포함. `place/remove` 시 dirty → 다음 정산 시 재구성(결정론적 id 순회) |
| 드론 포트 | 소비 설비(전력 5). 수요는 소속 대기 드론 중 에너지 < 최대인 드론이 있을 때만(`DroneSystem.portNeedsCharge`, 직전 드론 단계 기준 파생 집합) |

### 신호 규칙 (`signals.ts`)
| 항목 | 값 / 규칙 |
| :--- | :--- |
| 신호선 | `world.wires`(타일별 0/1) **점유 맵과 독립된 오버레이** → 벨트·설비 아래 배선 가능. 비용 구리선 1/칸(철거 환불), 해금 = 회로망 |
| 네트워크 | 4방향 인접 신호선 칸의 연결 요소(유니언-파인드, 루트 = 최소 타일 인덱스, 번호 = 루트 등장 순). **조건 게이트 칸은 절연**. 신호선·건물 변경·설정 변경 시 dirty → 다음 평가에서 재구성 |
| 네트워크 값 | 소스 출력 합(정수). 벨트 센서 = 필터(null = 전체)와 일치하는 아이템 보유 시 자기 칸에 1, **재고 센서 = 정면 칸 상자(저장·공급·요청)의 보유량(필터 null = 총량, 지정 시 해당 아이템 수)을 자기 칸에**, 조건 게이트 = 저장된 `signal`을 정면 칸에 |
| 재고 센서 | 1×1, 회전 가능, 아이템 입출력 없음(운송 노드 아님·입력 거부), 제어 대상 아님. 정면 판독은 매 평가 점유 맵 조회(구조 캐시 없음 → 철거·재배치 즉시 반영), 정면이 상자가 아니거나 맵 밖이면 0. 상자 자체가 출력하지 않는 이유: 상자 `control`이 같은 칸을 읽어 자기 귀환이 생기고, v4 세이브의 상자 아래 신호선 동작이 바뀌기 때문. 비용 철판 2·회로 1, 해금 = 회로망 |
| 조건 게이트 | A = 좌측 칸 값, B = 우측 칸 값, K = `amount`(0..9999). `and`·`or`·`not`(A = 0)·`gt`/`lt`/`eq`(A vs K) → 0/1. 이번 틱 값으로 계산해 `signal`에 저장 → **다음 틱 네트워크에 반영(1틱 지연)**. 순환 회로도 결정론적 |
| 제어 | `control`: 0 무관 · 1 값 > 0일 때 가동 · 2 값 = 0일 때 가동(자기 칸 네트워크, 없으면 0; **다중 타일 설비는 점유 칸들의 서로 다른 네트워크 값 합** → 회전·청사진 회전 불변, `signalOff`는 원점 칸에 기록). 대상(`isControllable`): 운송 노드(이동 정지, 입력은 허용)·채굴기·생산 설비(생산·배출 정지, 전력 수요 0)·저장/요청 상자(배출 정지) |

### 드론 규칙 (`drones.ts`)
| 항목 | 값 / 규칙 |
| :--- | :--- |
| 구성 | 포트 1기 = 드론 2기(배치 시 생성 · 철거 시 소멸, 운반 중 화물 포함). 드론 id는 `nextDroneId`로 별도 발급, `world.drones`는 id 오름차순 |
| 배정 | 10틱마다. 요청 상자(필터 지정·수량 > 0) id 순 → 부족량 = min(요청량 − 보유 − 해당 아이템 이동 중, 48 − 총보유 − 전체 이동 중) → Chebyshev ≤ 24 공급 상자를 (거리², id) 순으로, 가용(보유 − 예약) > 0이고 유효 드론이 있는 첫 상자 선택. 드론 = 소속 포트 반경 12 안에 두 상자가 모두 있고 (대기 또는 귀환 중)·에너지 ≥ 300인 드론 중 공급 상자에 가장 가까운 것(동률 id). 1회 최대 4개 |
| 예약 | 저장하지 않음. 단계 1(적재 이동) 드론의 `src`/`item`/`count`가 예약, 단계 1·2의 `dst`/`item`/`count`가 아이템별·전체 이동 중 수량 → 매 배정에서 파생 |
| 이동 | 직선 0.25타일/틱(`Math.sqrt`), 비행 1틱 = 에너지 1(최대 600), 에너지 0이면 0.05타일/틱. 도착: 공급 상자에서 min(예약, 보유) 적재(0이면 취소) → 요청 상자에 하역(용량 초과분 소멸, 예약으로 발생하지 않음) → 귀환 → 대기 |
| 충전 | 대기 드론 에너지 += 4 × 포트 전력 만족도(미연결 포트 = 0) |
| 하역 카운터 | 요청 상자 하역 1회마다 `world.droneDeliveries += 1`(모드 무관, 목표 조건용, 세이브 v5) |
| 철거 | 단계 1(적재 이동)에서는 `src`·`dst` 중 하나라도 없거나 종류가 다르면 적재 전에 즉시 취소·귀환(공급 상자 재고 보존). 단계 2(하역 이동)에서 `dst`가 사라지면 취소·귀환하며 운반 중 화물은 소멸. 건물 id는 재사용되지 않으므로 오참조 없음 |

### 매장량 / 탐사 규칙 (`deposits.ts`)
| 항목 | 값 / 규칙 |
| :--- | :--- |
| 용량 | `depositCap[idx]` = 1500 + hash32(seed, idx) mod 1501(파생). 잔여 = 용량 − `mined[idx]` |
| 채굴 | 채굴 1회마다 `mined += 1`(**샌드박스는 누적하지 않음 = 무한**). 잔여 0 = 고갈: 자원 코드는 유지, `resourceAt` = null(신규 채굴기 배치 불가, 기존 채굴기 "자원 없음(고갈)") |
| 탐사 | `engine.explore(resource)`. 비용 철판 20 + 10 × 탐사 횟수, **해당 자원 잔여 총량 0이면 무료**. 순번 n의 전용 난수로 후보 12곳(가장자리 3칸 제외, 허브 중심 거리 ≥ 10) 중 점수(점유 칸 × 4 − 새 자원 칸) 최소 선택, 다른 전용 난수로 경계 노이즈. 자원 코드 0인 칸(허브 주변 제외)만 덮어쓴다. 실행 취소 대상 아님 |
| 재현 | `explorations[]`(자원·중심·반경)를 기본 지형 위에 순서대로 다시 찍는다(점유와 무관 → 로드 시 동일) |

### 맵 프리셋 (`registry.MAP_PRESETS`)
| 프리셋 | 매장 용량 배율 `depositMul` | 추가 패치 배율 `patchMul` |
| :--- | :--- | :--- |
| `standard` 표준 | 1 | 1 |
| `rich` 풍부 | 2 | 1.6 |
| `sparse` 희소 | 0.5 | 0.5 |
- 용량 = `floor((1500 + hash32 mod 1501) × depositMul)`(최대 6000 < Uint16), 추가 패치 수 = `max(1, round(10 × 면적/4096 × patchMul))`. 보장 패치 3개(철·구리·석탄, 허브 거리 9~12)는 전 프리셋 공통(단, 난수열을 추가 패치와 공유하므로 각도는 프리셋별로 다를 수 있음).
- **`standard`는 4주차 지형·용량과 비트 단위 동일**(v4 코드로 계산한 FNV 골든 해시를 `tests/worldGen.test.ts`가 고정). `world.preset`은 세이브(v5)에 포함되어 로드 시 같은 프리셋으로 지형·용량을 재생성한다. UI: 새 맵 프리셋 셀렉트, 초기화는 현재 프리셋 유지, 모드 배지에 프리셋 이름 표시.

### 목표·업적 규칙 (`goals.ts`, `registry.GOALS`)
| 항목 | 값 / 규칙 |
| :--- | :--- |
| 정의 | 데이터 주도 `GOALS`(20개, 6단계: 기초 생산 / 전자공학과 전력 / 자동화 / 물류 네트워크 / 대규모 공장 / **정식 가동**(고속 물류·고급 조립 연구, 고급 조립기 2기, 고급 회로 100, 그리드 코어 프로젝트, 그리드 코어 25 납품)). 조건 종류: `deliver`(누적 납품 ≥ N)·`research`(완료)·`researchCount`(완료 수 ≥ N)·`build`(종류별 현존 건물 수 ≥ N)·`power`(공급 ≥ N **그리고 수요 > 0**)·`drone`(하역 누적 ≥ N)·`explore`(탐사 ≥ N) |
| 평가 | 틱 10단계, `GOAL_CHECK_INTERVAL = 20`틱마다 미달성 목표만. `build`만 건물 목록 스캔. 새 달성이 없으면 공유 빈 배열 반환(할당 없음) |
| 달성 | `world.goals.completed`에 `[id, tick]` 추가(달성 순서, 영구 — 이후 조건이 내려가도 유지) |
| 모드 | **진행 모드에서만 진행**(샌드박스 = 일시정지). 조건이 누적 상태 기반이므로 샌드박스 해제·v4 마이그레이션 후 다음 평가에서 소급 달성 |
| UI | 우측 패널 상단 「목표」: 현재 단계(미달성이 남은 최저 단계) 목표의 진행률 막대·달성 수(n/20), 단계 배지 6종, 달성 시 토스트·효과음 |

## 3. 세이브 스키마 (`schemaVersion: 6`)
```ts
interface SaveSnapshotV6 {
  schemaVersion: 6; seed; width; height; tick; nextId; hubId;
  buildings: BuildingEntity[]; // id 오름차순, inputCursor(0..3)·idleTicks(정수)·filter·amount·gateOp·control(0..2)·signal(0/1) 포함
  stats: { delivered; buckets /* 아이템별 60칸(1초) */; bucketIndex; history /* 아이템별 60칸(10초) */; historyIndex }; // v6: 고급 회로·그리드 코어 항목 포함
  inventory: Record<ItemId, number>; // 허브 재고(전 아이템 10종, 비음수 정수)
  sandbox: boolean;
  research: { active: ResearchId | null; progress: Partial<Record<ResearchId, ItemStacks>>; completed: ResearchId[] };
  wires: number[];                 // 신호선 타일 인덱스(엄격 오름차순)
  drones: DroneState[];            // id 오름차순 {id, port, x, y, px, py, phase 0..3, src, dst, item, count 0..4, energy 0..600}
  nextDroneId: number;
  mined: Array<[number, number]>;  // [타일 인덱스, 누적 채굴량] 희소(인덱스 오름차순, 0 제외)
  explorations: { resource; x; y; radius }[]; // 적용 순서
  preset: 'standard' | 'rich' | 'sparse';     // v5: 맵 프리셋(지형·용량 재생성)
  goals: { completed: Array<[GoalId, number]> }; // v5: [목표 id, 달성 tick] 달성 순
  droneDeliveries: number;                    // v5: 드론 하역 누적(목표 카운터)
}
```
- `localStorage` 키: `gridforge.save.v6`, 10초 주기 + 탭 숨김/종료 시 자동 저장. v6 키가 없으면 `gridforge.save.v5` → `v4` → `v3` → `v2` → `v1` 순서로 읽어 마이그레이션(기존 키는 삭제하지 않음). 사용자 설정(음소거 `muted` · 그래픽 모드 `graphics: 'sprite' | 'classic'`)은 별도 키 `gridforge.settings`에 `src/settings.ts`를 통해 병합 저장한다(레거시 `{muted}` 하위 호환).
- `deserializeWorld`는 v1 → `migrateV1toV2` → `migrateV2toV3` → `migrateV3toV4` → `migrateV4toV5` → `migrateV5toV6` 체인 후 v6 규칙으로 검증하며, 예외 대신 `{ok:false, error}`를 반환한다. 검증: 스키마 버전·좌표 범위·레지스트리 ID·점유 충돌·허브 유일성·(전기) 채굴기 자원 위치(탐사 재현 후 자원 코드 기준, 고갈 타일 허용)·레시피-설비 계열·`inputCursor`/`idleTicks`·통계 링 버퍼·재고·연구, **v4 추가**: filter(`hasFilter` = 벨트 센서·재고 센서·요청 상자만)·amount(요청 상자 ≤ 48, 조건 게이트 ≤ 9999, 그 외 = 0)·gateOp·control(제어 가능 건물만)·signal(게이트만 1)·wires(범위·정렬·중복)·mined(자원 타일·용량 이하·정렬)·explorations(자원·좌표·반경 1..8, 최대 1000)·drones(소속 포트 존재·좌표/에너지 범위·단계-화물 일관성·비가동 시 `src = dst = 0`·id 오름차순 < nextDroneId; 가동 시 `src`/`dst`는 철거되었을 수 있어 id 범위만), **v5 추가**: preset(레지스트리 ID)·goals(`[id, tick]` 쌍, 알려진 id, 중복 없음, tick 비감소·현재 tick 이하)·droneDeliveries(비음수 정수), **v6 추가**: 신규 아이템 통계·재고 필수, filter 허용 건물에 필터 분배기 추가, 레시피는 `isRecipeAllowed`(고급 레시피는 고급 조립기만), 2×2 점유 영역 맵 범위·격침.
- `progress`/`cooldown`은 유한 비음수 실수(전력 만족도에 따른 소수 진행), `fuelTicks`·`idleTicks`는 정수.
- `migrateV1toV2`(순수 함수): `schemaVersion=2`, 모든 건물 `inputCursor=0`, 통계에 신규 아이템 0 보충. v1 픽스처(`tests/fixtures/save-v1.json`, v1 코드로 생성)로 회귀 테스트.
- `migrateV2toV3`(순수 함수): `schemaVersion=3`, 모든 건물 `idleTicks=0`, `history` 0 채움·`historyIndex=0`, **`sandbox=true`**(무료 건설 시절 데이터 보존), **`inventory` = 누적 납품량 복사**, 연구 진행 없음. v2 픽스처(`tests/fixtures/save-v2.json`, 커밋 `f4bc2bb` 코드로 생성)로 회귀 테스트.
- `migrateV3toV4`(순수 함수): `schemaVersion=4`, 모든 건물 `filter=null, amount=0, gateOp='and', control=0, signal=0`, `wires=[]`·`drones=[]`·`nextDroneId=1`·`mined=[]`(v3 시절 무한 매장량 → 전 타일 미채굴으로 시작)·`explorations=[]`. v3 픽스처(`tests/fixtures/save-v3.json`, 커밋 `4c1f568` 코드로 생성: 시드 3030, tick 600, 진행 모드, 연구 2종 완료·전력 진행 중, 건물 33)로 회귀 테스트.
- `migrateV4toV5`(순수 함수): `schemaVersion=5`, `preset='standard'`(v4 지형·용량과 비트 단위 동일), `goals.completed=[]`(조건 기반 → 진행 모드에서 다음 평가 시 소급 달성), `droneDeliveries=0`. 건물 필드 변경 없음(재고 센서는 v5에서 추가된 종류이므로 v4 데이터에 없음). v4 픽스처(`tests/fixtures/save-v4.json`, 커밋 `2b3c9f6` 코드로 생성: 시드 4040, tick 400, 진행 모드, 신호선 10칸·벨트 센서·조건 게이트·제어 벨트·드론 2기·채굴량·탐사 1회·물류 연구 진행 중, 건물 14)로 회귀 테스트.
- `migrateV5toV6`(순수 함수): `schemaVersion=6`, 통계 `delivered`(0)·`buckets`/`history`(60칸 0)·허브 `inventory`(0)에 신규 아이템(고급 회로·그리드 코어)을 **없을 때만** 보충(멱등 — v1→v2·v2→v3는 현재 `ITEM_IDS` 기준으로 이미 보충하므로 체인 전체 호환). 건물·연구·목표 필드 변경 없음(신규 연구는 `progress` 누락 허용 규칙으로 빈 진행). v5 픽스처(`tests/fixtures/save-v5.json`, 커밋 `a60940c` 코드로 생성: 시드 5050, `rich`, tick 800, 진행 모드, 연구 3종 완료·전기 자동화 진행 중, 목표 4종, 신호선·센서 2종·게이트·제어 벨트·드론 2기·채굴량·탐사 1회, 건물 23)로 회귀 테스트.
- 스키마 변경 시: `schemaVersion` 증가 + `migrateV6toV7` 형태의 순수 함수 + 이전 버전 코드로 만든 픽스처 테스트 추가.

## 4. 렌더링 / 루프 불변식
- `requestAnimationFrame` 루프에서 프레임 `dt`는 최대 250ms로 클램핑, 틱 어큐뮬레이터로 고정 스텝 실행(배속 시 상한 = 5틱 × 배속).
- 렌더러는 `alpha = acc / TICK_MS`로 벨트 아이템 위치를 보간한다(시뮬레이션 상태는 변경하지 않으며, 신호로 정지된 노드는 보간·쉐브론 위상을 고정한다).
- `devicePixelRatio`는 `Math.min(dpr, 2)`로 상한.
- 렌더 핫루프에서 객체/배열/문자열 생성 금지(스크래치 객체 재사용, 폰트 문자열 캐시). 병목 배지는 정수 상태 코드로 판정.
- 청사진 붙여넣기 고스트의 엔트리별 배치 가능 여부(`pasteValid`)는 렌더러가 아닌 컨트롤러가 호버 타일 변경·월드 변경·HUD 주기(200ms, 재고 변동)마다 계산해 캐시한다.
- 처리량 그래프는 HUD 갱신 주기(200ms)에만 별도 `<canvas>`에 다시 그린다.
- `Renderer.dispose()`는 `ResizeObserver`를, `SpriteAtlas.dispose()`는 런타임 밉/패턴/시트 참조를, `App.dispose()`는 `requestAnimationFrame`·타이머·이벤트 리스너·미니맵·사운드·아틀라스를 해제한다(Vite HMR 대응).
- **스프라이트 아틀라스(`render/assets.ts`) & 그래픽 모드**:
  - `public/assets/atlas.png`(1024×1280 투명 PNG, 52프레임 — 6주차 46프레임은 1024×1024 영역 좌표 고정, 7주차 6프레임은 하단 y = 1024 행)과 `atlas.json`(버전·크기·프레임 좌표·소켓 앵커)을 `BASE_URL` 기준으로 비동기 로드한다. `validateAtlasManifest`가 필수 프레임(건물 22·아이템 10·오버레이/드론 6·지형/광맥/고갈 5·도구 아이콘 3·목표 단계 배지 6)·경계·비겹침을 검증한다.
  - 로드 완료 시 3단 밉(128/64/32px, 2px 패딩 + 벨트형 진행 축 에지 복제) 시트(10×11 슬롯, 2×2를 먼저 할당)에 회전 가능 본체 14종(2×2 고급 조립기 포함)을 4방향 사전 베이크하고, 지면·광맥 3종·고갈 데칼은 2×2 타일 주기 `CanvasPattern`으로, HUD 아이콘(가동부·발광·쉐브론 합성, 48칸 중 42칸 사용)은 단일 8×6 데이터 URL 시트(`--hud-sheet`)로 구성한다. 다중 타일 오버레이 앵커·반경은 풋프린트 타일 수(n)로 스케일하고 중심 `x + n/2` 기준으로 회전한다(고급 조립기는 `gear_electric` 재사용). 다중 타일 출력 화살표·고스트 화살표는 출력 포트 쪽 점유 칸에 그리며, 고스트 포트 계산은 렌더러 스크래치 건물(`portProbe`)을 재사용한다.
  - 로드 전·404·손상 시 예외나 콘솔 오류 없이 `status = 'failed'`로 전환하고 즉시 기존 절차적 도형(클래식 벡터)으로 폴백한다. 그래픽 모드 토글(`V` 키 또는 상단 바 버튼)은 `gridforge.settings`에 영속화되며 `documentElement.dataset.graphics`로 HUD 아이콘까지 즉시 전환한다.
  - 가동부(채굴기 드릴·조립기 기어·드론 로터)는 본체와 분리된 오버레이로 `setTransform` 직접 설정(할당·`save/restore` 없음)으로 회전하며, 용광로·발전기는 사전 렌더된 방사형 발광 캔버스로 맥동한다. 전선은 스프라이트 상세 모드에서 중앙 크로스암(`y + 0.5`)에 연결된다.
- **LOD**: 타일당 16px 미만이면 그래픽 모드와 무관하게 건물을 종류별 일괄 사각형 경로(`drawSimpleBatch`)로, 자원은 패턴·자갈 없이 단색 일괄로 그린다. 10px 미만은 아이템을 벡터 점으로, 6px 미만은 벨트 아이템을 생략한다. 상세 모드에서도 지형/광맥/고갈은 패턴 일괄 채움, 벨트 쉐브론은 일괄 경로 1회로 그린다.
- 신호선은 건물 위 오버레이(값 > 0 네트워크는 밝은 녹색, 같은 네트워크 인접 칸만 연결선), 신호선 도구 선택 시 굵게. 제어 건물은 우하단 사각(초록 가동/빨강 정지). 드론은 `px,py → x,y`를 `alpha`로 보간.
- 미니맵(`render/minimap.ts`)은 HUD 주기(200ms)에만 갱신: 타일 1개 = 1px `ImageData`(맵 크기 변경 시에만 재생성) → 오프스크린 캔버스 → 168px로 확대, 뷰포트 사각형, 클릭/드래그 = 카메라 이동.
- 효과음(`audio/sound.ts`): 첫 `pointerdown`/`keydown` 캡처 단계에서 `AudioContext` 생성·`resume()`(첫 클릭 효과음 누락 방지), 실행 상태가 아니면 재생하지 않음. 램프는 `setValueAtTime` 앵커 후 `exponentialRampToValueAtTime`(최소 0.0001), 재생 끝난 노드는 `onended`에서 `disconnect`. 같은 소리 최소 간격 45ms. 시뮬레이션과 무관(결정론 영향 없음).
- 상단 바 높이(줄바꿈)는 `--hud-top`, 인스펙터 하단은 `--insp-bottom`, **하단 툴바 점유 높이(줄바꿈 시 증가, 최소 96px)는 `--hud-bottom`** CSS 변수로 전달해 패널·미니맵·토스트 겹침을 막는다(ResizeObserver). 진행 모드의 잠금 아이콘 포함 툴바는 1600px 미만에서 2줄로 줄바꿈될 수 있으며, 미니맵은 툴바 위(`bottom: var(--hud-bottom)`)에 놓인다.
- 토스트는 최대 3줄 스택(줄별 만료, 같은 문구는 갱신) — 세이브 변환 직후 목표 달성 등 연속 알림이 서로 덮어쓰지 않는다.
- 청사진 붙여넣기 고스트는 v2 신호선을 칸 중앙 녹색 사각으로 표시한다. 재고 센서는 정면 프로브·막대 도형 + 판독값 > 0 램프.

### 성능 기준선 / WebWorker 분리 판단
- 완료 기준 벤치마크(`tests/benchmark.test.ts`, `buildTenThousand`): 128×128 헤드리스 월드 건물 12,434(전기 채굴·제련·신호·드론 218기 혼합), 200틱 평균 < 25ms/틱(20TPS 예산 50ms의 50%)을 단언. 측정 평균 약 3.1~3.5ms/틱, p95 약 4.8~5.8ms(타일 인덱스 에포크 `marks`·종류별 파생 목록·`gridIndexByTile` 적용 후).
- 브라우저 실측(헤드리스 Chromium, 1만 건물 월드 주입): 4주차 클래식 모드 시뮬레이션 `step` 평균 2.1~2.4ms/틱 · 20.0~20.1 TPS(약 26~31 FPS), 6주차 스프라이트 모드(10,500 건물) 기본 줌 19.95 TPS · 최소 줌 LOD 19.99 TPS 유지, 7주차 고속/일반 벨트 혼합 15,018 건물 상세 줌 20.71 TPS · LOD 19.99 TPS.
- 7주차 이후 헤드리스 벤치마크 평균은 같은 환경 A/B에서 6주차 3.1~4.1ms ↔ 7주차 3.8~5.3ms(출력 포트 계산·종류별 속도 분기, 측정 편차 포함) — 예산 50ms 대비 충분한 여유.
- 판단: 메인 스레드 시뮬레이션이 1배속 예산의 약 5~7%만 사용하므로 **WebWorker 분리는 보류**. 필요 시 설계: `src/sim`은 DOM 무의존이므로 워커에서 `SimulationEngine`을 소유하고, 메인은 커맨드(`CommandHistory` 호출)를 메시지로 보내며, 워커는 틱마다 렌더용 최소 상태(건물 위치/종류/방향/아이템/활성, 드론 좌표)를 `Transferable` 배열로 게시한다. 렌더러의 `engine` 직접 참조를 읽기 전용 뷰 인터페이스로 교체하는 것이 선행 작업이다.

## 5. 확장 지점
| 추가 대상 | 위치 |
| :--- | :--- |
| 아이템 / 레시피 | `registry.ts`의 `ITEM_IDS`, `ITEMS`, `RECIPES` (+ 세이브 검증은 자동 반영, 통계·재고 항목 추가 시 마이그레이션에 보충 로직 필요). 연구 해금이 필요하면 `RESEARCH[].unlocksRecipes`, 아니면 `INITIAL_RECIPES`. 스프라이트는 `art/PROMPTS.md` 스타일로 생성 후 `art/sprites/` + `tools/build_atlas.py` 재패킹 |
| 신규 건물 | `types.ts` `BuildingKind` → `registry.ts` `BUILDINGS`(전력 소비/공급·속도·`width/height` 포함)·`BUILD_COSTS`·`BUILDABLE_KINDS`·해금(`INITIAL_BUILDINGS` 또는 `RESEARCH[].unlocksBuildings`)·필요 시 `isControllable`/`isOutputKind`/`isChestKind` → `engine.step` 처리 → `transport.acceptItem` → `art/sprites/` + `tools/build_atlas.py`(기존 좌표 고정, 하단 확장 행 `CELLS_128_W7`의 남은 7칸 또는 `ATLAS_HEIGHT` 증가) → `render/assets.ts`(`ROTATE_BODY_KINDS`·HUD 합성·밉 시트 행 수) → `renderer.drawShape`·`SIMPLE_COLORS` → `minimap.KIND_HEX` → `controller.TOOL_ORDER/TOOL_KEYS` → `hud` 라벨·아이콘·인스펙터 |
| 다중 타일 건물 | 정사각 n×n만 지원(출력 포트 일반식 `footprint.outputPort`). 점유·세이브 검증·전력 공급 판정·신호 제어 합산·청사진 회전/파서·렌더 고스트는 `BUILDINGS[kind].width/height`를 읽어 자동 대응. 스프라이트는 256 블록(`BLOCKS_256`) |
| 신규 건물 설정 | `types.ts` `BuildingConfig` + `BuildingEntity` 필드(세이브 스키마 변경) → `registry.buildingConfigOf/isValidConfig`(엔진 `configure`·청사진 v2 파서 공용 규칙) → `history` config 레코드·청사진 복사는 자동 적용 → `hud.updateConfig` 컨트롤 |
| 신규 목표 | `types.ts` `GoalId` + `registry.ts` `GOALS`(단계·조건). 기존 조건 종류로 표현되면 로직 변경 없음, 새 조건은 `GoalCondition` + `goals.conditionProgress` 분기 추가(누적 카운터가 필요하면 세이브 스키마 변경). 세이브는 미달성 id를 저장하지 않으므로 목표 추가만으로는 스키마 변경 불필요 |
| 신규 맵 프리셋 | `types.ts` `MapPresetId` + `registry.ts` `MAP_PRESET_IDS`·`MAP_PRESETS`(배율). HUD 셀렉트는 자동 반영 |
| 신규 연구 | `types.ts` `ResearchId` + `registry.ts` `RESEARCH_IDS`(위상 정렬 순서)·`RESEARCH`. 세이브 `progress`는 누락 ID를 빈 진행으로 허용하므로 스키마 버전 증가 불필요 |
| 신규 시스템(전력 등) | `src/sim/<system>.ts` 모듈 + `engine.step`에 단계 추가 + `ARCHITECTURE.md` 틱 순서 갱신 |
| 신규 UI 변경 커맨드 | `history.ts`에 레코드 종류(`Rec`)와 `undoRec`/`redoRec` 분기 추가 → 컨트롤러/HUD는 엔진 대신 `CommandHistory` 호출 |

## 6. 배포 (GitHub Pages)
- `.github/workflows/deploy.yml`: `main` push 또는 수동 실행 → `actions/checkout@v7` → `actions/setup-node@v7`(Node 24, npm 캐시) → `npm ci` → **`npm run check`**(타입·테스트·빌드, Red면 배포 중단) → `actions/configure-pages@v6` → `actions/upload-pages-artifact@v5`(`dist/`) → `actions/deploy-pages@v5`. 권한 `pages: write`·`id-token: write`, 동시성 그룹 `pages`(진행 중 배포 미취소). 액션 메이저 버전은 2026-12 `git ls-remote --tags` 확인 기준.
- Vite `base: './'`(상대 경로) → 프로젝트 사이트 하위 경로(`/GridForge/`)에서도 아틀라스(`import.meta.env.BASE_URL`)·파비콘(`public/` 절대 경로는 빌드 시 `./`로 재작성) 요청이 유효. `og:image`만 소셜 크롤러 요구사항으로 절대 URL(`https://nicks2809.github.io/GridForge/og-image.png`).
- 브랜딩 에셋은 `tools/build_branding.py`(오프라인)로 재합성하며 런타임·CI 빌드와 무관하다.
