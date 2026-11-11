# automation-routines 계약 작성 초안

- 상태: 🚧 초안, 공개 계약으로 등록되지 않음
- 검토 버전: `0.2.0`(2026-11-09, 트랙 A 등록 요청 `POST /routines/approvals`·기준점 갱신 `POST /routines/baselines`와 장소의 `placeId`·`poiId: null` 추가). 첫 공개 버전은 검토 후 결정
- 생산자·상태 소유 서비스: automation-api (M3 루틴 관리, 트랙 B)
- 소비 서비스·화면: 트랙 B 화면(automation-ui, 폰·차량 프로필). 트랙 A(context-api)는 제안 승인을 기록한 뒤 `POST /routines/approvals`로 루틴 등록을 요청하고 그 결과를 `approval.state`에 반영함(아래 "트랙 A 승인 등록")
- 작성자 / 검토자 / 계약 책임자 확인 근거: 트랙 B 담당자 작성(2026-11-04, 0.2.0은 2026-11-09) / 🚧 트랙 A 검토 전 / 🚧 프로젝트 책임자 확인 전
- 관련 흐름·요구사항: `contracts/flows/commute-routine.md` 4단계(M3 루틴 저장), `docs/architecture/functional-modules.md`의 `ApproveOrCreateRoutine`·`RoutineApprovalResult`, 트랙 A 초안 `context-proposal-response`·`context-routine-approval-request`(등록 요청 본문의 원안)·`context-baseline-updated`, 트랙 B DB 설계(`Share/track-b-db.md`)

## 목적과 경계

사용자가 승인한 루틴을 저장하고 관리하는 API입니다. 제안 승인(수정 승인 포함), 직접 등록, 이름·목적지·일정 수정, 켜기·끄기, 삭제, 다음 실행 건너뛰기를 다룹니다. 루틴이 바뀌면 서버가 다음 예정 시각을 다시 잡고 응답의 `nextRunAt`으로 돌려줍니다.

제안 자체(후보·근거)는 트랙 A 소유이고 여기서는 `proposalRef`로만 참조합니다. 실행 건 상태 조회·연기·취소는 별도 계약(실행과 알림)에서 다룹니다. 차량 동작은 이 API가 시작하지 않습니다.

## 인터페이스

| 항목 | 결정 내용 |
| --- | --- |
| 호출 또는 이벤트 | HTTP, `/api/v1/routines` 아래. `GET /routines`, `GET /routines/{id}`, `POST /routines`, `PATCH /routines/{id}`, `POST /routines/{id}/toggle`, `POST /routines/{id}/delete`, `POST /routines/{id}/skip-next`. 트랙 A 서버 전용 `POST /routines/approvals`, `POST /routines/baselines` |
| 입력·정상 출력 | 입력 `createRoutine`·`updateRoutine`·`toggleRoutine`·`deleteRoutine`·`skipNext`·`approvalRequest`·`baselineUpdate`, 출력 `routine`·`routineList`·`deleted`·`approvalResult`·`baselineResult`. 예시 `create-from-proposal`, `routine-active`, `approve-commute-request` 등 |
| 정상 응답 코드·접수 의미 | 생성 201, 그 외 200. 응답은 "저장됨"을 뜻합니다. 차량 전달·실행은 뜻하지 않습니다 |
| 인증·인가 | 공통 가드가 확인한 신원의 `userId`를 소유자로 씁니다. 다른 사용자의 루틴은 404. 클라이언트 신원 헤더는 쓰지 않습니다 |
| 사용자·기기·차량 맥락 | 신원의 `deviceId`는 명령 영수증에, `vehicleId`는 루틴·실행 건에 기록. 🚧 ID 형식은 공통 계약 미정, 문자열로 보관 |
| 조회·빈 결과·페이지 | 목록은 삭제 제외 전체. 사용자당 루틴 수가 작아 페이지 없음. 빈 목록은 `{ "items": [] }`. 삭제·타인 소유는 404 |

## 필드 정의

스키마 `$defs` 참조. 요점만 적습니다.

