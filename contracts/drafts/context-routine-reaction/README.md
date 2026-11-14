# context-routine-reaction 계약 작성 초안

- 상태: 🚧 초안, 공개 계약으로 등록되지 않음
- 검토 버전: `0.1.0`. 첫 공개 버전은 검토 후 결정
- 생산자: automation(트랙 B). 상태 소유·수신: context-api(트랙 A, M1). 저장은 `ruple_context`의 `evidence`와 `user_feedback`
- 작성자 / 검토자 / 계약 책임자 확인 근거: 트랙 A 담당자 작성(2026-11-09) / 🚧 트랙 B 담당자 검토 전 / 🚧 프로젝트 책임자 확인 전
- 관련 흐름·요구사항: `docs/architecture/functional-modules.md`의 `UserFeedback`(기능 처리부·관찰 수신부 → M1)

## 목적과 경계

승인된 루틴에 일어난 일을 트랙 B가 트랙 A에 알리는 경계입니다. 트랙 A는 사용자의 반응을 쌓아 이후 제안을 조정합니다. 예를 들어 삭제된 루틴은 한동안(출근 60일, 장주기는 간격의 4배로 60~365일, 그 밖은 180일) 다시 제안하지 않고, 세 번 연속 건너뛰면 조정 후보로 표시합니다.

루틴 상태와 실행 상태의 정본은 트랙 B입니다. 트랙 A는 이 사건을 학습 근거로만 쓰고 루틴을 바꾸지 않습니다.

## 인터페이스

| 항목 | 결정 내용 |
|---|---|
| 호출 또는 이벤트 | 요청·응답. `POST /api/v1/context/routine-reactions`. 사건 하나에 요청 하나 |
| 입력·정상 출력 | 요청은 `$defs/reactionRequest`, 결과는 `$defs/reactionResult` |
| 정상 응답 코드·접수 의미 | `200`. 사건이 저장되었다는 뜻. 직접 등록한 루틴이면 저장하지 않고 `matched: false` |
| 인증·인가 | 🚧 서비스 사이 인증은 공통 결정 대기. 지금 구현은 검증된 신원의 `userId`를 소유자로 씀 |
| 중복 요청·재전달 | 같은 `eventId`, 같은 내용이면 처음 결과를 돌려줌. 같은 `eventId`, 다른 내용이면 `409` |

## 반응 종류

| `reaction` | 뜻 | 트랙 A의 처리 |
|---|---|---|
| `routine_deleted` | 사용자가 루틴을 삭제 | 출근 60일, 장주기는 간격의 4배(60~365일), 그 밖은 180일 동안 다시 제안하지 않음 |
| `routine_disabled` | 사용자가 루틴을 끔 | 켤 때까지 다시 제안하지 않음 |
| `routine_enabled` | 사용자가 루틴을 켬 | 끔으로 인한 보류 해제 |
| `execution_skipped` | 다음 실행 건너뛰기 | 연속 3회면 조정 후보 |
| `alert_snoozed` | 알림 연기 | 3회 이상이면 조정 후보 |
| `execution_succeeded` | 길안내 종료. 알림이 전달된 것만으로는 보내지 않음 | 연속 건너뛰기 초기화. 방문 사실은 아님 |
| `execution_failed`, `execution_unconfirmed`, `execution_expired` | 실패, 보고 없음, 만료 | 학습하지 않음 |

처리 기준 값은 트랙 A 내부 규칙이며 이 계약에 고정하지 않습니다.

## 오류

공통 기술 오류(`platform-http@1.0.0`)만 씁니다. 형식 오류 `400`, 같은 키 다른 내용 `409`입니다.

## 검증

```bash
pnpm contract:check context-routine-reaction
```

스키마 검증 통과는 계약 승인을 뜻하지 않습니다. 🚧 트랙 B 검토와 프로젝트 책임자 확인 뒤 등록합니다.
