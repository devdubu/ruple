# interaction-dispatch 계약 작성 초안

- 상태: 🚧 초안, 공개 계약으로 등록되지 않음
- 검토 버전: `0.2.0`(2026-11-12, 차량 작업에 `cancelRequestedAt` 추가). 이전 `0.1.0`(2026-11-09). 첫 공개 버전은 검토 후 결정
- 생산자·상태 소유 서비스: interaction-api(M5 차량 동작 연계, M6 전달, 트랙 B). 차량 작업·보고·표시 요청·전달은 `ruple_interaction`이 정본
- 소비 서비스·화면: automation(M4)이 요청을 보내고 보고를 받음. 차량 화면(차량 앱 대역)과 폰·차량 화면이 조회·보고
- 작성자 / 검토자 / 계약 책임자 확인 근거: 트랙 B 담당자 작성(2026-11-09) / 🚧 프로젝트 책임자 확인 전
- 관련 흐름·요구사항: `contracts/flows/commute-routine.md` 6·7단계, `docs/architecture/functional-modules.md`의 `VehicleActionRequest`·`VehicleActionReport`·`PresentationRequest`·`DeliveryReceipt`, 트랙 B DB 설계(`Share/track-b-db.md`), 초안 `automation-executions`의 "interaction의 보고 수신"

## 목적과 경계

M4가 판정한 실행 건을 차량과 화면에 전하고, 차량·화면의 결과를 M4에 돌려주는 통로입니다. 실행 건 상태는 M4만 바꿉니다. 여기서는 전달했다는 사실과 보고만 기록합니다. 전달됨은 차량이 길안내를 시작했다·사용자가 봤다는 뜻이 아닙니다.

1차 범위: 길안내 차량 작업(`navigate`)과 알림 표시 요청(`reminder`). 제안 카드 전달(M2), 음성, 푸시는 범위 밖입니다. 🚧 실제 차량 앱(Pleos SDK)이 아니라 웹 차량 화면이 차량 앱 대역으로 조회·보고합니다.

## 인터페이스

| 항목 | 결정 내용 |
|---|---|
| 호출 또는 이벤트 | automation outbox → REST: `POST /api/v1/vehicle-actions`, `POST /api/v1/presentations`, `POST /api/v1/vehicle-actions/cancel-requests`. 화면 → REST: `GET /api/v1/vehicle-actions`(차량), `POST /api/v1/vehicle-actions/{id}/reports`(차량), `GET /api/v1/presentations?device=phone\|car`(기기). 반대 방향(interaction outbox → automation)은 `automation-executions`의 `POST /executions/{id}/reports` |
| 입력·정상 출력 | `vehicleActionRequest`·`presentationRequest`·`cancelRequest` → `vehicleActionReceipt`·`presentationReceipt`·`cancelResult`. `GET /vehicle-actions` → `vehicleActionList`, `vehicleReport` → `vehicleAction`, `GET /presentations` → `presentationList`. 예시 `vehicle-action-request`, `vehicle-action-list-sent`, `vehicle-report-in-progress`, `presentation-list-delivered` 등 |
| 정상 응답 코드·접수 의미 | 요청 저장 201(같은 사건 200). 보고 반영 201(같은 보고 200). 취소 요청은 차량이 가져가기 전이면 200 `cancelled`, 가져간 뒤면 202 `forwarded`(접수일 뿐 취소 아님. 작업에 `cancelRequestedAt`을 적고 차량 화면의 `cancelled` 보고로 확정). 조회 200 |
| 인증·인가 | 화면 호출은 공통 가드가 확인한 신원의 `userId`·`deviceId`·`vehicleId`를 씀. 차량 조회·보고는 신원의 차량과 작업의 차량이 같아야 함. 🚧 서버 사이(M4→M5) 신원은 공통 결정 대기. 개발 신원으로 오면 본문 `subjectRef`를 소유자로 씀 |
| 사용자·기기·차량 맥락 | 차량 작업은 `vehicleRef`로, 알림은 `subjectRef`와 `targetPolicy`로 대상 결정. 기기는 처음 조회할 때 `deviceId`로 등록(`device`) |
| 조회·빈 결과·페이지 | 차량 조회는 끝나지 않은 작업만(received·sent·accepted·in_progress). 알림 조회는 pending·delivered 중 만료 전만. 빈 목록 `{ "items": [] }`. 페이지 없음(사용자당 수가 작음) |

## 필드 정의

