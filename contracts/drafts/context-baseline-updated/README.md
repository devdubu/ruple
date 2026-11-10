# context-baseline-updated 계약 작성 초안

- 상태: 🚧 초안, 공개 계약으로 등록되지 않음
- 검토 버전: `0.1.0`. 첫 공개 버전은 검토 후 결정
- 생산자·상태 소유 서비스: context(트랙 A). 기준점은 `ruple_context`의 `accumulation_baseline`이 정본
- 소비 서비스·화면: automation(트랙 B, M3). 승인된 알림형 루틴의 다음 준비 시점과 "마지막 방문" 표시에 씀
- 작성자 / 검토자 / 계약 책임자 확인 근거: 트랙 A 담당자 작성(2026-11-05) / 🚧 트랙 B 담당자 검토 전 / 🚧 프로젝트 책임자 확인 전
- 관련 흐름·요구사항: 트랙 A 설계 v0.4 D6(누적형 루틴, 승인 뒤 기준점 자동 갱신)·D9(B 전달은 outbox), `Share/track-b-db.md` "정할 것" 3번(알림형 루틴의 다음 시작점 = 마지막 방문)

## 목적과 경계

장주기 방문(세차장 등)과 정비(엔진오일) 루틴은 "기준점 + 임계값"으로 다음 시점을 정합니다. 기준점은 마지막 방문입니다. 사용자가 루틴을 승인한 뒤에도 트랙 A는 방문을 계속 보고, 새 방문이 생기면 기준점을 스스로 다시 잡습니다. 이 계약은 그때 트랙 A가 트랙 B에 "기준점과 다음 예상 시점이 바뀌었다"고 알리는 사건입니다.

- 트랙 B는 `nextDueAt`을 그대로 쓰고 근거를 다시 계산하지 않습니다(`docs/governance/ownership.md`). 그 시점에 무엇을 준비할지(알림, 길안내 준비)는 트랙 B가 정합니다
- 처음 기준점은 등록 요청(트랙 B 소유 `ApproveOrCreateRoutine`)에 들어 있으므로 이 사건은 승인 뒤 변경만 다룹니다
- 방문 판정 방식, 근거 원본, 트랙 A의 DB 구조는 이 계약에 고정하지 않습니다

언제 보내나:

| 루틴 | 기준점을 다시 잡는 조건 |
|---|---|
| 방문 간격(`item: visit`) | 기준 방문 3일 뒤 이후에 같은 장소 방문이 판정됨. 3일 안 연속 방문은 한 번으로 봄 |
| 정비(`item: engine_oil`) | 같은 정비소 새 방문 + 사용자가 같은 항목("엔진오일")을 답함. 정비소 방문만으로 항목을 단정하지 않음 |

## 인터페이스

| 항목 | 결정 내용 |
|---|---|
| 호출 또는 이벤트 | 사건. 발행자 context, 구독자 automation. 트랙 A DB의 outbox에서 트랙 B의 REST API로 보냄(별도 브로커 없음). `POST /api/v1/routines/baselines`(트랙 B 계약 `automation-routines` 0.2.0) |
| 입력·정상 출력 | 본문은 `$defs/baselineUpdated`(예시 `maintenance-engine-oil-revisit`, `visit-routine-new-visit`) |
| 정상 응답 코드·접수 의미 | `200`. 트랙 A는 `2xx`를 "받았다"로 보고 배달을 끝냄. 본문은 읽지 않음 |
| 인증·인가 | 🚧 서비스 사이 신원 방식은 공통 결정 대기. `userId`의 루틴인지(`routineRef`)는 트랙 B가 확인 |
| 사용자·기기·차량 맥락 | `userId`만. 차량별 루틴 구분은 1차에 없음 |
| 조회·빈 결과·페이지 | 해당 없음(사건) |

## 필드 정의

