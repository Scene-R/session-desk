# Session Desk · 0.2.1-prototype.1

여러 개발 세션의 작업, 담당 경로, 체크포인트를 공유하는 로컬 관제실입니다.

## 실행

**켜기:** 상위 폴더의 `Session Desk.cmd` 또는 이 폴더의 `start.cmd`를 더블클릭합니다. 서버는 숨김 상태로 실행되고 브라우저가 열립니다. 여러 번 눌러도 같은 서버를 재사용합니다.

**끄기:** 화면의 `관제실 종료` 또는 상위 폴더의 `Session Desk 끄기.cmd` / 이 폴더의 `stop.cmd`를 실행합니다. 작업 기록과 다른 AI 세션은 유지됩니다. 꺼진 웹페이지에서 서버를 다시 시작할 수는 없으므로 켜기 파일을 사용하세요.

주소: http://127.0.0.1:4318 . 명령행: `node session-desk/manager.mjs start --open` / `stop` / `status`. `status.cmd`로 실행 상태를 확인할 수 있습니다. 종료 도구는 설치 경로·작업공간·DB가 일치하는 서버만 종료합니다.
Node.js 24 이상, 외부 npm 패키지와 별도 API 결제 없이 실행됩니다.

## 사용 흐름

관제실을 열면 이 PC에 등록된 Codex 프로젝트·비보관 작업을 자동 조회합니다. 요약/작업 관리의 발견 현황 또는 ‘프로젝트·작업’ 메뉴에서 실제 목록을 확인하세요. 프로젝트 카드(빈 프로젝트 포함), 검색, 프로젝트 필터, 수동 새로고침을 제공합니다. 화면을 보는 동안45초마다 재조회합니다. 작업으로 등록하면 제목·프로젝트·원본 경로·세션 링크를 가져오며 원본 대화는 변경하지 않습니다.

조회 범위는 로컬 Codex입니다. ChatGPT 클라우드 대화·다른 호스트는 포함되지 않습니다. 조회용 서버의 notLoaded 상태로 원본 앱의 실행/중단을 판단하지 않습니다. 관리 작업의 배정 상태는 AI 실행 상태와 다릅니다. 다른 프로젝트 작업을 연결할 수 있지만 파일 예약은 현재 관제실 작업공간 기준입니다.

1. 요약에서 전체 현황, 슬롯에서 A–F 담당, 작업 관리에서 보드/목록, 활동에서 기록을 봅니다.
2. 새 작업에 프로젝트 분류·우선순위·목표·담당 상대 경로를 입력합니다. 연결 화면에서 기존 Codex 작업을 찾아 등록할 수 있습니다. 프로젝트 분류는 현재 작업공간 안의 그룹이며 별도 디스크 폴더를 뜻하지 않습니다.
3. 작업별 시작으로 빈 슬롯을 예약하거나 대기열을 일괄 배정합니다. 높은 우선순위부터 배정하고 경로 충돌은 건너뜁니다. 시작/일시중단은 담당 배정 상태이며 외부 AI 프로세스를 실행하거나 중단하는 기능이 아닙니다.
4. 재개 프롬프트를 담당 세션에 전달합니다. 담당자는 MCP `work_list`로 현재 상태를 확인합니다.
5. 진행 후 `work_update`로 체크포인트·다음 행동·검사 결과를 남깁니다. 최신 `expectedRevision`이 필요합니다.
6. 대화가 길어지면 다음 세션에 인계합니다. 기록은 유지하고 세대를 올립니다. 새 대화에서 같은 work_id로 재개합니다.
7. 작업 상세에서 제목·목표·파일·체크리스트·체크포인트를 편집하고 해당 작업의 전체 기록을 확인합니다. 완료하면 파일 예약과 슬롯이 해제됩니다. 완료 작업은 보관하고 필요할 때 복원할 수 있으며 삭제하지 않습니다.