- `commandRef`: 명령 중복 방지 키. 사용자 범위에서 고유. 같은 키·같은 내용은 처음 응답 재생, 같은 키·다른 내용은 409.
- `seenVersion`: 사용자가 보고 있던 버전 번호. 수정·켜기끄기·삭제에 필수. 현재 버전과 다르면 409이고 클라이언트는 재조회합니다.
- `target`: 이동형은 장소(`poiId`·`name`·`address`, 선택 `placeId`·`category`·좌표), 상태형은 `{ subject }`. 승인 시 복사해 저장하므로 트랙 A 장소가 바뀌어도 루틴은 승인한 그대로입니다. 트랙 A에서 온 장소는 `placeId`(트랙 A 장소 ID)를 함께 두어 기준점 갱신 사건과 맞춥니다. 내비 POI를 모르면 `poiId: null`이며 알림 루틴에만 허용됩니다(길안내는 POI 필수). 이름·주소 중 하나는 비어 있지 않습니다. 🚧 좌표는 내비가 주면 채움.
- `schedule`: `weekly`(ISO 요일 1=월~7=일·시각·시간대. 트랙 A 제안 계약과 같은 표기), `interval`(`every.months|days`·기준 날짜·시각·시간대), `once`(시각), `state`(차량 상태 조건 🚧). 시각은 `tz`의 벽시계이고 서버가 UTC로 바꿉니다.
- `action`: `navigate`(길안내, 이동형만) 또는 `notify`(알림, 선택 `message`).
- `name`: 1~60자. 비우면 서버가 "{장소명}까지 길안내"를 만듭니다. 🚧 이름 규칙은 미정.
- `nextRunAt`: 다음 예정 시각(UTC). 꺼져 있거나 남은 회차가 없으면 null. 예정이지 실행 보장이 아닙니다.
- 응답 시각은 모두 UTC RFC 3339(`Z`). 현지 오프셋 표기는 거부(예시 `routine-with-local-offset-time`).

## 트랙 A 승인 등록

트랙 A가 `context-proposal-response`로 승인(`approved`·`approved_modified`)을 기록하면, 같은 트랜잭션에서 outbox에 넣은 등록 요청을 트랙 A 서버의 반복 작업이 `POST /routines/approvals`로 보냅니다. 본문 `approvalRequest`는 트랙 A 초안 `context-routine-approval-request` 0.1의 모양을 그대로 받습니다(그 초안의 "경로·메서드·응답은 트랙 B가 정함"에 대한 답). 화면의 `POST /routines`와 따로 둔 이유는 응답 ID·제안 버전·종류별 조건이 들어오고, 응답에 트랙 A가 기록할 루틴 ID·버전을 바로 돌려주기 위해서입니다.

종류별로 루틴에 이렇게 옮깁니다.

| `routineKind` | 루틴 | 일정 | 이름 기본값 |
| --- | --- | --- | --- |
| `commute` | 이동형·길안내. 장소 사본을 `target`으로. `poiId`가 없으면 400 | `weekly`: `condition.weekdays`·`departureLocalTime`·`timeZone` | "{장소명}까지 길안내" |
| `accumulation` | 이동형·알림. 장소 사본을 `target`으로 | `once`: 트랙 A가 정한 `nextDueAt` 그대로. 기한이 이미 지났으면 트랙 A가 승인 다음 날 09:00을 보냅니다. 서버는 "마지막 방문 + 간격"을 다시 계산하지 않습니다(트랙 A 요청 B1에 따름, 2026-11-10). 알림 뒤 새 방문의 다음 날짜는 아래 기준점 갱신으로 받습니다 | "{장소명} 알림" |
| `maintenance` | 상태형·알림. `target`은 `{ subject: "engine_oil" }` | `once`: 트랙 A가 km·개월 중 먼저 오는 쪽으로 정한 `nextDueAt` 그대로 | "엔진오일 정비 알림" |

- `commandRef`는 트랙 A의 `approval:<처음 응답 ID>`. 같은 키·같은 본문은 처음 결과(201)를 재생하므로 무응답 재시도와 6번 실패 뒤 재승인이 루틴을 두 번 만들지 않습니다. 같은 키·다른 본문은 409.
- `source: proposal`, `proposalRef`·`proposalVersion`은 `proposal.proposalId`·`version`. `userEdited`는 `approved_modified`일 때 true. 응답 ID·모드·조건 사본은 루틴 버전의 `conditions`에 남깁니다.
- 🚧 `approvedFrom`(승인한 기기 종류)은 본문에 없어 null로 둡니다. 트랙 A와 필드 추가를 협의합니다.
- 승인 뒤 장주기·정비 루틴의 기준점이 바뀌면 트랙 A가 `context-baseline-updated` 사건을 보냅니다. 아래 "트랙 A 기준점 갱신"에서 받습니다.

결과 매핑(`RoutineApprovalResult`). 트랙 A는 `2xx` 본문을 읽고, `4xx`는 "답함"으로 보고 다시 보내지 않으며, 그 밖은 답 없음으로 보고 재시도합니다.

| 이 API 응답 | `approval.state` | 트랙 A가 기록하는 것 |
| --- | --- | --- |
| 201 `approvalResult` | `succeeded` | `approved_routine_ref` = `routineRef`, `approved_routine_version` = `routineVersion`(정수. 트랙 A 쪽이 문자열이면 그대로 문자열로 저장). 제안 상태 `approved` |
| 409 `CONFLICT`(같은 제안 재승인, 같은 키·다른 본문) | `conflict` | 제안을 다시 조회해 상태 확인. 🚧 이미 등록된 루틴 ID를 409 본문에 실을지는 공통 오류 응답 규칙과 함께 정함 |
| 400 `INVALID_REQUEST`(모양·값 범위·종류 불일치·`userId`/`dataMode` 불일치·길안내에 POI 없음) | `failed` | 이유를 남기고 제안은 `proposed`로 둠. 본문을 고쳐 새 키로 |
| 응답 없음·5xx·503 | `unknown` | 같은 `commandRef`로 재시도 |

