# GitHub 보관 · 2026-09-22

## 최신 보관: 0.3.0-prototype.1

- 기존 비공개 Scene-R/session-desk에 main과 태그를 atomic push 완료.
- 소스 커밋 `b37a60ea431c8f8cf40b9e7c48222beac9a5edc6`, 태그 `session-desk-v0.3.0-prototype.1`.
- 원본54/54검사 통과, 복사한 소스46파일 SHA256 동일 확인, staged diff --check 통과. DB·대화·로그·비밀파일·게임·노가리 branding초안 제외.
- publishing checkout의 기존 yellow README초안은 보존한 채 인덱스에 기존 공개 README의 버전문구만 갱신해 커밋했다. 현재 남은 README수정/brand미추적파일은 후속캐릭터 디자인용이다.
- 실행 주소는 여전히 PC로컬 http://127.0.0.1:4318/ 이며 GitHub push는 웹배포가 아니다. 태그는 검증소스에 고정하고 본 보관기록은 후속문서 커밋으로 반영.

## 이전 보관: 0.2.1-prototype.1

- 저장소: https://github.com/Scene-R/session-desk (비공개)
- 제품 버전: 0.2.1-prototype.1
- 소스 스냅샷 커밋: a50cd62
- 보존 태그: session-desk-v0.2.1-prototype.1
- 업로드용 로컬 checkout: 상위 작업공간의 output/session-desk-git
- 소스/화면/검사/문서/실행파일41개를 최초 커밋. data, SQLite, 로그, 환경비밀 및 별도 게임/메모/영상 프로젝트는 제외.
- 복사본에서 node --test session-desk/tests/*.test.mjs 실행,26/26 통과.
- 기존 루트 저장소 인덱스는 수정하지 않았다. 별도 checkout으로 초기커밋과 원격 push 성공. 이전 문서의 Git미완료 기록은 이 업로드 이전 루트 저장소의 상태다.
- 태그는 코드 스냅샷에 고정하며 후속 업로드기록 문서는 main에 별도커밋한다.

다음 백업: 실제 개발 폴더 session-desk의 소스를 업로드 checkout에 반영한 뒤 해당 checkout에서 diff/검사/commit/push. data는 복사하지 않는다. 현재 라이브 서버의 실행 경로와 DB는 이전 그대로다. GitHub Pages/웹 배포는 설정하지 않았다.
