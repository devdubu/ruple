# context-routine-proposal 계약 작성 초안

- 상태: 🚧 초안, 공개 계약으로 등록되지 않음
- 검토 버전: `0.4.0`(2026-11-13, 출근 확인형 조건에 선택 칸 `leaving` 추가: 집에서 나설 때 시작하는 선택지. 서버 설정 `CONTEXT_COMMUTE_LEAVING=on`일 때만 실림). `0.3.0`(2026-11-12, 목록 요청에 선택 칸 `surface` 추가, 응답 모양은 같음). `0.2.1`(2026-11-12, 출근 시각 기준 ±30분 → ±20분 설명·예시 문장 보정, 모양은 같음). `0.2.0`(2026-11-05, 장주기·정비 후보 추가). 첫 공개 버전은 검토 후 결정
- 생산자·상태 소유 서비스: context-api(트랙 A, M2). 후보 상태는 `ruple_context`의 `routine_proposal`이 정본
- 소비 서비스·화면: 트랙 A의 제안 화면(웹·차량 공통 웹 화면), 🚧 트랙 B의 제안 전달(M6 `PresentationRequest`)이 이 응답을 그대로 쓸지는 B 검토 필요
- 작성자 / 검토자 / 계약 책임자 확인 근거: 트랙 A 담당자 작성(2026-11-04, 0.2.0은 2026-11-05) / 🚧 트랙 B 담당자 검토 전 / 🚧 프로젝트 책임자 확인 전
- 관련 흐름·요구사항: `contracts/flows/commute-routine.md` 2단계(M2 출력 "출근 루틴 후보와 제안 근거"), `docs/architecture/functional-modules.md`의 `RoutineProposal`, `docs/planning/prototype-v1-scope.md` AC03

## 목적과 경계

트랙 A가 근거로 만든 루틴 후보를 화면과 다른 서비스가 조회하는 경계입니다. 후보가 무엇을 제안하는지(장소·요일·출발 시각), 무엇을 근거로 했는지(관측 일수·일치 일수·분석 구간·근거 수), 사용자가 무엇을 확인해야 하는지를 전달합니다.

조회 전용입니다. 후보에 대한 응답(승인·거절·나중에)은 별도 계약 `context-proposal-response`(🚧 초안)에서 다룹니다. 승인된 루틴의 저장은 트랙 B(M3)가 소유하며, 이 계약의 `status: approved`는 트랙 B가 등록 성공을 알린 뒤에만 나옵니다.

후보는 세 종류입니다. `routineKind`에 따라 `mode`·`condition`·`checkItems`·`basis`의 모양이 달라집니다(스키마 `commuteProposal`, `accumulationProposal`, `maintenanceProposal`).

| `routineKind` | 무엇 | `mode` |
|---|---|---|
| `commute` | 평일 출근 출발 시각 | `timed` 추정 시각 포함, `confirm` 사용자가 시각을 정함. 집에서 나선 기록이 충분하면 `confirm`에 "집에서 나설 때" 선택지(`leaving`)가 붙음 |
| `accumulation` | 몇 주~몇 달 간격으로 가는 곳(세차장 등) | `ask` 간격을 묻는 카드, `propose` 내 기록 간격으로 챙길지 묻는 제안 |
| `maintenance` | 정비 시기. 1차는 엔진오일 | `propose` 공식 기준으로 다음 시기를 챙길지 묻는 제안 |

DB의 표·열 이름, 판정 알고리즘, 근거 원본은 이 계약에 고정하지 않습니다.

## 인터페이스

