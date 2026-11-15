# context-routine-approval-request 계약 작성 초안

- 상태: 🚧 초안, 공개 계약으로 등록되지 않음. **최종 계약은 트랙 B 소유**(`ApproveOrCreateRoutine`, `Share/track-b-db.md`)이며, 이 초안은 트랙 A가 보낼 본문의 제안이다
- 검토 버전: `0.2.0`(2026-11-13, 출근 조건에 `when` 추가: 집에서 나설 때로 승인하면 `departureLocalTime`이 `null`이고 `when`을 실음. 본문 `schema` 이름은 트랙 B 계약이 고정값으로 받으므로 그대로 둠). `0.1.1`(2026-11-12, 예시 설명 문장만 보정). 트랙 B가 자기 계약으로 옮길 때 이름·버전을 정함
- 생산자: context(트랙 A). 소비자·상태 소유: automation(트랙 B, M3)
- 작성자 / 검토자 / 계약 책임자 확인 근거: 트랙 A 담당자 작성(2026-11-05) / 🚧 트랙 B 담당자 검토 전 / 🚧 프로젝트 책임자 확인 전
- 관련: 응답 계약 초안 `context-proposal-response` 0.2.0, 기준점 사건 초안 `context-baseline-updated`, 트랙 A 문서 "트랙 B 루틴 등록 요청 A 제안안 v0.1 초안"(기대 결과·질문 Q1~Q7)

## 목적과 경계

사용자가 루틴 후보를 승인하면 트랙 A가 트랙 B에 루틴 등록을 요청하는 본문입니다. 트랙 A는 응답 기록과 같은 트랜잭션에서 이 본문을 outbox에 넣고, 반복 작업이 트랙 B REST API로 보냅니다. 트랙 B가 돌려줄 결과(`RoutineApprovalResult`)의 모양은 트랙 B가 정합니다. 트랙 A가 기대하는 결과는 위 제안 문서에 있습니다.

이 초안을 두는 이유: 트랙 A가 실제로 보내는 본문을 자동으로 검사하기 위해서입니다(`docs/governance/project-rules.md` 필수 규칙 4). 트랙 B 계약이 생기면 이 초안은 그 계약으로 바꿉니다.

## 인터페이스

| 항목 | 결정 내용 |
|---|---|
| 호출 또는 이벤트 | 트랙 A outbox → 트랙 B REST. 🚧 경로·메서드는 트랙 B가 정함 |
| 입력 | `$defs/approvalRequest`(예시 `commute-timed-approved`, `commute-leaving-home-approved`, `accumulation-history-approved`, `accumulation-user-interval`, `maintenance-engine-oil-approved`) |
| 정상 응답 | 🚧 트랙 B가 정함. 트랙 A는 성공(루틴 ID·판), 실패, 충돌, 무응답을 구분해 처리 |
| 인증·인가 | 🚧 서비스 사이 인증은 공통 결정 대기 |

## 필드 정의

| 필드 | 뜻 |
|---|---|
| `schema` | 본문 형식 이름 `ruple.context.routine-approval-request/0.1-draft` |
| `commandRef` | 중복 방지 키 `approval:<처음 응답 ID>`. 무응답 재시도와 6번 실패 뒤 재승인 때도 같은 값 |
| `requestedAt` | 사용자가 처음 승인한 시각(UTC) |
| `userId`, `vehicleId` | 서버가 확인한 사용자와 차량. 🚧 공통 ID 형식 미정. 1차는 `vehicleId`가 비어 있을 수 있음 |
| `dataMode` | `test`·`real` |
| `proposal` | 후보 ID·판, 루틴 종류, 모드, 응답 ID, 응답 종류(`approved`·`approved_modified`) |
| `place` | 장소 사본(A의 장소 ID, 이름, 주소, 좌표, POI 식별자). 장소가 없는 후보면 `null` |
| `condition` | 승인된 조건. 사용자가 고친 값을 반영한 뒤의 값. 출근(요일·출발 시각, 또는 출발 시각 `null`과 집에서 나설 때 `when: { metric: "left_place", placeId, weekdays, between }`. `when`은 트랙 B `state.when`에 그대로 옮기도록 제안한 모양 🚧 제안 P1·P2, 트랙 B 수용 전. 그때까지 트랙 A 서버 설정 `CONTEXT_COMMUTE_LEAVING`이 꺼져 있어 보내지 않음), 장주기(간격·출처·마지막 방문·다음 예상 시점), 정비(항목·지난 정비·기준·출처·다음 예상 시점) |
| `explanation` | 후보 카드에 보였던 설명 문장 |
| `includesSynthetic` | 합성 이력을 근거로 썼는지 |

트랙 A 내부 판정 값(방문 ID, km 쪽 예상일, 하루 평균 주행거리 등)은 넣지 않습니다(거부 예시 `internal-judgment-detail`). 장주기 간격의 출처는 `history`(사용자의 방문 기록) 또는 `user`(사용자가 고른 간격)만 씁니다.

민감정보: 장소 이름·주소·좌표가 들어갑니다. 트랙 B가 등록 루틴의 장소로 복사하기 위해서입니다. 로그에는 본문을 남기지 않고 `commandRef`와 결과만 남깁니다.

## 변경·동시성·시간

| 항목 | 결정 내용 |
|---|---|
| 중복 요청·재전달 | 같은 `commandRef`면 처음 결과를 돌려주길 기대(Q1). 트랙 A는 답이 없으면 1분·5분·30분·2시간·6시간 뒤 같은 본문을 다시 보냄. 6번 모두 답이 없으면 멈추고, 사용자가 같은 내용으로 다시 승인하면 같은 본문을 다시 보냄 |
| 버전·충돌 | 트랙 B가 늦게 성공을 답했는데 그사이 후보가 바뀌었으면, 트랙 A는 승인을 `conflict`로 기록하고 받은 루틴 ID를 남김 🚧(트랙 B 쪽 정리 방법 협의) |
| 시각 | 모든 시각은 UTC RFC 3339. 출발 시각만 `Asia/Seoul` 현지 시각 |

## 검증과 등록

```bash
pnpm contract:check context-routine-approval-request
```

- 정상 예시 5개는 로컬 DB에서 실제로 만든 본문(되돌린 트랜잭션): 시나리오 S1~S4(2026-11-05), 출발이 들쭉날쭉한 합성 사용자의 "집에서 나설 때" 승인(`commute-leaving-home-approved`, 2026-11-13). 거부 예시 9개(`commute-time-and-leaving`: 시각과 `when`을 함께 보냄)
- 생산자 시험: `packages/context/server/src/outbox/approval-flow.db.test.ts`가 outbox에 들어간 본문을 이 스키마와 대조
- 🚧 트랙 B 검토 후 트랙 B 계약으로 옮김. 이 초안은 그때 지움

스키마 검증 통과는 계약 승인이나 업무 상태 전이의 검증을 뜻하지 않습니다. 세부 절차는 `docs/development/contract-authoring.md`를 따릅니다.
