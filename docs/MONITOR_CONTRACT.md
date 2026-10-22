# 자동 모니터링 계약 · v1

2026-09-22. 기존 관리작업/슬롯/SQLite는 보존한다. 이 단계는 읽기 전용이며 작업 실행·resume·중단·프롬프트 전송을 하지 않는다.

## API

- GET `/api/monitor?projectId=<id>&refresh=1`: projectId 생략은 전체. 기존 발견 결과의 projects와 선택된 threads를 반환. thread마다 observation 객체 또는 null. 최근 갱신 순 최대24작업의 이력을 수집하며 나머지는 상세 클릭으로 조회. `{available,projects,threads,checkedAt,warning,error,scope:'local-codex',monitoredCount}`. 프로젝트 오류는 404. 성공 결과 캐시20초, 동시요청 합침. 실패 시 이전 내용을 최신 성공인 것처럼 표시하지 않는다.
- GET `/api/monitor/threads/<threadId>?refresh=1`: 발견된 실제 ID만 허용. `{thread,observation}`. 성공 캐시20초. 관찰 실패는 observation.available=false, 오류 안내와 이전 화면 보존 가능.
- 관찰 중 원본 작업에 쓰지 않는다. 기존 /api/codex/threads 호환 유지.

## 수집기

`readCodexActivity(workspace, threads, executable = env || 'codex', options={args,timeoutMs})` exported from `monitor.mjs`. threads는 `{id,...}` 배열. 반환 `{available,observations:[Observation],checkedAt,error?,warning?}`. thread/turns/list 최근3개 summary 및 thread/items/list 최근60개 full을 읽고 명시적 화이트리스트로 투영한다. 하나의 임시 app-server에서 동시 최대3작업. initialize.experimentalApi=true. 실패 작업은 개별 오류, 전체 실패도 명시. 시험용 child args 지원. 실행 API 호출 금지.

Observation:

```
{threadId,available,checkedAt,source:'stored-history',liveState:'unknown',
 latestTurn:{id,status,startedAt,completedAt}|null,
 outcome:'response-complete'|'failed'|'interrupted'|'unknown',
 latestRequest:Message|null, latestResponse:Message|null, latestFinal:Message|null,
 messages:Message[], activity:Activity[],
 notification:{id,kind:'response'|'failed'|'interrupted',label}|null,
 error?:string, warning?:string}
Message={id,turnId,role:'user'|'assistant',phase:'request'|'commentary'|'final_answer',text}
Activity={id,turnId,type,label,status,paths?:string[],exitCode?:number,agentThreadId?:string}
```

messages는 오래된순, 최근 최대16개, 메시지당 최대6000자. activity는 최근순 최대30개. latestRequest/Response는 최신턴의 해당메시지; latestFinal은 조회범위 내 가장 최근 최종응답(이전턴 가능). 요약·상세 메시지는 중복 ID 제거. 원본 reasoning, command 원문/출력, tool 원문, diff는 반환하지 않는다. shell 명령은 일반 '명령 실행'과 결과 코드만, 파일변경은 경로와 상태만. 메시지 HTML은 UI에서 escape/textContent 처리.

최신턴에 유효 completedAt이 있고 terminal status일 때만 outcome/notification 생성. 단순 notLoaded/interrupted, 마지막응답 존재, 최근시간으로 현재 실행상태를 추정하지 않는다. completedAt 없는 interrupted는 unknown이다. 표시는 '최근 요청 응답 완료'/'최근 요청 실패'/'최근 요청 중단'과 '현재 실행 상태 미확인'; 프로젝트 전체 완료로 표시 금지. 모든 시간은 원본 Unix초(nullable) 또는 checkedAt ISO.

조회시점 경계에 items에만 새턴이 존재하면 해당턴을 unknown/null시각으로 투영하고 이전 terminal 증거는 재사용하지 않는다. 두조회가 공통턴 없이 분리되면 시간순서를 확정할 수 없으므로 summary메시지와 섞지 않고 items범위만 반환, unknown/notification=null 및 명시적경고. 최신 요청은 동일턴의 마지막 user메시지 기준.

## UI

자동 모니터링을 기본 진입 화면으로 한다. 프로젝트 선택/검색, 최근 요청·응답 미리보기, 작업별 상세 대화/파일변경/활동, Codex에서 열기. 수동 작업등록은 기존 관리 메뉴에 보존. 프로젝트 선택은 localStorage로 유지; 전체/빈 프로젝트도 지원. 활성화된 화면에서30초 갱신, 숨김탭은 중지하고 복귀 시 갱신. 네트워크/개별관찰 실패는 마지막 성공 내용과 현재 실패·마지막확인 시각을 구분. 실제 상태 미확인 문구 유지.

안내 알림은 첫 관찰 결과를 과거 이력으로 기준설정하고 이후 새 terminal notification.id만 강조. 확인/새로고침/재접속 중복방지는 localStorage, 최근100개 유지. 서버 오류를 작업실패로 취급하지 않는다. 직접전송 입력은 구현하지 않으며 준비된 것처럼 표시하지 않는다.

## 담당 경로

- collector: monitor.mjs, tests/monitor-collector.test.mjs, tests/fixtures/monitor-*.mjs.
- UI: public/index.html, public/app.js, public/style.css.
- 메인: server.mjs, tests/monitor-server.test.mjs, 버전/계약/기록/Git/통합/실제브라우저검증.

최초 실제 프로브에서 현재 진행중인 두작업이 saved turn status=interrupted, completedAt=null로 반환되었다. 따라서 저장이력과 실시간 실행상태는 반드시 구분한다.
