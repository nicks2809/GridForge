# GridForge

![GridForge — 2D 공장 자동화 시뮬레이터](docs/banner.png)

브라우저에서 바로 플레이하는 결정론적 2D 공장 자동화 시뮬레이터입니다. 광석을 캐고, 벨트로 옮기고, 제련·조립 라인을 전력망과 신호 회로로 제어하며, 물류 드론과 2×2 고급 조립기로 최종 연구 「그리드 코어 프로젝트」까지 진행합니다.

**▶ 플레이: https://nicks2809.github.io/GridForge/**

- 설치·서버 없음: 정적 페이지(Vite 빌드)로 GitHub Pages에서 실행되며 진행 상황은 브라우저 `localStorage`에 자동 저장됩니다.
- 헤드리스 시뮬레이션 코어(`src/sim`)는 DOM에 의존하지 않는 고정 20 TPS 결정론 엔진이며, 같은 입력이면 세이브/로드 후에도 틱 단위로 동일하게 진행합니다.

## 스크린샷

| 스프라이트 모드 | 클래식 벡터 모드 (`V`) |
| :---: | :---: |
| ![스프라이트 모드 공장 전경](docs/screenshots/overview.png) | ![클래식 벡터 모드](docs/screenshots/overview-classic.png) |

![2×2 고급 조립기가 고속 벨트·분배기·회로 조립기에서 재료를 받아 허브로 고급 회로를 납품하는 모습](docs/screenshots/advanced-zoom.png)

## 주요 기능

| 영역 | 내용 |
| :--- | :--- |
| 생산 | 채굴기·전기 채굴기(유한 매장량, 탐사), 용광로(석탄 연료), 조립기·전기 조립기, **2×2 고급 조립기**(전력 12, 2배속, 고급 레시피) |
| 물류 | 컨베이어 벨트·**고속 벨트(2배속)**, 분배기·**필터 분배기(선별 아이템 정면 / 나머지 좌우)**, 지하 벨트, 저장 상자, 라운드로빈 합류 |
| 전력 | 석탄 발전기, 전신주 전력망(유니온-파인드), 수요/공급 만족도에 따른 설비 속도 |
| 신호 회로 | 신호선 오버레이, 벨트 센서·재고 센서, 조건 게이트(AND/OR/NOT/비교), 벨트·설비 on/off 제어 |
| 물류 드론 | 드론 포트(충전 전력), 공급/요청 상자 간 자동 운반 |
| 진행 | 연구 9종(물류 → … → 고속 물류·고급 조립 → **그리드 코어 프로젝트**), 건설 비용, 목표 20종·6단계, 샌드박스 모드 |
| 편의 | 청사진 복사·회전·붙여넣기·JSON 공유(다중 타일 포함), 실행 취소/다시 실행, 처리량 그래프, 병목 표시, 미니맵, 맵 프리셋, 효과음 |
| 그래픽 | Nano Banana 3로 제작한 스프라이트 아틀라스(3단 밉·회전 사전 베이크), 클래식 벡터 폴백, 저배율 LOD |

## 조작법

| 입력 | 동작 |
| :--- | :--- |
| 좌클릭 / 드래그 | 건물 배치(드래그 연속 배치, 벨트는 코너 자동 형성) · 도구 없을 때 건물 선택 |
| 우클릭 / 드래그 | 철거(진행 모드는 건설 비용 환불) |
| `1`~`9`, `0` | 벨트·분배기·지하 벨트·상자·채굴기·용광로·조립기·전기 채굴기·전기 조립기·고급 조립기 |
| `F` / `J` | 고속 벨트 / 필터 분배기 |
| `G` / `P` | 발전기 / 전신주 |
| `L` / `E` / `T` / `K` | 신호선 / 벨트 센서 / 조건 게이트 / 재고 센서 |
| `U` / `I` / `O` | 드론 포트 / 공급 상자 / 요청 상자 |
| `B` / `X` | 청사진(영역 복사) / 철거 도구 |
| `R` | 배치 방향·붙여넣기 청사진·호버 건물 회전 |
| `Q` | 스포이드(호버 건물 도구 선택) |
| `Ctrl+Z` / `Ctrl+Y` | 실행 취소 / 다시 실행 |
| `Space` / `-` `=` | 일시정지 / 배속(1·2·4배) |
| `H` / `V` / `M` | 병목 표시 / 그래픽 모드(스프라이트 ↔ 클래식) / 효과음 |
| `WASD`·방향키, 휠, 휠클릭·`Alt`+드래그 | 카메라 이동, 확대/축소, 팬 |
| `Esc` | 도구·선택·붙여넣기 취소 |

> 2×2 고급 조립기는 커서 칸이 좌상단이며, 둘레 8칸 어디서든 재료를 받고 **정면 가장자리의 앞-왼쪽 칸**(배치 화살표가 가리키는 칸)으로만 출력합니다. 점유 칸 하나라도 전신주 공급 영역(5×5) 안이면 전력망에 연결되고, 점유 칸 아래 신호선 네트워크 값의 합으로 신호 제어됩니다.