| 항목 | 결정 내용 |
|---|---|
| 호출 또는 이벤트 | 요청·응답. `GET /api/v1/context/proposals`(목록, 기본은 `status=proposed`. 승인 뒤 루틴 등록을 기다리는 후보는 응답할 수 없으므로 이 목록에서 빠짐. 선택 칸 `surface=phone|car`를 주면 지금 보여 줄 만한 후보만 고름: 차량은 마지막 기어가 P가 아니면 비고(오래된 값이어도), 3분 안에 확인된 P면 3시간 안에 다녀온 곳의 후보가 먼저 옴, 기어 기록이 없거나 P가 3분 넘게 확인되지 않으면 그대로. 조회 실패 기록은 세지 않음. 휴대폰은 출근 후보를 그 출근 요일의 출발 시각 전후 60분에 뺌), `GET /api/v1/context/proposals/{proposalId}`(한 건, 최신 판). 🚧 경로는 검토 후 확정 |
| 입력·정상 출력 | 목록은 `$defs/proposalList`(예시 `list-with-timed-commute`, `empty-list`, `list-with-accumulation-propose`), 한 건은 `$defs/proposal`(예시 `confirm-commute-registered-only`, `confirm-commute-leaving-home`, `accumulation-ask-registered-place`, `maintenance-approved-engine-oil`). 목록은 "이번엔 아니요"로 숨긴 후보도 뺌 |
| 정상 응답 코드·접수 의미 | `200`. 조회 시점에 저장된 후보 상태를 돌려줌. 제안 화면에 전달·표시되었다는 뜻이 아님 |
| 인증·인가 | 서버가 검증한 신원(`platform-http` `principal.userId`)의 후보만 돌려줌. 클라이언트가 보낸 사용자 값을 쓰지 않음 |
| 사용자·기기·차량 맥락 | 사용자만 사용. 기기·차량별 필터는 1차에 없음 |
| 조회·빈 결과·페이지 | 후보가 없으면 `200`과 빈 배열(`empty-list`). 다른 사용자의 후보나 없는 ID는 `404 NOT_FOUND`로 같게 응답해 존재를 드러내지 않음. 1차는 사용자당 후보가 몇 개뿐이라 페이지를 두지 않음 🚧 |

## 필드 정의

| 필드 | 뜻 |
|---|---|
| `proposalId`, `version` | 후보 ID와 판. 내용이 바뀌면 새 판. 1차는 판 1만 씀 |
| `routineKind` | 루틴 종류. `commute`, `accumulation`, `maintenance` |
| `mode` | 위 표. 종류마다 쓸 수 있는 값이 다름 |
| `status` | `proposed`, `approved`, `rejected`, `superseded`, `withdrawn`. "나중에" 응답은 상태를 바꾸지 않음 |
| `place` | 장소 ID, 이름(없을 수 있음), 즐겨찾기 분류(등록 없이 찾았으면 `null`), 장소 분류(`home`·`maintenance` 등, 분류 전이면 `null`) |
| `condition` | 출근: ISO 요일 배열, 현지 출발 시각 `HH:MM`(`confirm`이면 `null`), 선택 칸 `leaving`(나서는 장소 ID와 시각 범위 `between`. 출발 시각이 `null`일 때만. 그대로 승인하면 그 장소를 그 범위 안에 나설 때 시작하고, 시각을 넣어 승인하면 쓰지 않음. 범위는 출발 기록의 처음·끝에 30분씩 더해 10분 단위로 넓힌 값이며 05:00~11:00 안. 🚧 트랙 B 수용 전, 제안 P1). 장주기: 기록 간격(일, 없으면 `null`), 간격 출처(`history`), 마지막 방문, 다음 예상 시점, 묻기 카드의 선택지(일). 정비: 항목, 지난 정비 시각·주행거리, 그 뒤 달린 거리, 기준(km·개월)과 출처 문구, 다음 예상 시점, 그 시점을 정한 쪽(`months`·`km`). 모두 시간대 `Asia/Seoul` |
| `checkItems` | 승인 전에 사용자가 확인하거나 정할 항목. 출근 `departure_time`·`weekdays`, 장주기 `interval_days`, 정비 `threshold` |
| `basis` | 근거 요약. 출근: 등록 여부, 관측·일치 일수, 신뢰 단계. 장주기: 등록 여부, 방문 수(3일 안 연속 방문은 한 번), 방문 간격 목록. 정비: 사용자가 답한 항목. 모두 분석 구간(UTC)과 주·보조 근거 수 |
| `explanation` | 설명 문장과 출처(`template` 규칙 문장, `ai` 모델 문장) |
| `includesSynthetic` | 합성 이력을 하나라도 근거로 썼는지. `true`면 화면에 "합성 이력 포함"을 밝힘 |
| `dataMode` | `test` 시험 자료, `real` 실제 자료 |
| `createdAt` | 후보를 만든 시각(서버 주입 시계, UTC) |

민감정보: 장소 이름은 사용자가 등록한 이름일 수 있습니다. 좌표·주소·근거 원본(방문 시각 목록)은 이 계약에 넣지 않습니다. 근거 상세를 보여 줄 화면이 필요하면 별도 조회 계약으로 다룹니다 🚧.

