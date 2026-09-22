# Session Desk 버전 관리

2026-09-22 보관 완료: 비공개 Scene-R/session-desk, 소스커밋 a50cd62, 태그 session-desk-v0.2.1-prototype.1. 루트 Git과 분리한 output/session-desk-git checkout에서 관리한다. 아래 루트 저장소 문제는 역사기록이며 별도원격 업로드는 완료했다.

현재 버전 0.2.1-prototype.1. 상위 숲속 원정대 게임 버전과 독립이다.
상위 Git 저장소의 기존 인덱스를 보존한다. 검증된 변경 단위를 커밋하고 `session-desk-v0.2.0-prototype.1` 태그로 구분할 예정이다.
현재 작성자 정보가 없고 상위 git diff에서 mmap 오류를 관찰했으므로 커밋/태그가 생성됐다고 주장하지 않는다.
SQLite data/, 사용자 기록, Git 이력을 자동 삭제하지 않는다. SQLite schema v1 유지, 작업 JSON 필드 추가는 기존 revision을 바꾸지 않는 읽기 기본값으로 호환한다.
