# HANDOFF.md — 세션 인수인계

> 새 세션은 이 파일부터 읽는다. 세션 종료 시 반드시 갱신한다.

## 현재 상태
- **완료 주차**: 1주차 코어 MVP, 2주차 전력망 & 물류 확장, 3주차 연구 & 청사진, 4주차 논리 회로 & 드론, 5주차 고급 자동화 & 청사진 v2 & 목표 시스템, 6주차 Nano Banana 3 비주얼 오버홀, **7주차 심화 물류·대형 설비 & 정식 배포 1.0** (다음: 8주차 1.1 품질 & 확장, `ROADMAP.md` 작성 완료)
- **최종 갱신**: 2026-12-17
- **원격 저장소**: https://github.com/nicks2809/GridForge (**Public**, 브랜치 `main`), GitHub Pages(Source: GitHub Actions) 배포 대상 URL https://nicks2809.github.io/GridForge/
- **커밋(7주차)**: v5 픽스처 `3d74e06` → 아트/아틀라스/브랜딩 `c1c91ad` → 기능·테스트 `91cf593` → README·배포 워크플로 `0fa0879` → 문서 `b8d6f7a` → 배포 검증 반영 HANDOFF는 `git log` 최신 커밋(모두 `origin/main` push 완료)

## 검증 결과 (마지막 세션)
| 항목 | 결과 |
| :--- | :--- |
| `npm run check` | 통과 — `tsc --noEmit` 오류 0, Vitest **24파일 319/319** 통과(6주차 276 + `logistics7` 12 + `advanced` 17 + `progression7` 1 + `save` v5→v6·v6 손상 거부 13), `vite build` 성공(`dist/`에 atlas·파비콘 3종·og-image 포함). 아트 커밋 `c1c91ad` 단독 시점도 별도 worktree에서 276/276 Green 확인 |
| 최종 연구 루프 | `tests/progression7.test.ts`: 로보틱스까지 완료한 중반 상태(연구 완료 목록·허브 재고만 지정)에서 실비용으로 고속 물류·고급 조립 연구 → 필터 분배기 실비용 건설 → 고속 벨트·분배기·회로/구리선 조립기·2×2 고급 조립기(전신주+석탄 발전기 1기) 공장 → 고급 회로 50개 허브 직접 납품 → 그리드 코어 프로젝트 완료(공장 가동 8,320틱 ≈ 7분), 전 건물·레시피 해금, 6단계 연구 목표 3종 달성. 연구 1~6종 실제 생산 루프는 기존 `tests/progression.test.ts`(7주차 잠금 반영) |
| 세이브 v6 | `tests/save.test.ts`: v5 픽스처(커밋 `a60940c` 코드로 생성, 시드 5050·`rich`·tick 800·진행 모드·연구 3종+자동화 진행·목표 4·신호선·센서·게이트·드론 2·채굴량·탐사) 형식 확인 → `migrateV5toV6` 순수·멱등·신규 아이템만 보충 → 전체 상태 보존·v6 재저장/재로드 후 1500틱 동일 진행, v1~v4 픽스처 체인 유지, v6 손상 8종 거부 |
| 신규 메커닉 | `tests/logistics7.test.ts`(고속 벨트 4틱/칸·처리량 ≥ 2배·혼합 순환 회전·동일 종류 교체 무료/이종 거부·실행 취소, 필터 분배기 선별 정면/좌우 교대·null = 일반 분배·정면 막힘 시 대기·측면 우회·후면 전용·합류 결정론·신호 정지), `tests/advanced.test.ts`(2×2 점유·잠금/비용·4방향 출력 포트·1×1 포트 동일성·포트 합류·둘레 8칸 입력·풋프린트 전력·2배속/NO_POWER·고급 레시피 전용·허브 직납·신호 제어 점유 칸 합·철거 취소 복원·청사진 회전 4회 사본·파서 거부) |
| 벤치마크 | `tests/benchmark.test.ts` 1만 건물(12,434·드론 218) 평균 4.4~5.3ms/틱(p95 7~9ms, 단언 < 25ms). 같은 환경 A/B(6주차 HEAD worktree)에서 6주차 3.1~4.1ms ↔ 7주차 3.8~4.5ms(측정 편차 포함) |
| 브라우저 QA | 헤드리스 Chromium(npx 캐시 Playwright 1.65, 대화 scratch `qa-w7.mjs`) **dev 33/33**: 아틀라스 ready·신규 도구 3종·`F/J/0` 표시·v1.0 배지·파비콘/터치 아이콘/OG 200, `0` 키 → 2×2 고스트·클릭 배치(커서 칸 = 좌상단), `F` 드래그 코너 자동 회전, 인스펙터 레시피(조립기 3 + 고급 2)·출력 포트, 데모 공장에서 고급 조립기 허브 납품·전력 만족 1·필터 분배기 선별(측면 구리 0), `V` 클래식 전환, v5 `localStorage` 세이브 자동 변환(토스트·v6 키 저장·v5 키 보존·새로고침 유지·진행 모드 잠금), 4해상도(1280×720·1600×900·1920×1080·1100×700) HUD 겹침 0, **15,018 건물(고속/일반 벨트) 상세 줌 20.71 TPS · LOD 19.99 TPS**, 전 시나리오 콘솔 오류/경고 0. **prod 9/9 × 2**: `vite preview`(루트)와 `/GridForge/` 하위 경로 정적 서버(Pages 모사) 모두 에셋·파비콘·OG 200, 요청 실패 0, 콘솔 오류 0, `__gridforge` 미노출 |
| 원격 배포 | `deploy.yml` 액션 메이저 버전은 `git ls-remote --tags`로 확인(checkout v7·setup-node v7·configure-pages v6·upload-pages-artifact v5·deploy-pages v5). push 후 GitHub Actions 실행 [50308984093](https://github.com/nicks2809/GridForge/actions/runs/50308984093) **성공**(build 19s — `npm run check` 포함, deploy 9s). 공개 URL https://nicks2809.github.io/GridForge/ 에서 루트·`atlas.json`·`atlas.png`·`favicon.ico`·`og-image.png` HTTP 200, 라이브 브라우저 QA **9/9**(아틀라스 ready·신규 도구·v1.0·파비콘/OG 200·요청 실패 0·콘솔 오류 0·`__gridforge` 미노출) |

## 실행 방법
```bash
npm ci
npm run dev     # http://localhost:5173
npm run check   # 커밋 전 필수
# 오프라인 에셋 도구(Python 3 + Pillow + numpy, 런타임/빌드 무관) — PYTHONDONTWRITEBYTECODE=1 권장(.gitignore에 __pycache__/ 추가됨)
py tools/build_atlas.py --from-sprites   # art/sprites → public/assets/atlas.{png,json}
py tools/build_branding.py               # art/branding → 파비콘·OG·docs/banner.png
```
> 브라우저 점검: 기존 주차와 같이 npx 캐시 Playwright(`%LOCALAPPDATA%\npm-cache\_npx\e41f203b7505f1fb`, 1.65.0)를 대화 scratch 스크립트에서 `createRequire`로 불러 사용했다(프로젝트 의존성 미추가).

## 7주차 구현 요약
- **고속 벨트 (`fast_belt`, `F`)**: 벨트 규칙 전부 동일(`isBeltLike`), `FAST_BELT_SPEED = 1/4`(4틱/칸, 분당 300). 같은 종류 위 배치 = 방향 교체 무료(`isInPlaceReplace`, 엔진·이력·청사진 공용), 이종 벨트 교체 거부. 드래그 코너 자동 형성 일반화. 렌더: 빨간 레일·2배 위상 쉐브론·종류별 보간 속도.
- **필터 분배기 (`filter_splitter`, `J`)**: 후면 입력, `filter` 일치 → 정면만(막히면 대기), 불일치 → 좌/우 교대, `null` = 일반 분배기. `hasFilter`·`isSplitterKind`, 합류 중재는 실제 출력 방향만. 인스펙터 「선별 아이템(정면)」, 건물 위 선별 아이템 아이콘.
- **2×2 고급 조립기 (`advanced_assembler`, `0`)**: 전력 12·속도 2·비용 철판 30/톱니 15/회로 15, 레시피 계열 `assembler + advanced`(`recipeClassesOf`/`isRecipeAllowed`), 기본 레시피 고급 회로. 입력 = 둘레 8칸, 출력 = `footprint.outputPort`(정면 앞-왼쪽 칸; 1×1은 기존 정면과 동일), 전력 = 점유 칸 중 하나라도 공급 영역, 신호 제어 = 점유 칸 네트워크 값 합(원점 칸 `signalOff`). 렌더: 256 스프라이트 4방향 사전 베이크·크기 인식 앵커·기어 오버레이 재사용·출력 포트 칸 화살표·2×2 고스트, 인스펙터 출력 포트 좌표.
- **최종 연구·아이템·목표**: 고급 회로·그리드 코어(아이템·레시피), 연구 고속 물류·고급 조립·그리드 코어 프로젝트, 목표 6단계 「정식 가동」 6종(총 20). 연구 패널·목표 배지 6.
- **세이브 v6**: `SAVE_SCHEMA_VERSION = 6`, `migrateV5toV6`(신규 아이템 통계·재고 보충, 멱등), 키 `gridforge.save.v6`(v5→v1 폴백, 기존 키 보존).
- **청사진**: 캡처 경계 상자에 점유 영역 포함, 회전 원점 보정 `(H − dy − h, dx)`, 파서 풋프린트 범위·점유 칸 중복·레시피 허용 검사.
- **아트/브랜딩**: Nano Banana 3로 기존 스프라이트를 참조한 일관 편집 5장(고속 벨트·필터 분배기·고급 조립기 단독 + 아이템/배지/로고 2×2 시트 + 키 아트). 아틀라스 1024×1280(기존 46프레임 좌표 고정, 하단 행에 256 블록 1·128 셀 5, 7칸 여유), 약 1.98MB. `tools/build_branding.py`가 로고 크로마 키 → 파비콘(ico 16/32/48·png 32)·apple-touch 180·OG 1200×630·README 배너 1600×480을 시스템 폰트(Segoe UI/맑은 고딕 Bold) 텍스트와 합성.
- **배포/문서**: `index.html` 메타(설명·OG·트위터 카드·파비콘), 버전 배지 `v1.0`, `README.md`, `.github/workflows/deploy.yml`, `art/PROMPTS.md` 7주차 프롬프트 기록.

## 다음 첫 작업 (8주차 — 1.1 품질 & 확장)
1. **벨트 업그레이드**: `engine.place`에 이종 벨트(일반 ↔ 고속) 제자리 교체 경로 추가(아이템·방향·제어 보존, 비용 차액) + `history` 복합 레코드 + 청사진 `planPaste` 비용 계산 반영 + 보존 법칙 테스트.
2. **다채널 신호 + 세이브 v7**: 착수 전 현재 v6 코드로 `tests/fixtures/save-v6.json` 픽스처를 먼저 생성·커밋한다(AGENTS.md 세이브 규칙).
3. 배포는 `main` push 시 자동 실행된다. push 후 `gh run list --repo nicks2809/GridForge`로 결과를 확인한다(토큰에 `workflow` 권한이 있어야 워크플로 파일 변경 push 가능).

## 알려진 이슈 / 설계상 제한
- **원격 배포**: 첫 Pages 배포 성공·공개 URL 동작 확인 완료. CI는 `npm run check` 전체(벤치마크 단언 < 25ms/틱 포함)를 실행하므로 러너 성능 편차로 배포가 실패할 가능성은 낮지만(예산의 약 20%) 0은 아니다. GitHub OAuth 토큰에 `workflow` 권한이 없으면 `.github/workflows/**` 변경 push가 거부된다(7주차에 `gh auth refresh -s workflow`로 해결).
- 이종 벨트(일반 ↔ 고속) 제자리 교체 없음 — 철거 후 재배치 필요(8주차 대상).
- 다중 타일은 정사각 n×n만 지원(출력 포트 일반식). 고급 조립기 출력 포트는 1개(정면 앞-왼쪽 칸) 고정이며, 커서 칸이 2×2 좌상단이다.
- 고급 조립기 기어 오버레이는 `gear_electric` 프레임을 재사용(전용 오버레이 없음). 2×2 회전 사전 베이크로 밉 시트가 10×11 슬롯으로 커졌다(밉 0 기준 약 1320×1452px 캔버스).
- 아틀라스 약 1.98MB(투명 PNG). 8비트 팔레트/WebP 절감은 8주차 후보.
- Nano Banana 3(`image-generator`)는 1024×1024 불투명 JPEG만 출력하고 결과를 대화 아티팩트 루트에 타임스탬프 파일명으로 저장한다(서브에이전트가 지정 경로로 이동 불가 → 메인 에이전트가 복사). 5시간당 약 15회 할당량.
- 진행 모드 툴바는 도구 23개로 1600px 미만 폭에서 2줄 줄바꿈(패널·미니맵·토스트는 `--hud-bottom`으로 회피, 4해상도 겹침 0 확인). 하단 도움말 한 줄(`#help`)은 1280px 폭에서 좌우가 잘린다(900px 이하 숨김). 좌측 통계 패널은 아이템 10종으로 1600×900에서 하단(전력 상세·탐사)이 스크롤 영역으로 밀린다.
- 신호는 단일 정수 채널(아이템별 채널 없음), 게이트 출력 1틱 지연. 재고 센서는 정면 1칸 상자만 판독.
- 목표는 샌드박스에서 진행하지 않으며, `build` 조건은 현존 건물 수 기준(달성 후 철거해도 유지). 목표 id는 삭제하지 말고 추가만 한다.
- 프리셋은 추가 패치와 보장 패치가 난수열을 공유하므로 프리셋별로 보장 패치 각도가 달라진다(표준은 기존과 동일). 청사진 붙여넣기는 아이템을 복사하지 않는다. 건물 아래 신호선은 신호선 도구 우클릭 드래그로만 철거.
- 드론: 적재 이동(`phase 1`) 중 요청 상자 철거 시 공급 상자 재고 보존, 하역 이동(`phase 2`) 중 철거 시에만 운반 중 화물 소멸. 포트당 드론 2기 고정. 탐사는 실행 취소·환불 불가.
- (2~3주차부터) 샌드박스에서 지은 건물을 해제 후 철거 시 환불, 철거·취소 시 내부 아이템 미복원, 연구가 건설 재고와 공유, 실행 취소 이력 세이브 미포함, 분배기·필터 분배기·지하 벨트 포함 완전 포화 순환 루프 정지, 지하 이동 즉시, 발전기 부분 부하 효율 모델 없음, 일시정지 중 새 전기 설비는 다음 틱까지 무전력 표시.
