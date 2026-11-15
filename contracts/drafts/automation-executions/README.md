# automation-executions 계약 작성 초안

- 상태: 🚧 초안, 공개 계약으로 등록되지 않음
- 검토 버전: `0.3.1`(2026-11-13, 길안내 건의 연기 거부. 모양은 그대로이고 `allowed.snooze` 규칙만 바뀜. 0.3.0은 2026-11-12 실행 건에 `cancelRequestedAt` 추가. 0.2.0은 2026-11-09 interaction의 보고 수신 `POST /executions/{id}/reports` 추가). 첫 공개 버전은 검토 후 결정
- 생산자·상태 소유 서비스: automation-api (M4 조건 판정·실행 조정, 트랙 B). 실행 건 상태는 `ruple_automation`의 `execution`이 정본
- 소비 서비스·화면: 트랙 B 화면(interaction-ui "실행과 알림", automation-ui 홈 카드, 폰·차량 프로필)
- 작성자 / 검토자 / 계약 책임자 확인 근거: 트랙 B 담당자 작성(2026-11-07) / 🚧 검토 전 / 🚧 프로젝트 책임자 확인 전
- 관련 흐름·요구사항: `contracts/flows/commute-routine.md` 5~6단계(실행·상태 표시), 트랙 B DB 설계(`Share/track-b-db.md`의 실행 건 상태), 루틴 API 초안 `automation-routines`

## 목적과 경계

사용자가 실행 건을 보고 조작하는 API입니다. "오늘" 목록(예정·진행·끝난 건), "지난 실행" 목록, 한 건의 타임라인, 그리고 네 가지 명령(다음에·지금 출발·취소·다시 시도)을 다룹니다.

실행 건을 만들고 차량에 요청하는 일은 판정 루프(automation-worker)가 하고, 차량 보고는 M5(interaction)가 받아서 넘깁니다. 이 API는 그 결과를 보여주고 사용자 명령만 받습니다. 🚧 알림형 루틴의 "다녀왔어요"(해소)는 다음 시작점을 트랙 A의 방문 판정과 맞춘 뒤 정하므로 이 초안에 없습니다.

## 인터페이스

| 항목 | 결정 내용 |
| --- | --- |
| 호출 또는 이벤트 | HTTP, `/api/v1/executions` 아래. `GET /executions?view=today\|past&tz=&cursor=&limit=`, `GET /executions/{id}`, `POST /executions/{id}/snooze`, `/confirm-now`, `/cancel`, `/retry`. interaction 전용 `POST /executions/{id}/reports` |
| 입력·정상 출력 | 명령 본문 `executionCommand`(예시 `command`), 보고 본문 `executionReport`(`report-vehicle-accepted`, `report-vehicle-failed`, `report-delivery-delivered`). 출력 `todayList`(`today-planned-and-in-progress`, `today-empty`), `pastPage`(`past-page-with-more`, `past-page-last`), `execution`(`execution-snoozed`, `execution-failed-retryable`, `execution-cancel-requested`) |
| 정상 응답 코드·접수 의미 | 조회 200. 명령은 상태가 바뀌었으면 200. 취소인데 길안내 건을 이미 차량에 요청했으면 **202**이고 상태는 그대로입니다. 차량에 취소 요청을 보냈다는 뜻이지 취소됐다는 뜻이 아니며, 응답과 이후 조회의 `cancelRequestedAt`에 보낸 시각이 남고 `allowed.cancel`은 false가 됩니다 |
| 인증·인가 | 공통 가드가 확인한 신원의 `userId`를 소유자로 씁니다. 다른 사용자의 실행 건은 404 |
| 사용자·기기·차량 맥락 | 신원의 `deviceId`는 명령 영수증에 기록. 차량은 쓰지 않습니다 |
| 조회·빈 결과·페이지 | 오늘은 페이지 없음(빈 목록 `{ "items": [] }`). 지난 실행은 `(dueAt, id)` 내림차순 키셋 커서로 `limit`(1~50, 기본 20)건씩. `nextCursor`가 null이면 끝 |

## 필드 정의

스키마 `$defs` 참조. 요점만 적습니다.