🚧 호출 신원: 서버 사이 인증은 공통 결정 대기입니다. 지금 구현은 공통 가드가 확인한 신원의 `userId`가 본문 `userId`와 같아야 하고(다르면 400), 개발 신원(`AUTH_MODE=development`)으로 부르면 본문 `userId`를 소유자로 씁니다. 서비스 신원이 생기면 그쪽 검사로 바꿉니다. `vehicleId`는 본문 값을 쓰고 없으면 신원의 차량을 씁니다.

## 트랙 A 기준점 갱신

승인된 장주기·정비 루틴의 다음 시점은 트랙 A가 "기준점(마지막 방문) + 임계값"으로 정합니다. 트랙 A가 새 방문을 판정해 기준점을 다시 잡으면 `POST /routines/baselines`로 사건을 보냅니다(트랙 A 초안 `context-baseline-updated` 0.1의 "경로·응답은 트랙 B가 정함"에 대한 답). 본문 `baselineUpdate`는 그 초안과 같고, `routineRef`·`routineVersion`은 등록 결과로 돌려준 값입니다.

- 대상 루틴은 `routineRef`로 찾고, `item: visit`이면 루틴 장소의 `placeId`가, `item: engine_oil`이면 상태형 대상이 맞아야 합니다. 다르면 409. 사건의 `routineVersion`이 현재 버전보다 크면 409(모르는 버전), 작거나 같으면 적용합니다. "마지막 방문" 사실은 버전과 무관하기 때문입니다.
- 방문 루틴: `nextDueAt`을 그대로 `once` 일정으로 바꿉니다. 날짜는 트랙 A가 정하므로 `null`이면 400. 알림 뒤에도 방문이 없을 때 새 날짜를 보내는 일도 이 경로를 씁니다(`reason`은 🚧 트랙 A가 정함).
- 정비 루틴: `nextDueAt`을 그대로 `once` 일정으로 바꿉니다. `null`이면 시각 일정을 두지 않습니다(`nextRunAt: null`, 화면에는 예정 없음).
- 루틴은 새 버전이 되고(`changeNote: baseline_updated`, 사건 사본은 `conditions.baseline`), 이전 버전의 예정 실행 건은 취소된 뒤 켜져 있으면 다음 회차를 다시 잡습니다. 이미 차량에 보낸 건은 취소 요청만 남깁니다.
- 같은 `commandRef`(`baseline:<기준점 ID>:<방문 ID>`)는 처음 결과(200)를 재생합니다. 트랙 A는 `2xx`를 "받았다"로 보고 배달을 끝내며, `4xx`는 답한 것으로 보고 다시 보내지 않습니다. 🚧 타이어·기타 항목은 1차 범위 밖이라 400.
- 호출 신원은 "트랙 A 승인 등록"과 같습니다.

## 트랙 A로 보내는 반응

제안에서 나온 루틴(`source: proposal`)에 일어난 일을 트랙 A 초안 `context-routine-reaction` 0.1의 `POST /api/v1/context/routine-reactions`로 보냅니다(트랙 A 요청 B4, 2026-11-10). 트랙 A는 이것으로 다음 제안을 조정하고 루틴은 바꾸지 않습니다. 직접 등록한 루틴은 트랙 A가 모르므로 보내지 않습니다.

| 이쪽에서 일어난 일 | `reaction` |
| --- | --- |
| 사용자가 루틴 삭제 / 끔 / 다시 켬 | `routine_deleted` / `routine_disabled` / `routine_enabled` |
| 다음 회차 건너뛰기, 예정 단계의 취소, 차량에 보낸 뒤 사용자 취소가 차량 보고(`cancelled`)로 확정됨 | `execution_skipped` |
| 알림 연기 | `alert_snoozed` |
| 길안내 종료 보고 | `execution_succeeded` |
| 차량 실패 보고 또는 알림 전달 못 함 | `execution_failed` |
| 요청 뒤 보고 없음 / 예정 시각 뒤 만료(전달된 알림을 사용자가 손대지 않은 경우 포함) | `execution_unconfirmed` / `execution_expired` |

