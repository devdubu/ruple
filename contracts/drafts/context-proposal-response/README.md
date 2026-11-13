# context-proposal-response 계약 작성 초안

- 상태: 🚧 초안, 공개 계약으로 등록되지 않음
- 검토 버전: `0.2.2`(2026-11-13, 집에서 나설 때 선택지가 있는 확인형은 시각 없이 승인 가능. 요청·응답 모양은 같음). `0.2.1`(2026-11-12, 숨김 기간을 루틴 주기에 맞춤. 요청·응답 모양은 `0.2.0`과 같음). `0.2.0`(2026-11-05, 장주기 간격·숨김 추가). 첫 공개 버전은 검토 후 결정
- 생산자·상태 소유 서비스: context-api(트랙 A, M2). 응답 기록은 `ruple_context`의 `proposal_response`가 정본
- 소비 서비스·화면: 트랙 A의 제안 화면(웹·차량 공통 웹 화면). 🚧 트랙 B의 음성·카드 수신부(M6)가 같은 요청으로 응답을 넘길지는 B 검토 필요
- 작성자 / 검토자 / 계약 책임자 확인 근거: 트랙 A 담당자 작성(2026-11-04) / 🚧 트랙 B 담당자 검토 전 / 🚧 프로젝트 책임자 확인 전
- 관련 흐름·요구사항: `contracts/flows/commute-routine.md` 3단계("사용자 수정 또는 승인 결과")와 "후보 수정 가능 항목과 승인 결과 형식", `docs/architecture/functional-modules.md`의 `UserCommand`·`ApproveOrCreateRoutine`·`RoutineApprovalResult`, 조회 계약 초안 `context-routine-proposal`

## 목적과 경계

사용자가 루틴 후보에 답한 것을 트랙 A에 기록하는 경계입니다. 응답은 네 가지입니다.

| 응답 | 뜻 | 후보 상태 |
|---|---|---|
| `approved` | 후보 그대로 승인 | 루틴 등록이 끝나면 `approved` |
| `approved_modified` | 고쳐서 승인(출근은 출발 시각·요일, 장주기는 방문 간격) | 루틴 등록이 끝나면 `approved` |
| `rejected` | 다시 보지 않기(거절) | 바로 `rejected` |
| `postponed` | 이번엔 아니요 | 바뀌지 않음(`proposed`). 조회 목록에서 숨김. 출근 7일, 장주기는 그 간격(14~30일), 그 밖은 30일. 연속 두 번째는 그 3배 |

승인된 루틴을 저장하는 일은 트랙 B(M3)가 소유합니다. 트랙 A는 승인 응답을 기록한 뒤 M3에 등록을 요청하고(`ApproveOrCreateRoutine`, 🚧 B 소유 계약), 그 결과(`RoutineApprovalResult`)를 받아 `approval.state`와 후보 상태를 바꿉니다. 이 계약은 사용자 응답과 그 기록만 다루며 M3와 주고받는 형식은 정하지 않습니다. 트랙 A가 M3에 보낼 내용의 제안안은 별도 문서로 B에 전달합니다.

## 인터페이스

| 항목 | 결정 내용 |
|---|---|
| 호출 또는 이벤트 | 요청·응답. `POST /api/v1/context/proposals/{proposalId}/responses`. 🚧 경로는 검토 후 확정 |
| 입력·정상 출력 | 요청은 `$defs/responseRequest`(예시 `request-*`), 결과는 `$defs/responseResult`(예시 `result-*`) |
| 정상 응답 코드·접수 의미 | `200`. 응답이 기록되었다는 뜻. 승인이면 루틴 등록은 아직 끝나지 않았을 수 있음(`approval.state: pending`) |
| 인증·인가 | 서버가 검증한 신원(`platform-http` `principal`)의 후보에만 응답 가능. 사용자·기기 값은 본문으로 받지 않고 `principal.userId`·`principal.deviceId`를 씀 |
| 사용자·기기·차량 맥락 | 사용자와 응답한 기기(있으면)를 기록. 차량은 쓰지 않음 |
| 조회·빈 결과·페이지 | 해당 없음. 응답 뒤 후보 상태는 `context-routine-proposal`로 다시 조회 |