- 봉투(`eventId`·`eventType`·`occurredAt`·`executionId`): automation outbox 한 줄. `eventId`가 재전달 중복 방지 키이고, 차량 작업은 `vehicleActionRef`, 표시 요청은 `presentationRef`가 자원 ID입니다. 같은 ID가 다시 오면 저장하지 않고 처음 결과(200)를 돌려줍니다.
- `vehicleActionRequest`: 실행 건·루틴 버전·시도 번호·예정·만료 시각·목적지 사본·루틴 이름. 차량 화면이 그대로 보여줍니다. `action.type`은 1차 `navigate`뿐.
- `presentationRequest`: 알림 문구(`message`, 없으면 루틴 이름), 대상 정책. `vehicleRef`는 없을 수 있음.
- `vehicleReport`: `reportRef`(화면이 만드는 UUID), 단계(`accepted`·`in_progress`·`succeeded`·`failed`·`cancelled`), SDK 이벤트, 실패 이유, 차량 쪽 시각. 도착 이벤트도 방문 완료로 쓰지 않습니다.
- `vehicleAction.status`: `received` M4가 보낸 것을 받음 → `sent` 차량이 가져감 → `accepted` → `in_progress` → `succeeded`·`failed`·`cancelled`. 앞으로만 갑니다.
- `vehicleAction.cancelRequestedAt`: 차량이 가져간 뒤 취소 요청이 온 시각. 상태는 그대로이고 작업은 열린 목록에 남습니다. 차량 화면은 이 값이 있으면 `cancelled` 보고(`sdkEvent` `route_cancelled`)를 올리고, 그 보고가 M4에 닿아야 실행 건이 취소됩니다. 같은 취소 요청이 다시 와도 처음 시각을 지킵니다.
- `presentation.status`: `pending` → `delivered`(첫 기기 화면이 가져감). 만료는 조회에서 뺍니다.
- 시각은 모두 UTC RFC 3339.

## 변경·동시성·시간

| 항목 | 결정 내용 |
|---|---|
| 식별·연관 관계 | `executionRef`가 M4 실행 건. `vehicleActionRef`·`presentationRef`는 M4가 만든 자원 ID. `eventId`·`reportRef`는 중복 방지용이고 추적 `x-request-id`와 구분 |
| 상태 소유권·전이 | 차량 작업·표시 요청의 상태는 interaction 소유. 실행 건 상태는 M4 소유이며 interaction의 보고로만 바뀜 |
| 버전·충돌 | 보고 순서가 어긋나면(시작 전에 종료, 끝난 뒤 보고) 409이고 저장하지 않음. 화면은 작업을 다시 조회 |
| 중복 요청·재전달 | M4 사건은 `vehicleActionRef`·`presentationRef`(및 실행 건+시도)로, 보고는 `reportRef`로 한 번만 반영. 전달 기록은 기기마다 하나 |
| 시각·유효기간 | 차량 작업 `expiresAt`과 알림 `expiresAt`은 M4가 정함. interaction은 만료 판정을 하지 않고 M4가 만료시킴(알림 조회에서만 만료 건 제외) |
| 취소·응답 불명 | 취소 요청은 차량이 가져가기 전이면 interaction이 취소하고 M4에 `cancelled` 보고. 가져간 뒤면 202로 접수하고 작업에 `cancelRequestedAt`을 적음. 차량 화면이 다음 조회(🚧 1차는 15초 주기)에서 보고 `cancelled`를 보고하면 확정. 차량이 끝내 응답하지 않으면 M4가 만료시킴. 🚧 실제 차량 앱(Pleos SDK)이 안내를 멈추는 길은 M5 차량 계약에서 |

## 오류와 의존성

| 상황 | 응답 | 호출자 처리 |
|---|---|---|
| 본문 모양·값 오류, 차량 없는 신원의 차량 조회, 기기 없는 신원의 알림 조회 | `400 INVALID_REQUEST` | 본문 수정. M4는 답한 것으로 보고 재전송하지 않음 |
| 다른 사용자·차량의 작업, 취소 대상 없음 | `404 NOT_FOUND` | 재조회 |
| 순서가 어긋난 보고 | `409 CONFLICT` | 작업 재조회 |
| DB 연결 실패 | `503 DEPENDENCY_UNAVAILABLE` | M4는 답 없음으로 보고 다음 사이클에 재전송 |

보고의 M4 전달은 interaction outbox가 맡습니다(답 없으면 재시도, 4xx는 답한 것으로 종료). 🚧 1차는 interaction-api 프로세스 안 타이머(기본 15초, `AUTOMATION_API_URL`이 있을 때만).

## 자료·운영 책임

- 저장 소유: `ruple_interaction`의 `vehicle_action`·`vehicle_action_report`·`presentation_request`·`device`·`delivery`·`outbox`. 목적지 이름·주소·좌표 사본이 들어가므로 로그에는 ID와 상태만 남깁니다.
- 보존·삭제: 🚧 트랙 B DB 설계의 90일 규칙을 따를 예정, 삭제 작업 미구현.
- 설정: `INTERACTION_DATABASE_URL`(없으면 개발·시험에서 메모리 저장소), `AUTOMATION_API_URL`(없으면 outbox가 쌓이기만 함). automation-worker 쪽은 `INTERACTION_API_URL`(트랙 A 반응은 `CONTEXT_API_URL`).

## 검증과 등록

```bash
pnpm contract:check interaction-dispatch
```

- 정상 예시 8개·거부 예시 6개를 합성 자료로 작성. 생산자 시험: `packages/interaction/server/src/service.test.ts`, `apps/interaction-api/src/app.test.ts`. automation 쪽 발행 본문은 `packages/automation/server/src/outbox/publish.test.ts`
- 🚧 실제 차량 앱(Pleos SDK) 연동 전까지는 웹 차량 화면이 대역
- 🚧 프로젝트 책임자 확인 근거
- 검토 후 정식 경로로 옮기고 `contracts/catalog.json`에 등록

스키마 검증 통과는 계약 승인이나 업무 상태 전이의 검증을 뜻하지 않습니다. 세부 절차는 `docs/development/contract-authoring.md`를 따릅니다.