- `view=today`: 화면 시간대(`tz`, 기본 `Asia/Seoul` 🚧 기기 시간대가 신원에 생기면 그 값)의 오늘에 예정된 건 전부(상태 무관)와, 날짜와 상관없이 차량에 요청한 뒤 진행 중인 건(`requested`·`accepted`·`in_progress`). 예정 시각 오름차순. 시험 프로필은 사용자 시험 시계를 "지금"으로 씁니다.
- `view=past`: 오늘보다 앞선 날의 끝난 건(`succeeded`·`failed`·`unconfirmed`·`cancelled`·`expired`). `timeline`은 null입니다.
- `status`: 트랙 B DB 설계의 실행 건 상태 그대로. `due`는 요청 발행 전의 짧은 중간 상태라 화면은 예정과 같이 보입니다.
- `dueAt`: 원래 예정 시각. 연기해도 바뀌지 않고 깨어날 시각은 `snoozedUntil`. 깨어나면 `dueAt`이 그 시각으로 바뀝니다.
- `allowed`: 지금 누를 수 있는 명령. 서버가 요청 때 같은 규칙으로 다시 검사하므로 화면은 버튼만 숨깁니다.
- `timeline`: 전이 이력(at 오름차순, `source`로 누가 바꿨는지). 차량 보고 시각이 있으면 그 시각입니다.
- `routineName`·`target`: 실행 당시 루틴 버전의 값. 루틴을 수정·삭제해도 지난 기록은 그대로입니다.
- `lastError`: 차량·전달이 보고한 원문. 화면에는 "실패"만 보여주고 원문은 보여주지 않습니다.
- `cancelRequestedAt`: 차량에 요청한 뒤 취소를 눌러 취소 요청을 보낸 시각. 값이 있으면 화면은 "취소 요청 중"으로 보여주고 취소 버튼을 숨깁니다. 상태 전이가 아니라 `timeline`·`statusChangedAt`은 그대로이고, 차량 보고(cancelled)가 와야 `cancelled`가 됩니다. 다시 시도하면 null로 돌아갑니다.

## interaction의 보고 수신

M4는 차량 작업 요청(`VehicleActionRequest`)과 표시 요청(`PresentationRequest`)을 자기 outbox에 쌓고, automation-worker가 사이클마다 interaction-api(`POST /api/v1/vehicle-actions`, `/presentations`, `/vehicle-actions/cancel-requests`)로 보냅니다. 본문에는 사건 ID(`eventId`)가 들어가 재전달을 한 번으로 처리하게 합니다. 답이 없으면 다음 사이클에 다시 보내고, 4xx는 답한 것으로 보고 다시 보내지 않습니다. `RoutineStateChanged`는 소비자가 없어 기록만 남깁니다. 제안에서 나온 루틴의 반응(`RoutineReaction`)은 context-api로 보냅니다(`automation-routines` README의 "트랙 A로 보내는 반응").

반대 방향은 interaction이 `POST /executions/{id}/reports`로 전해 줍니다.

| `kind` | `status` | 실행 건 전이 |
| --- | --- | --- |
| `vehicle_report` | `accepted` | requested → accepted |
| | `in_progress` | requested·accepted → in_progress |
| | `succeeded` | in_progress → succeeded(길안내 종료. 도착이 아님) |
| | `failed` | requested·accepted·in_progress → failed, `detail`을 `lastError`로 |
| | `cancelled` | requested·accepted·in_progress → cancelled(차량이 취소를 확인) |
| `delivery_receipt` | `delivered` | 알림 건 requested → accepted(화면에 전달됨). 끝이 아니라 열린 상태이며, 사용자가 "다음에"로 연기하거나 손대지 않으면 만료 시각에 expired |
| | `undelivered` | 알림 건 requested → failed |

- 길안내 건은 차량 보고로만, 알림 건은 전달 결과로만 움직입니다. 바꿔 보내면 409.
- 순서가 어긋난 보고(시작 전에 종료 등)는 409이고 저장하지 않습니다. 같은 `reportRef`가 다시 오면 상태를 바꾸지 않고 200으로 현재 건을 돌려줍니다.
- `reportedAt`이 있으면 타임라인의 전이 시각으로 쓰고 받은 시각은 따로 남깁니다. 차량 시계가 틀릴 수 있어 둘을 구분합니다.
- 🚧 호출 신원: 서버 사이 인증은 공통 결정 대기. 개발 신원으로 부르면 본문 `subjectRef`를 소유자로 쓰고, 그 밖은 토큰 사용자와 같아야 합니다(다르면 400). 다른 사용자의 실행 건은 404.

## 변경·동시성·시간

