<div align="center">

<img src="session-desk/docs/brand/nogari-hero.svg" alt="SESSION DESK with 노가리 — 노란빛으로 모아 보는 나의 작업 공간" width="100%" />

### 여러 작업을 한곳에, 다음 할 일을 또렷하게.

노가리와 함께 정리하는 **멀티 세션 작업 관제실**  
프로젝트를 찾고, 담당을 나누고, 멈춘 자리에서 다시 시작하세요.

<img src="session-desk/docs/brand/status-strip.svg" alt="로컬 실행 · Node.js 24 이상 · 0.2.1 프로토타입" width="600" />

[시작하기](#바로-시작하기) · [사용 설명서](session-desk/README.md) · [개발 현황](session-desk/docs/STATUS.md) · [변경 기록](session-desk/CHANGELOG.md)

</div>

---

## 노가리의 작업 데스크

대화가 여러 개여도 진행 상황은 흩어지지 않도록. Session Desk는 이 PC의 Codex 프로젝트와 작업을 찾아, **할 일부터 인계할 기록까지** 한곳에 모읍니다.

<table>
<tr>
<td width="33%" valign="top">

### 01 · 한눈에 보기

등록된 프로젝트와 작업을 찾고, 검색과 필터로 필요한 작업에 바로 접근합니다. 보드와 목록 중 편한 화면을 선택하세요.

</td>
<td width="33%" valign="top">

### 02 · 나눠서 진행하기

A–F 슬롯으로 담당을 정리합니다. 우선순위와 파일 예약을 확인해 서로 겹치는 작업을 줄이고, 체크리스트로 진행을 살펴봅니다.

</td>
<td width="33%" valign="top">

### 03 · 이어서 시작하기

체크포인트, 검사 결과, 다음 행동을 남깁니다. 재개 프롬프트와 활동 기록으로 새 세션에서도 맥락을 이어갑니다.

</td>
</tr>
</table>

<div align="center">
<img src="session-desk/docs/brand/workflow.svg" alt="작업 발견 → 담당 배정 → 진행 기록 → 다음 세션으로 인계" width="100%" />
</div>

## 바로 시작하기

**Node.js 24 이상**이 필요합니다. 저장소를 내려받은 폴더에서 실행하세요. 별도 npm 패키지 설치는 필요하지 않습니다.

| | Windows에서 | 터미널에서 |
| :--- | :--- | :--- |
| **켜기** | `Session Desk.cmd` 더블 클릭 | `node session-desk/manager.mjs start --open` |
| **끄기** | 화면의 **관제실 종료** 또는 `Session Desk 끄기.cmd` | `node session-desk/manager.mjs stop` |
| **상태 확인** | `session-desk/status.cmd` | `node session-desk/manager.mjs status` |

실행 후 **[http://127.0.0.1:4318](http://127.0.0.1:4318)** 에서 열립니다. 여러 번 켜도 같은 서버를 재사용하며, 종료해도 저장된 작업 기록은 유지됩니다.

> **처음이라면** · 관제실 열기 → **프로젝트·작업**에서 찾기 → 관리 작업으로 등록 → 체크리스트와 다음 행동 남기기.

## 지금 할 수 있는 일

- **작업 관리** — 프로젝트 분류, 우선순위, 체크리스트, 시작·중단·완료, 보관·복원
- **세션 연결** — 이 PC의 Codex 프로젝트·작업 조회, 원본 세션 링크, 재개 프롬프트
- **협업 기록** — 담당 경로 예약, 충돌 확인, 작업별 체크포인트와 활동 이력
- **로컬 저장** — SQLite 저장, JSON 백업 내보내기, MCP와 CLI로 같은 기록 사용

현재는 **로컬 프로토타입**입니다. 시작·중단 버튼은 작업의 담당 배정 상태를 바꾸며, AI 세션을 자동 실행하거나 중단하지 않습니다. 클라우드 DB 동기화와 외부 웹 배포는 아직 연결하지 않았습니다. GitHub에 코드를 올리는 것만으로 관제실이 웹에 배포되지는 않습니다.

## 조금 더 알아보기

| 문서 | 내용 |
| :--- | :--- |
| [사용 설명서](session-desk/README.md) | 실행, MCP 연결, CLI, 저장과 복구 |
| [개발 현황](session-desk/docs/STATUS.md) | 실제 확인한 동작과 남은 작업 |
| [변경 기록](session-desk/CHANGELOG.md) | 버전별 개선 내용 |
| [설계 결정](session-desk/docs/DECISIONS.md) | 동작 규칙과 구현 근거 |
| [작업 분배](session-desk/docs/TASKS.md) | 담당 범위와 통합 기록 |

<details>
<summary><strong>검증 기록과 로컬 데이터 안내</strong></summary>

**0.2.1-prototype.1 업로드 시점의 검사 결과는 26/26 통과**입니다. 이 숫자는 당시 스냅샷이며, 실시간 CI 상태를 뜻하지 않습니다. 저장소 루트에서 다시 검사할 수 있습니다.

```sh
node --test session-desk/tests/*.test.mjs
```

사용자 DB, 로그, 인증 정보는 저장소에 포함하지 않습니다. 전체 DB를 백업할 때는 서버와 연결된 MCP 프로세스를 모두 종료한 뒤 `session-desk/data` 폴더를 복사하세요. 자세한 범위와 한계는 [사용 설명서](session-desk/README.md)를 참고하세요.

</details>

---

<div align="center">

**SESSION DESK · with 노가리**  
작업은 차근차근, 기록은 잊지 않게. 🟡

</div>
