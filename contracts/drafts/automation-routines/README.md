# automation-routines 계약 작성 초안

- 상태: 🚧 초안, 공개 계약으로 등록되지 않음
- 검토 버전: `0.1.0`. 첫 공개 버전은 검토 후 결정
- 생산자·상태 소유 서비스: automation-api (M3 루틴 관리, 트랙 B)
- 소비 서비스·화면: 트랙 B 화면(automation-ui, 폰·차량 프로필). 트랙 A(context-api)는 제안 승인을 기록한 뒤 `POST /routines`로 루틴 등록을 요청하고 그 결과를 `approval.state`에 반영함(아래 "트랙 A 승인 등록")
- 작성자 / 검토자 / 계약 책임자 확인 근거: 트랙 B 담당자 작성(2026-11-04) / 🚧 트랙 A 검토 전 / 🚧 프로젝트 책임자 확인 전
- 관련 흐름·요구사항: `contracts/flows/commute-routine.md` 4단계(M3 루틴 저장), `docs/architecture/functional-modules.md`의 `ApproveOrCreateRoutine`·`RoutineApprovalResult`, 트랙 A 초안 `context-proposal-response`, 트랙 B DB 설계(`Share/track-b-db.md`)

## 목적과 경계

사용자가 승인한 루틴을 저장하고 관리하는 API입니다. 제안 승인(수정 승인 포함), 직접 등록, 이름·목적지·일정 수정, 켜기·끄기, 삭제, 다음 실행 건너뛰기를 다룹니다. 루틴이 바뀌면 서버가 다음 예정 시각을 다시 잡고 응답의 `nextRunAt`으로 돌려줍니다.

제안 자체(후보·근거)는 트랙 A 소유이고 여기서는 `proposalRef`로만 참조합니다. 실행 건 상태 조회·연기·취소는 별도 계약(실행과 알림)에서 다룹니다. 차량 동작은 이 API가 시작하지 않습니다.

## 인터페이스

| 항목 | 결정 내용 |
| --- | --- |
| 호출 또는 이벤트 | HTTP, `/api/v1/routines` 아래. `GET /routines`, `GET /routines/{id}`, `POST /routines`, `PATCH /routines/{id}`, `POST /routines/{id}/toggle`, `POST /routines/{id}/delete`, `POST /routines/{id}/skip-next` |
| 입력·정상 출력 | 입력 `createRoutine`·`updateRoutine`·`toggleRoutine`·`deleteRoutine`·`skipNext`, 출력 `routine`·`routineList`·`deleted`. 예시 `create-from-proposal`, `routine-active` 등 |
| 정상 응답 코드·접수 의미 | 생성 201, 그 외 200. 응답은 "저장됨"을 뜻합니다. 차량 전달·실행은 뜻하지 않습니다 |
| 인증·인가 | 공통 가드가 확인한 신원의 `userId`를 소유자로 씁니다. 다른 사용자의 루틴은 404. 클라이언트 신원 헤더는 쓰지 않습니다 |
| 사용자·기기·차량 맥락 | 신원의 `deviceId`는 명령 영수증에, `vehicleId`는 루틴·실행 건에 기록. 🚧 ID 형식은 공통 계약 미정, 문자열로 보관 |
| 조회·빈 결과·페이지 | 목록은 삭제 제외 전체. 사용자당 루틴 수가 작아 페이지 없음. 빈 목록은 `{ "items": [] }`. 삭제·타인 소유는 404 |

## 필드 정의

스키마 `$defs` 참조. 요점만 적습니다.

- `commandRef`: 명령 중복 방지 키. 사용자 범위에서 고유. 같은 키·같은 내용은 처음 응답 재생, 같은 키·다른 내용은 409.
- `seenVersion`: 사용자가 보고 있던 버전 번호. 수정·켜기끄기·삭제에 필수. 현재 버전과 다르면 409이고 클라이언트는 재조회합니다.
- `target`: 이동형은 장소(`poiId`·`name`·`address`, 선택 `category`·좌표), 상태형은 `{ subject }`. 승인 시 복사해 저장하므로 트랙 A 장소가 바뀌어도 루틴은 승인한 그대로입니다. 🚧 좌표는 내비가 주면 채움.
- `schedule`: `weekly`(ISO 요일 1=월~7=일·시각·시간대. 트랙 A 제안 계약과 같은 표기), `interval`(`every.months|days`·기준 날짜·시각·시간대), `once`(시각), `state`(차량 상태 조건 🚧). 시각은 `tz`의 벽시계이고 서버가 UTC로 바꿉니다.
- `action`: `navigate`(길안내, 이동형만) 또는 `notify`(알림, 선택 `message`).
- `name`: 1~60자. 비우면 서버가 "{장소명}까지 길안내"를 만듭니다. 🚧 이름 규칙은 미정.
- `nextRunAt`: 다음 예정 시각(UTC). 꺼져 있거나 남은 회차가 없으면 null. 예정이지 실행 보장이 아닙니다.
- 응답 시각은 모두 UTC RFC 3339(`Z`). 현지 오프셋 표기는 거부(예시 `routine-with-local-offset-time`).

## 트랙 A 승인 등록

트랙 A가 `context-proposal-response`로 승인(`approved`·`approved_modified`)을 기록한 뒤, 같은 `POST /routines`로 루틴 등록을 요청합니다. 별도 요청 모양을 두지 않습니다. 트랙 A 쪽 상태 이름은 그 초안의 `approval.state`입니다.

요청에 트랙 A가 채우는 것:

| 필드 | 값 |
| --- | --- |
| `commandRef` | 응답 기록의 `commandId`를 그대로. 결과를 못 받아 다시 보내면 같은 값이라 처음 결과를 재생 |
| `source`, `proposalRef`, `proposalVersion` | `proposal`, 제안 ID, 사용자가 본 제안 버전 |
| `kind`, `target` | `movement`와 장소. 제안 조회 응답에는 좌표·주소가 없으므로 트랙 A가 자기 `place` 표에서 `poiId`·`name`·`address`·좌표를 채움 |
| `schedule` | `weekly`. 요일은 제안의 `condition.weekdays`(ISO 1~7) 그대로, 시각은 `departureLocalTime`, `tz`는 `condition.timeZone`. 고쳐서 승인했으면 `modification` 값으로 바꿔서 |
| `action` | `{ "type": "navigate" }` |
| `approvedFrom` | `phone` 또는 `car`. 응답한 기기의 종류(신원의 deviceKind) |
| `userEdited` | `approved_modified`이면 `true` |

결과 매핑(`RoutineApprovalResult`):

| 이 API 응답 | `approval.state` | 트랙 A가 기록하는 것 |
| --- | --- | --- |
| 201 `routine` | `succeeded` | `approved_routine_ref` = `id`, `approved_routine_version` = `version`(정수). 제안 상태 `approved` |
| 409 `CONFLICT`(같은 제안 재승인) | `conflict` | 제안을 다시 조회해 상태 확인. 이미 등록된 루틴이 있으면 `GET /routines`에서 `proposalRef`로 찾음 |
| 400 `INVALID_REQUEST` | `failed` | 요청 수정 뒤 새 `commandRef`로 |
| 응답 없음·5xx·503 | `unknown` | 같은 `commandRef`로 재시도 |

🚧 호출 신원: 트랙 A 서버가 이 API를 부를 때 사용자 토큰을 그대로 전달할지, 서비스 신원과 본문 `subjectRef`를 쓸지 미정. 지금 구현은 토큰의 `principal.userId`만 소유자로 쓰므로 전자만 동작합니다. 공통 검증기(platform-server) 쪽과 함께 정합니다.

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