- 루틴 변경·삭제·끔으로 자동 취소된 실행 건은 보내지 않습니다. 루틴 쪽 반응 하나로 충분합니다.
- 상태를 바꾼 트랜잭션에서 outbox에 넣고, automation-worker가 사이클마다 보냅니다. 본문은 그 초안의 `reactionRequest` 필드만(`eventId`는 outbox 사건 ID, `occurredAt`은 전이 시각). 답이 없으면 다시 보내고 `4xx`는 답한 것으로 둡니다. 워커 설정은 `CONTEXT_API_URL`이고, 없으면 "소비자 없음"으로 기록만 남깁니다.
- 🚧 호출 신원은 서버 사이 인증 결정 대기. 지금은 헤더 없이 보내며, 트랙 A가 검증된 신원의 `userId`를 소유자로 쓰므로 개발 신원에서만 맞습니다.

## 변경·동시성·시간

| 항목 | 결정 내용 |
| --- | --- |
| 식별·연관 관계 | 루틴 `id`(서버 UUID)와 버전 `version`. `x-request-id`는 추적용이고 `commandRef`와 다릅니다 |
| 상태 소유권·전이 | automation만 바꿉니다. `active` ↔ `inactive`, 삭제는 `deleted` 표시. 버전은 불변이고 수정은 새 버전 |
| 버전·충돌 | `seenVersion` ≠ 현재 버전이면 409(`CONFLICT`). 이름만 바꾸면 버전은 그대로 |
| 중복 요청·재전달 | `commandRef`로 사용자 범위 중복 방지. 영수증은 상태 변경과 같은 트랜잭션에 저장. 재생 응답은 처음과 같은 상태 코드·본문 |
| 시각·유효기간 | 예정 시각은 주입한 시계로 계산. 서머타임으로 없는 시각은 뒤 순간. 실행 건 만료(예정 +3시간 또는 다음 예정) 등 실행 정책은 트랙 B DB 설계 참조 |
| 취소·응답 불명 | 응답 유실 시 같은 `commandRef`로 재요청하면 처음 결과를 받습니다. 이미 차량에 요청한 실행 건은 수정·끄기·삭제가 바로 취소하지 않고 취소 요청만 남깁니다 |

## 오류와 의존성

공통 기술 오류(`platform-http@1.0.0`)만 씁니다. 업무 오류 코드는 추가하지 않습니다.

| 상황 | 응답 | 소비자 행동 |
| --- | --- | --- |
| 모양 오류, 일정·장소·동작 내용 오류, 잘못된 id | 400 `INVALID_REQUEST` | 입력 수정 |
| 인증 없음 | 401 `UNAUTHENTICATED` | 로그인 |
| 없는·삭제된·타인 루틴 | 404 `NOT_FOUND` | 목록 재조회 |
| `seenVersion` 불일치, 같은 제안 재승인, 꺼진 루틴 건너뛰기, 같은 키 다른 내용 | 409 `CONFLICT` | 재조회 후 다시 요청 |
| DB 미준비 | 503 `DEPENDENCY_UNAVAILABLE` | 잠시 뒤 재시도. `/ready`로 확인 |

외부 호출 없음. 다른 서비스로의 사건 전달(outbox)은 비동기이며 이 API 응답에 영향을 주지 않습니다.

## 자료·운영 책임

- 저장: `ruple_automation`(automation 소유). 표는 `routine`, `routine_version`, `execution`, `execution_event`, `command_receipt`, `outbox`.
- 개인정보: 장소 이름·주소·좌표와 반복 시각. 로그에는 요청 본문·장소를 남기지 않습니다. 🚧 보존·삭제 기간은 트랙 B 설계 값(삭제 표시 30일 뒤 완전 삭제, 기록 90일)이며 확정 전.
- 운영: `AUTOMATION_DATABASE_URL`이 있어야 저장됩니다. 없으면 개발·시험 환경에서만 메모리 저장소로 뜨고 운영은 시작을 거부합니다. DB 준비는 `/ready`에 연결.

## 검증과 등록

```bash
pnpm contract:check automation-routines
pnpm exec vitest run packages/automation/server apps/automation-api
```

- 정상·거부 예시 작성 완료. 생산자 시험은 `apps/automation-api/src/app.test.ts`(모양·상태 코드·중복 재생), 의미 시험은 `packages/automation/server/src/routines/service.test.ts`(버전·충돌·중복·건너뛰기·삭제)
- 🚧 소비자(automation-ui) 연결 전. 목업의 mock store를 이 API로 바꿀 때 같은 예시를 씀
- 🚧 트랙 A 검토(승인 등록 요청의 필드와 결과 매핑)와 프로젝트 책임자 확인 뒤 `contracts/automation/`으로 옮기고 `catalog.json` 등록
- 미정: ID 형식(공통), 루틴 이름 규칙, 상태형 조건 종류, 좌표 제공 여부, 서버 간 호출 신원(아래)

스키마 검증 통과는 계약 승인이나 업무 상태 전이의 검증을 뜻하지 않습니다. 세부 절차는 `docs/development/contract-authoring.md`를 따릅니다.
