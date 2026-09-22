# 프로젝트·작업 인식 수정 · 0.2.1

원인: thread/list에 현재 cwd필터가 강제됐고 project/list는 호출하지 않았다. UI 수동 조회만 제공해 요약/작업 관리에 실제 앱 작업의 존재가 드러나지 않았다.

GET /api/codex/threads는 읽기 전용 project/list와 thread/list를 페이지 끝까지 조회한다. cwd 제한 제거, 사용자 cli/vscode/appServer만 포함, 보관작업과 서브에이전트 제외. projectId 우선 매핑, 경로 매핑은 차선이다. 빈 프로젝트도 표시한다. project/list 미지원이면 경로 기반 추정과 warning을 반환한다.

응답: available, projects[{id,name,paths,threadCount}], threads[{id,title,status,updatedAt,cwd,projectId,projectName,sessionUrl}], checkedAt, warning, truncated, scope. 오류: available:false,error. timestamp는 checkedAt ISO, thread.updatedAt는 원본 Unix초다.

서버30초 캐시, 동시요청 합치기. ?refresh=1은 캐시우회. UI 최초자동조회/60초 갱신/명시재시도, 실패 시 이전 결과의 날짜와 오래된상태 표시. 감지 결과는 SQLite 관리작업을 자동생성하지 않는다.

scope는 이 PC의 Codex 등록 프로젝트 및 비보관 작업이다. ChatGPT 클라우드 대화/원격호스트는 지원하지 않는다. 별도조회server의 notLoaded는 원본앱 idle/중단으로 해석하지 않는다. 실제 AI 실행상태는 확인불가로 표시한다.

등록 시 원본 프로젝트명과 cwd를 넣되 경로예약은 기존 관제실 workspace 기준이다. 다른 프로젝트의 파일예약을 지원한다고 표시하지 않는다.

소유권: 메인 codex.mjs/server.mjs/version/docs, desk_detect_ui public3파일, desk_detect_test tests/codex-discovery.test.mjs + fixtures/discovery-fake.mjs. 기존 DB/다른 프로젝트/사용자 세션의 상태는 변경하지 않는다.

API 근거: 설치된 codex app-server generate-json-schema --experimental의 ProjectListParams/Response, ThreadListParams/Response. 공식 문서 https://learn.chatgpt.com/docs/app-server . Codex 전역 설정 파일은 진단 시 키/프로젝트메타데이터만 읽었으며 구현은 API를 사용한다.
