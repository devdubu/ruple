# 트랙 A 요청에 대한 트랙 B 답

`Share/track-a-status-2026-11-10.md`의 B1~B4에 대한 답입니다. 코드와 계약 초안은 `feat/track-b-schema`(`f3637fe`)에 있습니다.

| 항목 | 답 | 반영 |
| --- | --- | --- |
| B1. 장주기 알림 날짜를 A가 정함 | 동의 | 장주기(`accumulation`) 승인도 정비처럼 `once` 일정으로 등록합니다. `condition.nextDueAt`을 그대로 쓰고 "마지막 방문 + 간격"을 다시 계산하지 않습니다. 기한이 지난 건은 A가 승인 다음 날 09:00을 보내면 됩니다 |
| B2. 새 방문으로 바뀐 날짜를 받는 경로 | 있음 | `POST /api/v1/routines/baselines`. 본문은 `context-baseline-updated` 0.1 그대로, `routineRef`·`routineVersion`은 등록 결과로 돌려준 값. `item: visit`은 `nextDueAt`을 그대로 `once`로 바꾸고(`null`이면 400), `engine_oil`은 `null`이면 예정 없음으로 둡니다. 사건 `routineVersion`이 현재보다 크면 409, 같거나 작으면 적용. 응답은 `200 { outcome: "applied", routineRef, routineVersion, routine }` |
| B3. `approvedFrom`이 필요한지 | 지금은 불필요 | 승인 요청 본문에 없어도 등록됩니다(`null`로 저장). 공통 신원에 기기 종류가 생기면 그때 보내 주세요 |
| B4. 실행 반응을 A로 보냄 | 동의, 구현함 | automation-worker가 `POST /api/v1/context/routine-reactions`로 보냅니다. 본문은 `context-routine-reaction` 0.1의 `reactionRequest` 필드만. 워커 설정은 `CONTEXT_API_URL` |

## B4에서 보내는 것

제안에서 나온 루틴(`source: proposal`)만 보냅니다. 직접 등록한 루틴은 보내지 않습니다.

| 트랙 B에서 일어난 일 | `reaction` |
| --- | --- |
| 사용자가 루틴 삭제 / 끔 / 다시 켬 | `routine_deleted` / `routine_disabled` / `routine_enabled` |
| 다음 회차 건너뛰기, 예정 단계의 취소, 차량에 보낸 뒤 사용자 취소가 차량 보고로 확정됨 | `execution_skipped` |
| 알림 연기 | `alert_snoozed` |
| 길안내 종료 보고 | `execution_succeeded` |
| 차량 실패 보고, 알림 전달 못 함 | `execution_failed` |
| 요청 뒤 보고 없음 / 예정 시각 뒤 만료(전달된 알림을 사용자가 손대지 않은 경우 포함) | `execution_unconfirmed` / `execution_expired` |

- 루틴 변경·삭제로 자동 취소된 실행 건은 보내지 않습니다. 루틴 쪽 반응 하나로 충분합니다.
- `eventId`는 트랙 B outbox 사건 ID, `occurredAt`은 전이 시각입니다. 답이 없으면 다시 보내고, `4xx`는 답한 것으로 두고 다시 보내지 않습니다.
- 🚧 호출 신원은 서버 사이 인증 결정 전까지 헤더 없이 보냅니다. 개발 신원에서만 맞습니다.

## 참고

- `poiSubId`·`poiProvider`를 저장하지 않는 것은 그대로 둡니다. 내비가 `poiId` 좌표로 안내한다는 실측에 따릅니다.
- 방문 판정 방식 답은 확인했습니다. 알림형 루틴의 "다녀왔어요"는 그 판정 결과(기준점 갱신 사건)로 해소합니다.
- 자세한 내용은 `contracts/drafts/automation-routines/README.md`의 "트랙 A 승인 등록", "트랙 A 기준점 갱신", "트랙 A로 보내는 반응" 절에 있습니다.
