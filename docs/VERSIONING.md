# Session Desk 버전 관리

2026-09-22 보관 완료: 비공개 Scene-R/session-desk, 소스커밋 a50cd62, 태그 session-desk-v0.2.1-prototype.1. 루트 Git과 분리한 output/session-desk-git checkout에서 관리한다. 아래 루트 저장소 문제는 역사기록이며 별도원격 업로드는 완료했다.

현재 버전 0.3.0-prototype.1. 상위 숲속 원정대 게임 버전과 독립이다.
0.3.0 검증소스 b37a60e 및 `session-desk-v0.3.0-prototype.1` 태그를 기존 비공개 원격에 push했다. 별도 checkout에서 확인된 GitHub 작성자로 커밋하며 상위 Git 저장소의 기존 인덱스는 보존한다.
이전 루트 저장소의 작성자/mmap 문제는 별도프로젝트 이력으로 남기고, Session Desk의 커밋/태그는 위 checkout에서 관리한다. 자세한 업로드 내역은 GIT_BACKUP.md.
SQLite data/, 사용자 기록, Git 이력을 자동 삭제하지 않는다. SQLite schema v1 유지, 작업 JSON 필드 추가는 기존 revision을 바꾸지 않는 읽기 기본값으로 호환한다.
