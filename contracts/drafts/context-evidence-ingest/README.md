# context-evidence-ingest 계약 작성 초안

- 상태: 🚧 초안, 공개 계약으로 등록되지 않음
- 검토 버전: `0.2.0`(2026-11-09, 최근 목적지·내비 의도·차량 상태·구역 목록 추가). 첫 공개 버전은 검토 후 결정
- 생산자·상태 소유 서비스: context-api(트랙 A, M1). 근거는 `ruple_context`의 `evidence`와 상세 표(`place_list_item`, `visit_observation`)가 정본
- 소비 서비스·화면: 이 계약의 호출자는 차량 앱(Pleos SDK를 부르는 쪽)입니다. 🚧 차량 앱의 수집 코드를 누가 만들지는 미정
- 작성자 / 검토자 / 계약 책임자 확인 근거: 트랙 A 담당자 작성(2026-11-04) / 🚧 차량 앱 수집 담당 검토 전 / 🚧 프로젝트 책임자 확인 전
- 관련 흐름·요구사항: `contracts/flows/commute-routine.md` 1단계("등록 회사 정보, 평일 아침 이동 관측" → "정규화된 상황 근거"), `Share/db/rules.md`(근거 상태·시각·같은 값 규칙, MR 브랜치 `docs/share-pleos-sdk`), `Share/raw/emulator-2026-11-02/`(SDK 실측)

## 목적과 경계

차량 앱이 Pleos SDK에서 받은 값을 서버에 근거로 남기는 경계입니다. 구역 목록 조회 `GET /api/v1/context/geofences?dataOrigin=…`(`$defs/geofenceList`)도 여기서 다룹니다. 등록 장소를 앞에 두고 최대 20개입니다 🚧(SDK 한도 미확인).

| `kind` | SDK | 쓰임 |
|---|---|---|
| `bookmark_list` | NaviHelper 즐겨찾기 목록 | 등록된 집·회사 |
| `geofence_transition` | FusedLocation 근접 알림 `onTransition` | 집·회사 구역 들어옴·나감, 출발 시각 |
| `recent_destination_list` | NaviHelper 최근 목적지 | 장소 후보. 방문 근거로 쓰지 않음 |
| `destination_intent` | NaviHelper 경로 시작·취소, 목적지 읽기 | 어디로 가려 했는지. 도착했다는 뜻이 아님 |
| `vehicle_state` | Vehicle 값 | 주행거리, 배터리 등. 값이 바뀔 때만 새 행 |

차량 앱은 SDK 값을 해석하지 않고 그대로 보냅니다. 값 있음과 확인된 부재의 구분, 장소 묶기, 방문 기록은 서버가 `Share/db/rules.md`에 따라 합니다. 한 곳에서만 판정해야 차량 앱과 서버의 해석이 갈리지 않기 때문입니다.

이 계약에 넣지 않은 것:

- 합성 이력(`synthetic_seed`). 서버의 시험용 적재 도구로만 넣고 이 경로로는 받지 않음
- 구역 등록 결과(`onRegistered`) 보고 🚧 알림 ID는 근접 알림과 함께 오므로 1차에 두지 않음
- 길안내 도착(에뮬레이터에서 재현 불가), 위치 궤적, 예상 계산 결과 🚧 후속 부버전

## 인터페이스

| 항목 | 결정 내용 |
|---|---|
| 호출 또는 이벤트 | 요청·응답. `POST /api/v1/context/evidence`. 요청 하나에 근거 하나. 🚧 경로와 묶어 보내기는 검토 후 확정 |
| 입력·정상 출력 | 요청은 `$defs/bookmarkListRequest`·`$defs/geofenceTransitionRequest`(`kind`로 구분), 결과는 `$defs/ingestResult` |
| 정상 응답 코드·접수 의미 | `200`. 근거가 저장되었다는 뜻. 판정(패턴·후보 만들기)이 끝났다는 뜻이 아님 |
| 인증·인가 | 서버가 검증한 신원(`platform-http` `principal`)을 씀. 사용자·기기·차량 값은 본문으로 받지 않고 `principal.userId`·`deviceId`·`vehicleId`를 씀 |
| 사용자·기기·차량 맥락 | 사용자 필수, 기기·차량은 신원에 있으면 기록 |
| 조회·빈 결과·페이지 | 해당 없음 |

