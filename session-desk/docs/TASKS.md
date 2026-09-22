# 작업 분배 · 2026-09-22

## 0.3.0 자동 모니터링

- 공통 계약: MONITOR_CONTRACT.md. 독립 구현 work_id=988d8440-e11c-4093-bdaf-ab4777a14e5f, DB 기록은 메인이 집계.
- 메인: server.mjs, tests/monitor-server.test.mjs, 버전/기록/통합/Git, 실제 Codex 조회 및 4318 브라우저 검증.
- monitor_collector(부모 모델): monitor.mjs, tests/monitor-collector.test.mjs, tests/fixtures/monitor-fake.mjs. 읽기 전용 수집/투영 및 실제 자식 RPC 회귀.
- monitor_ui(부모 모델): public/index.html,app.js,style.css. 자동 모니터링/대화/알림/오류/반응형.
- monitor_review(부모 모델): 읽기 전용 독립 검토. 최신턴 스냅샷 경합·상세 연결오류 표시 누락 P2 발견, 각 소유자 수정.
- monitor_qa(gpt-5.6-luna/low): 격리 4329 서버의 실제 브라우저 알림·확인·새로고침·연결실패 검증, QA_MONITOR_LUNA.md만. Spark 미지원, 이전 사용자 허용 경량 모델. 실제 4318 사용자 기록은 수정하지 않음.
- 최대 동시 서브에이전트3개. 공통 계약/설정/Git/문서 통합은 메인 단독 관리. 다른 게임·메모·영상 프로젝트 및 진행중 노가리 README초안은 유지.

공통 규격: CONTRACT.md. 모든 작업자는 공유 폴더이며 소유 경로만 수정했다.

| 작업 | 담당 | 소유 경로 | 상태 |
|---|---|---|---|
| 설계/HTTP/MCP/CLI/설정/통합 | 메인 | server.mjs,codex.mjs,mcp.mjs,cli.mjs,package.json,start.ps1,README,docs,tests/server.test.mjs,tests/mcp.test.mjs | 9검사 및 브라우저 검증 완료 |
| SQLite/트랜잭션/경로예약 | desk_store | store.mjs,tests/store.test.mjs | 5검사 통과 |
| 한국어 UI/반응형 | desk_ui | public/* | 구현/구문검사 통과 |
| 독립 오류·동시성 검토 | desk_review | tests/review.test.mjs | malformed JSON-RPC crash 발견, 메인 수정 후 9개 전체 검사 통과 |

최대 동시 서브에이전트 3명. 실제 모델은 부모 세션 기본 모델 상속; Spark 호출 없음. 브라우저 직접 조작은 메인.

## 0.2.0-prototype.1 담당
- 메인: CONTRACT_V2.md, server/runtime, manager/실행파일, MCP/CLI, root 설정/문서, 통합 및 실제 실행 검증.
- desk2_store: store.mjs, tests/store-v2.test.mjs. 기존저장·작업필드·예약·우선순위·전체이력.
- desk2_ui: public/index.html, app.js, style.css. 5개 화면·작업상세·종료/연결 UI.
- desk2_review: tests/review-v2.test.mjs. 다른DB/작업공간 서버 종료 위험 발견→메인수정→회귀2개통과.
- 공통계약 변경은 CONTRACT_V2.md 및 작업자 메시지로 공유. 게임 코드와 다른 작업은 수정하지 않음.
- desk2_play: docs/QA_V2_LUNA.md만 소유. gpt-5.6-luna/low 실제 UI 전환·보관·복원 검사 완료. Spark 미지원, 이전 사용자 허용 경량 모델 사용.
- 최종 메인 통합: 전체19/19 통과, 데스크톱/모바일 화면 및 종료·실행파일 재시작 검증 완료. UI 모바일 제목 보정도 확인.

## 0.2.1 프로젝트·작업 인식 수정
메인: codex.mjs/server.mjs/버전/문서/실제브라우저. desk_detect_ui: public3파일. desk_detect_test: tests/codex-discovery.test.mjs 및 fixtures/discovery-fake.mjs. 공통계약 DISCOVERY_CONTRACT.md,전체26/26 통과. 부모모델 상속, 메인 직접 화면검증.
