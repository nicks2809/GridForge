---
trigger: always_on
---

# GridForge 연속성 규칙

- 작업 시작 전 반드시 `HANDOFF.md` → `ROADMAP.md` → `ARCHITECTURE.md` 순서로 읽고, `AGENTS.md`의 세션 프로토콜을 따른다.
- 시작 시 `npm run check`로 Green 상태를 확인한다(실패 시 복구 우선).
- `src/sim/**`는 DOM/Canvas/브라우저 API를 참조하지 않는 결정론적 헤드리스 코어로 유지한다.
- 커밋은 `npm run check` 통과 후에만 수행한다.
- 세션 종료 전 `ROADMAP.md` 체크박스를 갱신하고(주차 마일스톤 완료 시 다음 주차 마일스톤과 완료 기준도 함께 작성 — 이미 있거나 사용자가 보류를 지시한 경우 제외), `HANDOFF.md`(현재 상태, 검증 결과, 커밋 해시, 다음 첫 작업, 알려진 이슈)를 갱신한 뒤 `origin`에 푸시한다.