## 필드 정의

공통

| 필드 | 뜻 |
|---|---|
| `eventId` | 중복 방지 키(UUID). 차량 앱이 근거 하나마다 만들고, 응답을 못 받아 다시 보낼 때는 같은 값을 씀 |
| `kind` | 근거 종류 |
| `dataOrigin` | `emulator_live` 에뮬레이터, `vehicle_live` 실제 차량. 서버가 이 값으로 `data_mode`를 정함(`emulator_live`→`test`). 차량 앱은 `dataMode`를 보내지 않음 |
| `deviceReceivedAt` | 차량 앱이 SDK에서 값을 받은 시각(UTC) |

즐겨찾기 목록(`bookmark_list`)

| 필드 | 뜻 |
|---|---|
| `firstSinceAppStart` | 차량 앱이 시작한 뒤 처음 받은 목록인지. `true`면 직전과 같아도 새 근거로 남김(`rules.md` "같은 값이 다시 올 때") |
| `outcome` | `received` 목록을 받음(빈 목록 포함), `unsupported` 미지원 응답, `fetch_failed` 그 밖의 실패 |
| `items` | `received`일 때만. SDK 항목 그대로(분류·이름·주소·좌표·장소 식별자). 비어 있으면 SDK처럼 빈 문자열과 0. 표시용 좌표(`displayLatitude` 등)는 보내지 않음 |
| `errorDetail` | 실패·미지원일 때만. SDK 오류 원문 |

근접 알림(`geofence_transition`)

| 필드 | 뜻 |
|---|---|
| `geofenceId` | 서버가 발급한 구역 ID. 차량 앱은 구역을 등록할 때 이 ID와 SDK 알림 ID를 짝지어 둠 |
| `alertId` | SDK가 준 알림 ID. 추적용 |
| `transition` | `ENTER`, `EXIT`(SDK 값 그대로) |
| `observedAt` | 알림을 받을 때 차량 앱이 가진 마지막 위치의 측정 시각. SDK 알림에 시각이 없어서 씀(`rules.md` "시각 다루기"). 위치가 아직 없으면 빼고 보냄 |

결과

| 필드 | 뜻 |
|---|---|
| `eventId`, `evidenceId` | 보낸 키와 저장된 근거 ID. `unchanged`면 직전 근거의 ID |
| `status` | 서버가 정한 근거 상태: `present`, `confirmed_absent`(빈 목록, 또는 모든 항목이 빈 값), `fetch_failed`, `unsupported` |
| `result` | `created` 새로 저장, `unchanged` 직전 목록과 같아 마지막 확인 시각만 바꿈 |
| `receivedAt` | 서버가 받은 시각(주입 시계, UTC) |

민감정보: 즐겨찾기의 이름·주소·좌표는 개인 위치 정보입니다. 1차 개발·시험에서는 합성 장소와 공개 장소 좌표만 씁니다. 근접 알림의 마지막 위치 좌표는 보내지 않습니다.

## 변경·동시성·시간

| 항목 | 결정 내용 |
|---|---|
| 식별·연관 관계 | `eventId`는 중복 방지용이며 요청 추적용 `x-request-id`와 구분. 근접 알림은 `geofenceId`로 구역·장소와 이어짐 |
| 상태 소유권·전이 | 근거는 트랙 A 소유. 저장한 근거는 고치지 않고, 같은 목록이 다시 오면 `last_confirmed_at`만 바꿈 |
| 버전·충돌 | 해당 없음. 근거는 덮어쓰지 않음 |
| 중복 요청·재전달 | 키 범위는 사용자 한 명. 같은 키·같은 내용이면 처음 결과를 돌려줌(새로 저장하지 않음). 같은 키·다른 내용이면 `409 CONFLICT`. 저장과 상세 표 기록은 한 트랜잭션. 🚧 키를 저장할 열이 `evidence`에 아직 없음(내부 함수 단계에서 추가) |
| 시각·유효기간 | 모든 시각은 UTC RFC 3339. 시간 순서는 `observedAt` → `deviceReceivedAt` → 서버 `receivedAt` 순으로 씀. 차량 앱 시계가 서버와 크게 다를 때의 처리는 🚧 미정 |
| 취소·응답 불명 | 응답을 못 받으면 같은 `eventId`로 다시 보냄. 차량 앱은 보내지 못한 근거를 쌓아 두었다가 순서대로 보냄 🚧(보관 개수·기간 미정) |