## 진행 루프

```mermaid
flowchart LR
  start["시작 재고<br/>채굴·제련·톱니"] --> logistics["물류"]
  start --> electronics["전자공학"]
  electronics --> electricity["전력"]
  electricity --> automation["전기 자동화"]
  electronics --> circuit["회로망"]
  automation --> robotics["로보틱스"]
  circuit --> robotics
  logistics --> fast["고속 물류<br/>고속 벨트·필터 분배기"]
  automation --> fast
  automation --> adv["고급 조립<br/>2×2 고급 조립기·고급 회로"]
  circuit --> adv
  fast --> core["그리드 코어 프로젝트<br/>(최종 연구)"]
  adv --> core
  robotics --> core
```

최종 목표는 허브에 **그리드 코어 25개**(고급 회로 2 + 회로 4 + 톱니 6 → 1)를 납품하는 「그리드 포지 완성」입니다.

## 아키텍처 요약

```mermaid
flowchart LR
  subgraph Browser
    main["main.ts<br/>고정 틱 루프·자동 저장"]
    input["input/controller.ts"]
    hud["ui/hud.ts"]
    render["render/renderer.ts<br/>assets.ts·minimap.ts"]
  end
  subgraph Headless["src/sim (DOM 의존성 0, 결정론)"]
    history["history.ts<br/>CommandHistory"]
    engine["engine.ts<br/>SimulationEngine"]
    systems["transport · production · power<br/>signals · drones · research · goals"]
    save["save.ts (스키마 v6)"]
  end
  input --> history
  hud --> history
  history --> engine
  render -->|읽기 전용| engine
  main --> engine
  engine --> systems
  engine --> save
```

- **결정론**: 고정 20 TPS, `mulberry32(seed)` 난수만 사용, 건물 순회는 id 오름차순. 지형은 시드·프리셋·탐사 기록으로 재생성하며 세이브에는 상태만 저장합니다.
- **레이어 분리**: 렌더러·입력·HUD는 `SimulationEngine` 공개 API로만 월드를 변경하며, UI 변경은 실행 취소를 위해 `CommandHistory`를 거칩니다.
- **데이터 주도**: 아이템·레시피·건물·비용·연구·목표는 `src/sim/registry.ts`의 테이블로 정의합니다.
- **세이브 호환**: `schemaVersion` 6, v1 → v6 순수 마이그레이션 체인과 각 버전 코드로 생성한 픽스처 테스트(`tests/fixtures/save-v1..v5.json`).
- **성능**: 128×128 맵 1만 건물 이상에서 20 TPS 유지(헤드리스 벤치마크 평균 수 ms/틱, 렌더 핫루프 할당 금지).

상세 계약은 [`ARCHITECTURE.md`](ARCHITECTURE.md), 주차별 마일스톤은 [`ROADMAP.md`](ROADMAP.md), 세션 인수인계는 [`HANDOFF.md`](HANDOFF.md)를 참고하세요.

## 개발

요구 사항: Node.js 20.19+ (CI는 Node 24), npm.

```bash
npm ci
npm run dev     # http://localhost:5173 (개발 서버, DEV 전용 window.__gridforge 디버그 핸들)
npm test        # Vitest 단발 실행
npm run check   # 타입 검사 + 전체 테스트 + 프로덕션 빌드 (커밋 전 필수)
npm run preview # dist/ 정적 빌드 미리보기
```

| 경로 | 내용 |
| :--- | :--- |
| `src/sim/` | 헤드리스 시뮬레이션 코어(엔진·운송·생산·전력·신호·드론·연구·목표·청사진·세이브) |
| `src/render/`, `src/ui/`, `src/input/` | Canvas2D 렌더러·스프라이트 아틀라스, DOM HUD, 입력 컨트롤러 |
| `tests/` | Vitest(결정론·보존 법칙·생산 라인·진행 루프·세이브 마이그레이션·벤치마크) |
| `art/`, `tools/` | 스프라이트 원본·프롬프트 기록(`art/PROMPTS.md`), 아틀라스 패킹(`tools/build_atlas.py`)·브랜딩 합성(`tools/build_branding.py`) 오프라인 도구(Python 3 + Pillow + numpy) |
| `public/` | 아틀라스(`assets/atlas.png`·`atlas.json`), 파비콘, OG 이미지 |

## 배포

`main` 브랜치에 push하면 [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)이 `npm ci` → `npm run check`(타입·테스트·빌드) → `dist/` 업로드 → GitHub Pages 배포를 수행합니다. Vite `base: './'`(상대 경로)로 빌드하므로 저장소 하위 경로(`/GridForge/`)에서도 에셋이 그대로 동작합니다. 저장소 설정의 **Pages → Build and deployment → Source**를 **GitHub Actions**로 지정해야 합니다.