## 필드 정의

요청

| 필드 | 뜻 |
|---|---|
| `commandId` | 중복 방지 키(UUID). 화면이 응답 한 번마다 새로 만들고, 응답을 못 받아 다시 보낼 때는 같은 값을 씀 |
| `version` | 사용자가 본 후보 판. 판의 내용은 바뀌지 않으므로 이 값이 "사용자가 본 승인 내용"을 가리킴 |
| `response` | 위 네 가지 중 하나 |
| `modification` | `approved_modified`일 때만, 바꾼 항목만 보냄. 출근 후보는 `departureLocalTime`(`HH:MM`, `Asia/Seoul`)·`weekdays`(ISO 요일), 장주기 후보는 `intervalDays`(14~365일). 정비 후보는 고쳐서 승인할 수 없음 |

결과

| 필드 | 뜻 |
|---|---|
| `responseId` | 응답 기록 ID |
| `proposalId`, `version` | 응답한 후보와 판 |
| `response`, `modification` | 기록한 응답. 고치지 않았으면 `modification: null` |
| `respondedAt` | 서버가 응답을 기록한 시각(주입 시계, UTC) |
| `proposalStatus` | 기록 뒤의 후보 상태 |
| `approval` | 승인일 때 루틴 등록 처리 상태와 마지막 변경 시각. 거절·나중에는 `null` |

`approval.state`: `pending` 등록 요청 전·처리 중, `succeeded` 등록 성공, `failed` 등록 실패, `conflict` M3에서 충돌(같은 루틴이 이미 있음 등), `unknown` 요청은 보냈으나 결과를 확인하지 못함.

민감정보: 출발 시각·요일 외의 개인 정보는 받지 않습니다.

## 변경·동시성·시간

| 항목 | 결정 내용 |
|---|---|
| 식별·연관 관계 | `proposalId`(경로)+`version`(본문)이 응답 대상. `commandId`는 중복 방지용이며 요청 추적용 `x-request-id`와 구분 |
| 상태 소유권·전이 | 후보 상태는 트랙 A 소유. `proposed`인 후보에만 응답 가능. 거절은 바로 `rejected`, 승인은 M3 결과가 `succeeded`일 때만 `approved`. 이번엔 아니요는 상태를 바꾸지 않고 숨김(`2026-11-05` 결정 M7, 기간은 `2026-11-12`부터 루틴 주기에 맞춤) |
| 버전·충돌 | `version`이 후보의 최신 판이 아니면 `409 CONFLICT`. 후보가 `proposed`가 아니거나 처리 중인 승인(`pending`·`unknown`)이 있으면 `409 CONFLICT`. 화면은 후보를 다시 조회 |
| 중복 요청·재전달 | 키 범위는 사용자 한 명(`subject_ref`+`command_ref` 고유). 같은 키·같은 내용이면 처음 기록한 결과를 현재 `approval` 상태와 함께 다시 돌려줌(새로 기록하지 않음). 같은 키·다른 내용이면 `409 CONFLICT`. 내용 비교는 서버가 정규화한 요청의 요약값(`request_digest`)으로 함. 기록과 후보 상태 변경은 한 트랜잭션. 키 보존 기간은 🚧 미정(1차는 지우지 않음) |
| 시각·유효기간 | 모든 시각은 UTC RFC 3339. 출발 시각만 `Asia/Seoul` 현지 시각. 응답 기한은 1차에 없음 🚧 |
| 취소·응답 불명 | 응답을 못 받으면 같은 `commandId`로 다시 보냄. 기록된 응답은 취소하지 않음. 승인 뒤 바꾸려면 트랙 B의 루틴 수정으로 함 |

의미 규칙(스키마로 검사하지 않음):

