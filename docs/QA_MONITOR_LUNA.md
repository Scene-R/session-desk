# Session Desk 자동 모니터 UI QA (gpt-5.6-luna)

- 실행 환경: `http://127.0.0.1:4329/` 독립 테스트 서버, 가짜 검증 작업 1개. 실제 사용자 서버 `4318`과 분리됨.
- 브라우저: Codex In-app Browser, 기본 viewport 유지. `cua_repl` 브라우저 API로 실제 DOM/UI를 조작·확인했으며 테스트 탭은 종료함.
- 초기 reload 후 generation 1: 완료된 과거 응답에 `새 알림` 없음.
- `output/monitor-ui-state.json`을 `{"generation":2}`로 저장하고 `지금 새로고침`: `새 알림`과 `확인` 버튼 표시. 확인 클릭 후 reload: 알림 재표시 없음.
- generation 3 동일 흐름: `새 알림` 1개 표시. 상세 모달을 열어 `<img src=x onerror=alert(1)>`가 DOM에서 텍스트로 표시되고 실행되지 않음을 확인.
- 모달 열린 상태에서 `{"generation":3,"fail":true}` 저장 후 모달 `새로고침`: 오류 상태 `이 작업의 대화 조회 실패... 이전에 확인한 대화를 표시합니다.`와 이전 요청·응답 내용이 함께 표시됨.
- `{"generation":3}` 복원 후 모달 새로고침: 오류 상태가 사라지고 대화 내용 복구.
- `빈 검증 프로젝트 (0)` 선택 후 reload: 선택 상태 유지, 작업 0개 화면 유지.

결과: PASS. 재현 가능한 UI 결함은 확인하지 못함.