| 필드 | 뜻 |
|---|---|
| `schema` | 본문 형식 이름. 검토 중에는 `ruple.context.baseline-updated/0.1-draft` |
| `commandRef` | 중복 방지 키. `baseline:<기준점 ID>:<새 기준 방문 ID>`. 다시 보낸 사건도 같은 값 |
| `updatedAt` | 트랙 A가 기준점을 바꾼 시각(UTC) |
| `userId` | 서버가 확인한 사용자. 🚧 공통 ID 형식 미정이라 문자열 |
| `dataMode` | `test` 시험 자료, `real` 실제 자료. 섞어 쓰지 않음 |
| `routineRef`, `routineVersion` | 트랙 B가 등록 결과로 준 루틴 ID·판 |
| `item` | `visit` 방문 간격, `engine_oil`·`tire`·`other` 정비 항목. 1차는 `visit`·`engine_oil` |
| `placeId` | 트랙 A의 장소 ID. 등록 요청 때 보낸 장소 사본과 같은 값 |
| `baselineAt` | 새 기준 방문의 도착 시각(UTC). 트랙 B의 "마지막 방문" |
| `baselineOdometerKm` | 그때 누적 주행거리(km). 방문형이거나 기록이 없으면 `null` |
| `thresholdDays`, `thresholdKm` | 임계값(일, km). 둘 중 하나 이상 있음. 정비는 둘 다(먼저 오는 쪽) |
| `thresholdSource` | `official` 공식 기준, `user` 사용자가 정한 간격, `history` 사용자의 방문 기록 |
| `nextDueAt` | 다음 예상 시점(UTC). 계산할 수 없으면 `null` |
| `reason` | 바뀐 이유. 1차는 `new_visit`뿐 |

민감정보: 장소 이름·주소·좌표는 넣지 않습니다(등록 요청 때 트랙 B가 사본을 가짐). 주행거리는 정비 시기 계산에 필요한 값만 보냅니다.

## 변경·동시성·시간

| 항목 | 결정 내용 |
|---|---|
| 식별·연관 관계 | `routineRef`+`routineVersion`이 대상 루틴. `commandRef`는 중복 방지용이며 요청 추적용 `x-request-id`와 구분 |
| 상태 소유권·전이 | 기준점은 트랙 A만 바꿈. 루틴 상태(활성·중지 등)는 트랙 B 소유이며 이 사건으로 바뀌지 않음 |
| 버전·충돌 | 같은 루틴에 사건이 여러 번 오면 `baselineAt`이 가장 늦은 것이 현재 값. 🚧 루틴 판이 바뀐 뒤 옛 판에 대한 사건이 오면 어떻게 할지 트랙 B 검토 |
| 중복 요청·재전달 | 같은 `commandRef`가 다시 오면 처음과 같게 처리해 달라는 것이 트랙 A의 전제(트랙 B 문서의 `command_ref` 규칙과 같음) |
| 시각·유효기간 | 모든 시각은 UTC RFC 3339. 사건은 늦게 도착할 수 있음(아래 재시도) |
| 취소·응답 불명 | 답이 없으면 1분·5분·30분·2시간·6시간 뒤 같은 본문으로 다시 보냄. 6번 모두 답이 없으면 멈추고 트랙 A가 실패로 기록함 🚧(멈춘 사건을 다시 보낼 운영 방법 미정) |

## 오류와 의존성

| 상황 | 트랙 A의 처리 |
|---|---|
| `2xx` | 배달 끝 |
| 시간 초과·연결 실패·`5xx` | 답 없음으로 보고 위 일정대로 다시 보냄 |
| `4xx` | 🚧 트랙 B와 정함. 지금 구현은 "답함"으로 보고 이유를 남긴 뒤 다시 보내지 않음 |

## 자료·운영 책임

- 저장 소유: 기준점은 트랙 A `ruple_context`, 루틴은 트랙 B. 서로의 DB를 직접 읽지 않음
- 로그: 본문 전체를 로그에 남기지 않고 `commandRef`와 결과만 남김
- 보존·삭제: 🚧 미정. 사용자가 이용을 멈추면 트랙 A는 사건을 더 보내지 않음

## 검증과 등록

```bash
pnpm contract:check context-baseline-updated
```

- 정상 예시 2개와 거부 예시 7개를 합성 자료로 작성. `maintenance-engine-oil-revisit`은 로컬 DB에서 시나리오 S7을 돌려 실제로 보낸 사건(2026-11-05)에서 옮김
- 생산자 시험: `packages/context/server/src/outbox/approval-flow.db.test.ts`가 보낸 본문을 이 스키마와 대조
- 🚧 소비자 검토: 트랙 B 담당자
- 🚧 프로젝트 책임자 확인 근거
- 검토 후 정식 경로로 옮기고 `contracts/catalog.json`에 등록

스키마 검증 통과는 계약 승인이나 업무 상태 전이의 검증을 뜻하지 않습니다. 세부 절차는 `docs/development/contract-authoring.md`를 따릅니다.