중단·검토는 슬롯만 비우고 기존 파일 예약을 유지합니다. 인계·완료는 예약도 해제합니다.
파일 예약은 이 도구를 사용하는 작업 간 협업 규칙이며 운영체제의 실제 쓰기를 차단하지 않습니다.
경로 비교는 대소문자를 무시하며 폴더/하위 파일을 포함합니다. 심볼릭 링크·하드링크 별칭은 해석하지 않습니다.

## Codex 설정

상위 프로젝트 `.codex/config.toml`에 `mcp_servers.session_desk`를 등록했습니다. 기존 모델·권한 설정은 바꾸지 않았습니다.
이미 열린 세션의 도구 목록은 자동 갱신을 보장하지 않습니다. 새 세션 또는 MCP 재시작 뒤 연결을 확인하세요.
MCP 도구: `work_list`, `work_get`, `work_create`, `work_dispatch`, `work_resume`, `work_update`.
도구는 이 앱의 DB를 읽고 갱신하며 임의 셸 실행·파일 수정 도구를 노출하지 않습니다.

MCP가 아직 표시되지 않으면 설치 폴더에서 아래 CLI를 바로 사용할 수 있습니다.

```
node cli.mjs list
node cli.mjs get WORK_ID
node cli.mjs resume WORK_ID
node cli.mjs create create.json
node cli.mjs update WORK_ID update.json
```

`update.json` 예: `{"expectedRevision":1,"checkpoint":"검사 통과","nextAction":"통합 확인","status":"review"}`
revision은 매번 list에서 읽어야 합니다. 오래된 값이면 거부합니다.

## 저장과 복구

저장은 `data/desk.sqlite`이며 Git에서 제외됩니다. UI 백업 내보내기는 전체 작업과 최근 500개 이벤트를 JSON으로 내려받습니다.
JSON 가져오기 UI는 아직 없습니다. DB 전체 보관은 **서버와 연결된 MCP 프로세스를 모두 종료한 뒤** data 폴더를 복사하세요. WAL 사용 중 sqlite 파일 하나만 복사하면 최신 기록이 빠질 수 있습니다.
`SESSION_DESK_DB`, `SESSION_DESK_WORKSPACE`, `SESSION_DESK_PORT`로 별도 인스턴스를 실행할 수 있습니다. 동일 DB의 작업공간 변경은 거부합니다. SQLite 스키마 v1입니다.

## 게시글과 구현 차이

참고: https://gall.dcinside.com/mgallery/board/view/?id=ai_utilize&no=77494

구현: Summary/Slots/Queue/Activity/연결 화면, A–F 슬롯, 작업별 상세/체크리스트/프로젝트/우선순위/보관, SQLite work_id/checkpoint/generation, 충돌 예약, 상태 이벤트, 재개 프롬프트, 공유 MCP/CLI, 간편 시작/종료, 반응형 UI.
활동 화면은 실제 작업 관리 이벤트입니다. 다른 세션의 모든 셸/파일 호출을 감시하는 로그가 아닙니다.
슬롯 배정은 AI 실행 상태가 아닙니다. AI 자동 실행·ChatGPT WebView2 내장·자동 프롬프트 전송·컨텍스트 사용량 계측·Planner는 미구현입니다.
기존 Codex 작업의 read-only App Server 조회를 실제 연결했습니다. 현재 프로젝트의 작업 3개가 화면에서 조회됩니다. 제한된 실행 환경에서는 `Could not find home directory`가 발생했으며 사용자 실행 환경에서 서버를 시작해 해결했습니다. 이 오류가 재발하면 일반 PowerShell에서 start.ps1을 실행하세요. 실패 시 UI에 원인을 표시합니다.
ChatGPT 웹은 이 로컬 stdio MCP에 바로 연결되지 않습니다. 웹용 원격 MCP 공개·인증 구성은 이 버전의 범위 밖입니다.

공식 근거: https://learn.chatgpt.com/docs/app-server , https://learn.chatgpt.com/docs/extend/mcp?surface=cli , https://modelcontextprotocol.io/specification/2025-11-25/basic/transports

## 검사

`node --test session-desk/tests/*.test.mjs` (상위 프로젝트에서 실행).
실제 검증과 남은 일은 docs/STATUS.md, 작업 분배는 docs/TASKS.md 참조.