- 출발 시각이 없는 확인형 후보(`mode: confirm`)는 `approved`로 승인할 수 없고 `approved_modified`로 `departureLocalTime`을 보내야 함. 어기면 `400 INVALID_REQUEST`. 단, 조건에 `leaving`(집에서 나설 때)이 있으면 `approved`로 그대로 승인할 수 있고, `weekdays`만 바꾼 `approved_modified`도 됨(2026-11-13)
- 기록 간격이 없는 장주기 묻기 카드(`condition.intervalDays: null`)도 `approved_modified`로 `intervalDays`를 보내야 함
- 후보 종류에 맞지 않는 수정 항목(장주기에 출발 시각, 출근에 간격, 정비에 무엇이든)은 `400 INVALID_REQUEST`
- `modification`의 값이 후보와 같으면 고친 것이 없으므로 `400 INVALID_REQUEST` 🚧(그대로 `approved`로 받을지 검토)

## 오류와 의존성

공통 기술 오류는 `platform-http@1.0.0`의 `error` 형식을 그대로 씁니다. 업무 오류 코드는 추가하지 않습니다. 공통 형식에는 세부 정보 칸이 없으므로 `409`를 받으면 후보를 다시 조회해 현재 판·상태를 확인합니다.

| 상황 | 응답 | 소비자의 행동 |
|---|---|---|
| 인증 없음 | `401 UNAUTHENTICATED` | 로그인·기기 연결 확인 |
| 없는 후보, 다른 사용자의 후보 | `404 NOT_FOUND` | 목록을 다시 조회 |
| 형식 오류, 의미 규칙 위반 | `400 INVALID_REQUEST` | 요청 수정 |
| 오래된 판, 이미 처리된 후보, 같은 키에 다른 내용 | `409 CONFLICT` | 후보를 다시 조회해 사용자에게 다시 보여 줌 |
| DB 연결 실패 | `503 DEPENDENCY_UNAVAILABLE` | 같은 `commandId`로 다시 보냄 |

M3 등록 요청은 응답 기록과 분리합니다. M3가 응답하지 않아도 이 요청은 `200`과 `approval.state: pending`으로 끝납니다. 등록 요청은 응답 기록과 같은 트랜잭션에서 트랙 A의 outbox에 넣고, 트랙 A 서버의 반복 작업이 M3에 보냅니다. 답이 없으면 `unknown`이 되고 1분·5분·30분·2시간·6시간 뒤 같은 키로 다시 보냅니다. 모두 답이 없으면 멈추고 `unknown`으로 남습니다. M3가 `failed`·`conflict`라고 답하면 이유를 남기고 후보는 `proposed`로 두어 다시 승인할 수 있습니다 🚧(M3 계약 확정 뒤 다시 확인).

## 자료·운영 책임

- 저장 소유: context-api의 `ruple_context`(`proposal_response`). 다른 서비스는 이 DB를 직접 읽지 않음
- 로그: 응답 종류와 ID만 남기고 고친 출발 시각·요일은 로그에 남기지 않음
- 보존·삭제: 🚧 미정. `Share/db/rules.md`의 "이용을 멈출 때"를 따름
- 사용자 피드백(`user_feedback`)으로 판정에 반영하는 일은 이 계약 범위 밖. 거절·나중에가 다음 판정에 미치는 영향은 🚧 미정

## 검증과 등록

```bash
pnpm contract:check context-proposal-response
```

- 정상 예시 6개(요청 3개, 결과 3개)와 거부 예시 8개를 합성 자료로 작성. 후보 ID는 조회 계약 초안의 합성 후보와 같음
- 🚧 의미 시험: 오래된 판 409, 같은 키 재전송 시 같은 결과, 같은 키·다른 내용 409, 확인형 후보의 시각 없는 승인 400, 거절 뒤 응답 409
- 🚧 생산자 시험: context-api 응답을 같은 예시와 대조(구현 후)
- 🚧 소비자 검토: 트랙 B 담당자
- 🚧 프로젝트 책임자 확인 근거
- 검토 후 정식 경로로 옮기고 `contracts/catalog.json`에 등록, `contracts/flows/commute-routine.md`와 연결

스키마 검증 통과는 계약 승인이나 업무 상태 전이의 검증을 뜻하지 않습니다. 세부 절차는 `docs/development/contract-authoring.md`를 따릅니다.
