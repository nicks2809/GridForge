# AGENTS.md — GridForge 에이전트 작업 프로토콜

이 저장소는 주간 할당량 단위로 여러 세션(이전 대화 기록 없음)에 걸쳐 누적 개발된다.
새 세션의 에이전트는 아래 절차를 반드시 따른다.

## 1. 세션 시작 (필수 선독)
1. `HANDOFF.md` — 직전 세션 종료 상태, 검증 결과, **다음 첫 착수 작업**
2. `ROADMAP.md` — 주차별 마일스톤과 완료 기준(체크박스)
3. `ARCHITECTURE.md` — 변경 금지 불변식(틱/좌표/세이브 스키마/레이어 분리)
4. `npm ci` 후 `npm run check`를 먼저 실행해 시작 시점이 Green인지 확인한다. Red이면 신규 기능보다 복구를 우선한다.

## 2. 작업 규율
- **레이어 분리**: `src/sim/**`는 DOM·Canvas·`window`·`localStorage`를 참조하지 않는다. 렌더러/입력/UI는 `SimulationEngine` 공개 API로만 월드를 변경한다(UI의 건설·철거·회전·레시피·붙여넣기는 실행 취소를 위해 `CommandHistory` 경유).
- **결정론**: 시뮬레이션 로직에서 `Math.random()`, `Date.now()`, `performance.now()`, `Map` 삽입 순서 외 비결정적 순회를 사용하지 않는다. 난수는 `mulberry32(seed)`만 사용한다.
- **데이터 주도 확장**: 아이템·레시피·건물 스펙·건설 비용·연구 트리는 `src/sim/registry.ts`에 추가한다. 로직에 하드코딩하지 않는다.
- **세이브 호환성**: 세이브 스냅샷(현재 `SaveSnapshotV4`) 필드 변경 시 `schemaVersion`을 올리고 이전 버전 마이그레이션 함수와 테스트(이전 버전 코드로 생성한 픽스처 포함)를 함께 추가한다.
- **수직 슬라이스**: 기능 하나 = 시뮬레이션 + 테스트 + 렌더/UI + 문서 갱신. 반쪽 기능을 커밋하지 않는다.
- **Green Commit**: `npm run check` 통과 후에만 커밋한다. 테스트 삭제·`@ts-ignore`·검증 우회 금지.
- 잔여 할당량이 적으면 다중 파일 대규모 리팩토링에 착수하지 말고 `HANDOFF.md` 갱신을 우선한다.

## 3. 검증 명령
| 명령 | 용도 |
| :--- | :--- |
| `npm run check` | 타입 검사 + 전체 테스트 + 프로덕션 빌드(커밋 전 필수) |
| `npm test` | Vitest 단발 실행 |
| `npm run dev` | 개발 서버(백그라운드로 실행할 것) |

개발 서버에서는 `window.__gridforge`(DEV 전용)로 엔진 상태를 조회할 수 있다.

## 4. 세션 종료 (필수)
1. `npm run check` 통과 확인
2. `ROADMAP.md` 체크박스 갱신
3. `HANDOFF.md`의 "현재 상태 / 검증 결과 / 다음 첫 작업 / 알려진 이슈"를 갱신
4. 커밋 후 `git push` (원격: `origin` = GitHub Private 저장소)