의미 규칙(스키마로 검사하지 않음):

- `geofenceId`가 이 사용자의 구역이 아니면 `404 NOT_FOUND`. 지운 구역의 알림은 늦게 올 수 있으므로 받음
- `vehicle_live`는 검증된 신원(`principal.source: verified`)일 때만 받음 🚧. 개발 신원으로 실차 자료가 섞이지 않게 하려는 규칙
- 권한 없음·위치 공유 차단은 근거가 아니라 이용 동의 문제이므로 이 경로로 보내지 않음(`rules.md`). 동의 변경 경로는 🚧 별도

## 오류와 의존성

공통 기술 오류는 `platform-http@1.0.0`의 `error` 형식을 그대로 씁니다. 업무 오류 코드는 추가하지 않습니다.

| 상황 | 응답 | 소비자의 행동 |
|---|---|---|
| 인증 없음 | `401 UNAUTHENTICATED` | 기기 연결 확인. 근거는 쌓아 둠 |
| 형식 오류, 의미 규칙 위반 | `400 INVALID_REQUEST` | 다시 보내지 않고 버림. 차량 앱 수집 코드의 오류로 기록 |
| 이 사용자의 구역이 아님 | `404 NOT_FOUND` | 구역 목록을 다시 받음 |
| 같은 키에 다른 내용 | `409 CONFLICT` | 키 만들기 오류. 새 키로 보내지 않고 기록 |
| DB 연결 실패 | `503 DEPENDENCY_UNAVAILABLE` | 같은 `eventId`로 나중에 다시 보냄 |

외부 호출이 없습니다. 판정은 이 요청 안에서 하지 않습니다(판정 실행 시점 🚧 미정).

## 자료·운영 책임

- 저장 소유: context-api의 `ruple_context`. 다른 서비스는 이 DB를 직접 읽지 않음
- 로그: 근거 종류·ID·상태만 남기고 이름·주소·좌표는 로그에 남기지 않음
- 보존·삭제: 🚧 미정. `Share/db/rules.md`의 "이용을 멈출 때"를 따름
- `usage_scope`(이용 범위) 값 목록 🚧 미정. 1차는 저장 때 `allowed`로 둠

## 검증과 등록

```bash
pnpm contract:check context-evidence-ingest
```

- 정상 예시 6개(즐겨찾기 등록됨·미등록·조회 실패, 집 구역 나감, 결과 2개)와 거부 예시 10개를 합성 자료로 작성. 미등록 예시는 11/2 실측 모양(빈 문자열과 좌표 0)을 따름
- 🚧 의미 시험: 빈 항목만 있는 목록 → `confirmed_absent`, 같은 목록 다시 받음 → `unchanged`, 앱 시작 뒤 첫 목록 → `created`, 같은 키 재전송 → 같은 결과, 같은 키·다른 내용 → 409, 남의 구역 → 404
- 🚧 생산자 시험: context-api 응답을 같은 예시와 대조(구현 후)
- 🚧 소비자 검토: 차량 앱 수집 담당
- 🚧 프로젝트 책임자 확인 근거
- 검토 후 정식 경로로 옮기고 `contracts/catalog.json`에 등록, `contracts/flows/commute-routine.md`와 연결

스키마 검증 통과는 계약 승인이나 업무 상태 전이의 검증을 뜻하지 않습니다. 세부 절차는 `docs/development/contract-authoring.md`를 따릅니다.