## 변경·동시성·시간

| 항목 | 결정 내용 |
|---|---|
| 식별·연관 관계 | `proposalId`+`version`이 후보 판을 가리킴. 요청 추적용 `x-request-id`와 구분 |
| 상태 소유권·전이 | 조회 전용이라 해당 없음. 상태는 응답 계약과 트랙 B의 승인 결과로만 바뀜 |
| 버전·충돌 | 응답할 때 본 `version`을 함께 보내 오래된 판에 대한 응답을 막음(응답 계약에서 정의) |
| 중복 요청·재전달 | 조회라 해당 없음 |
| 시각·유효기간 | 모든 시각은 UTC RFC 3339. 출발 시각만 `Asia/Seoul` 현지 시각. 후보의 만료는 1차에 없음 🚧 |
| 취소·응답 불명 | 조회라 해당 없음. 실패하면 다시 조회 |

## 오류와 의존성

공통 기술 오류는 `platform-http@1.0.0`의 `error` 형식을 그대로 씁니다. 업무 오류는 추가하지 않습니다.

| 상황 | 응답 | 소비자의 행동 |
|---|---|---|
| 인증 없음 | `401 UNAUTHENTICATED` | 로그인·기기 연결 확인 |
| 없는 ID, 다른 사용자의 후보 | `404 NOT_FOUND` | 목록을 다시 조회 |
| 잘못된 `status` 값 등 | `400 INVALID_REQUEST` | 요청 수정 |
| DB 연결 실패 | `503 DEPENDENCY_UNAVAILABLE` | 잠시 뒤 다시 조회. 후보가 없다고 해석하지 않음 |

외부 호출이 없습니다. AI 설명(`source: ai`)은 후보를 만들 때 붙이며 조회 중에 모델을 부르지 않습니다.

## 자료·운영 책임

- 저장 소유: context-api의 `ruple_context`. 다른 서비스는 이 DB를 직접 읽지 않고 이 계약으로 조회합니다
- 로그: 응답 본문(장소 이름·설명)을 로그에 남기지 않습니다
- 보존·삭제: 🚧 미정. 동의 철회 시 해당 근거를 쓴 후보를 다시 검토하는 규칙은 `Share/db/rules.md`의 "이용을 멈출 때"를 따릅니다
- 1차 구현은 판정 결과를 저장한 뒤 조회만 합니다. 판정 실행 시점(근거 수신 때, 주기 실행 등)은 🚧 미정

## 검증과 등록

```bash
pnpm contract:check context-routine-proposal
```

- 정상 예시 7개와 거부 예시 12개를 합성 자료로 작성. `confirm-commute-leaving-home`은 로컬 DB에서 출발이 들쭉날쭉한 합성 사용자를 판정해 만든 카드(2026-11-13, `commute/leaving.db.test.ts`와 같은 자료), `leaving-with-departure-time`은 시각과 `leaving`이 함께 있어 거부. 출근·장주기·정비 정상 예시는 로컬 DB의 합성 시나리오 S1~S4 판정 결과(2026-11-05)에서 옮김
- 🚧 생산자 시험: context-api 응답을 같은 예시와 대조(구현 후)
- 🚧 소비자 검토: 트랙 B 담당자
- 🚧 프로젝트 책임자 확인 근거
- 검토 후 정식 경로로 옮기고 `contracts/catalog.json`에 등록, `contracts/flows/commute-routine.md`와 연결

스키마 검증 통과는 계약 승인이나 업무 상태 전이의 검증을 뜻하지 않습니다. 세부 절차는 `docs/development/contract-authoring.md`를 따릅니다.

## 조정 제안

승인된 루틴이 실제 행동과 달라졌거나 반복해서 건너뛰면 `mode: adjust` 제안이 만들어집니다. 원래 제안과 별도의 `proposalId`를 쓰며 `adjustment`에 이유와 지금 값을 담습니다. 응답을 거절해도 지금 루틴은 바뀌지 않습니다. 승인하면 트랙 A가 트랙 B의 `PATCH /api/v1/routines/{id}`로 일정을 바꿉니다. 🚧 서비스 호출로 이 경로를 쓰는 것은 트랙 B 검토 전입니다.