| 항목 | 결정 내용 |
| --- | --- |
| 식별·연관 관계 | 실행 건 `id`(서버 UUID). `routineId`·`routineVersion`으로 루틴 API와 이어집니다. `x-request-id`는 추적용이고 `commandRef`와 다릅니다 |
| 상태 소유권·전이 | automation만 바꿉니다. 사용자 명령: `snooze` 알림 건만 planned·due·requested·accepted→snoozed(길안내 건은 409. 연기 간격이 기본 7일이라 매일 도는 길안내를 일주일 멈추게 하므로, 오늘 건은 취소로), `confirm-now` planned·snoozed→due, `cancel` planned·due·snoozed→cancelled(`user_cancel`; 알림 건은 전달된 뒤에도 바로 cancelled), `retry` failed·unconfirmed·expired→due(attempt+1). 시스템: snoozed→planned(깨어남), planned·due·requested→expired, in_progress→unconfirmed. 차량 보고: requested→accepted→in_progress→succeeded, 진행 중→failed·cancelled |
| 버전·충돌 | 실행 건에는 버전이 없습니다. 현재 상태에서 허용되지 않는 명령은 409이고 화면은 재조회합니다. 폰과 차에서 연달아 누르면 뒤의 것이 409 |
| 중복 요청·재전달 | `commandRef`로 사용자 범위 중복 방지. 같은 키·같은 내용은 처음 응답(상태 코드 포함) 재생, 같은 키·다른 내용은 409. 영수증은 상태 변경과 같은 트랜잭션 |
| 시각·유효기간 | 연기 간격·횟수는 알림 정책(기본 7일·3회 🚧 트랙 B가 정한 값). 다시 시도는 예정 +3시간 안에만. 모든 시각은 UTC RFC 3339 |
| 취소·응답 불명 | 길안내 건을 차량에 요청한 뒤의 취소는 202로 접수만 하고 차량 보고(cancelled)가 와야 `cancelled`가 됩니다. 취소 요청 중(`cancelRequestedAt` 있음)에 새 `commandRef`로 다시 취소하면 409이고 차량에 두 번 보내지 않습니다. 응답 유실 시 같은 `commandRef`로 재요청하면 처음 결과를 받습니다 |

## 오류와 의존성

공통 기술 오류(`platform-http@1.0.0`)만 씁니다. 업무 오류 코드는 추가하지 않습니다.

| 상황 | 응답 | 소비자 행동 |
| --- | --- | --- |
| 잘못된 `view`·`tz`·`cursor`·`limit`, 본문 모양 오류, 잘못된 id | 400 `INVALID_REQUEST` | 입력 수정. 커서가 깨졌으면 처음부터 다시 조회 |
| 인증 없음 | 401 `UNAUTHENTICATED` | 로그인 |
| 없는·타인 실행 건 | 404 `NOT_FOUND` | 목록 재조회 |
| 상태에 맞지 않는 명령, 연기 횟수 초과, 다시 시도 기한 경과, 꺼진·지운 루틴의 건 되살리기, 같은 키 다른 내용 | 409 `CONFLICT` | 재조회 후 `allowed`에 맞게 다시 |
| DB 미준비 | 503 `DEPENDENCY_UNAVAILABLE` | 잠시 뒤 재시도 |

외부 호출 없음. `retry`·`confirm-now`로 `due`가 된 건은 다음 판정 루프(1분 이내)가 차량에 요청합니다. 응답의 상태는 `due`이고 `requested`가 아닙니다.

## 자료·운영 책임

- 저장: `ruple_automation`의 `execution`, `execution_event`, `command_receipt`, `outbox`(취소 요청 `ExecutionCancelRequested`).
- 개인정보: 목적지 이름·주소·좌표와 실행 시각. 로그에는 실행 건 ID와 상태만 남깁니다.
- 보존: 🚧 끝난 실행 건은 90일 뒤 삭제(트랙 B 설계 값, 확정 전).

## 검증과 등록

```bash
pnpm contract:check automation-executions
pnpm exec vitest run packages/automation/server/src/executions apps/automation-api
```

- 정상·거부 예시 작성 완료. 생산자 시험은 `apps/automation-api/src/app.test.ts`(모양·상태 코드·재생·400/404/409), 의미 시험은 `packages/automation/server/src/executions/service.test.ts`(오늘 범위·연기 한도·취소 202·다시 시도 기한·커서·시험 시계)
- 🚧 소비자(interaction-ui) 연결 전. 목업의 샘플 자료를 이 응답으로 바꿀 때 같은 예시를 씀
- 🚧 프로젝트 책임자 확인 뒤 `contracts/automation/`으로 옮기고 `catalog.json` 등록
- 미정: 화면 시간대 출처, 알림형 루틴의 해소("다녀왔어요"), 차량에서 "길안내 시작" 확인을 M5 보고로 볼지 사용자 명령으로 볼지

스키마 검증 통과는 계약 승인이나 업무 상태 전이의 검증을 뜻하지 않습니다. 세부 절차는 `docs/development/contract-authoring.md`를 따릅니다.
