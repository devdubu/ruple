# context-evidence-context 계약 작성 초안

- 상태: 🚧 초안, 공개 계약으로 등록되지 않음. 트랙 A 구현 있음(트랙 B 검토 전)
- 검토 버전: `0.1.0`. 첫 공개 버전은 검토 후 결정
- 생산자·상태 소유 서비스: context(트랙 A, M1). 근거와 방문 판정은 `ruple_context`가 정본
- 소비 서비스·화면: automation(트랙 B, M4)
- 작성자 / 검토자 / 계약 책임자 확인 근거: 트랙 A 담당자 작성(2026-11-05, 결정 E1~E4) / 🚧 트랙 B 담당자 검토 전 / 🚧 프로젝트 책임자 확인 전
- 관련 흐름·요구사항: `docs/architecture/functional-modules.md`의 근거 묶음 `EvidenceContext`(M1 → M2·M4), `Share/track-b-db.md` "주고받는 것"(B → A 근거 조회)과 "정할 것" 3번(알림형 루틴의 다음 시작점 = 마지막 방문)

## 목적과 경계

트랙 B가 루틴을 준비하거나 실행 조건을 판정하기 전에 "이 장소에 대해 지금 아는 사실"을 트랙 A에 묻는 경계입니다. 1차는 장소 하나에 대해 두 가지만 답합니다(E1).

| 사실 | 무엇 | 쓰는 곳(예) |
|---|---|---|
| `registration` | 그 장소가 내비 즐겨찾기에 있는지 | 등록 장소를 사용자가 지웠는지 확인 |
| `lastVisit` | 트랙 A가 판정한 마지막 방문 | 알림형 루틴의 "마지막 방문" 표시와 다음 시작점 |

사실마다 상태를 구분해 돌려줍니다. 값이 없다는 것과 모른다는 것을 같은 값으로 바꾸지 않습니다(`contract-authoring.md` "값·부재"). 판정 방식, 근거 원본, 트랙 A의 DB 구조는 이 계약에 고정하지 않습니다. 주행거리 등 차량 값은 1차에 넣지 않습니다(트랙 B가 쓸 곳이 없음).

## 인터페이스

| 항목 | 결정 내용 |
|---|---|
| 호출 또는 이벤트 | 요청·응답. 트랙 B 서버 → 트랙 A. `GET /api/v1/context/evidence-context?placeId=…`. 서비스 사이 인증이 정해질 때까지 다른 사용자를 묻는 `userId`는 개발 신원에서만 받음 |
| 입력·정상 출력 | 응답은 `$defs/evidenceContext`(예시 `registered-place-fresh`, `registered-place-stale-list`, `unregistered-place-no-list`, `intended-place-never-visited`) |
| 정상 응답 코드·접수 의미 | `200`. `asOf` 시점에 트랙 A가 아는 사실 |
| 인증·인가 | 🚧 서비스 사이 인증은 공통 결정 대기(E4). 트랙 A는 `userId`의 장소인지 확인하고, 아니면 없는 장소와 같게 `404` |
| 사용자·기기·차량 맥락 | 사용자와 장소만. 차량별 구분 없음 |
| 조회·빈 결과·페이지 | 장소 하나만. 여러 장소를 한 번에 묻는 형식은 🚧(필요하면 부버전) |

## 필드 정의

| 필드 | 뜻 |
|---|---|
| `asOf` | 응답을 만든 시각(서버 주입 시계, UTC). "오래됨" 판단의 기준 |
| `dataMode` | `test`·`real` |
| `placeId` | 트랙 A의 장소 ID. 등록 요청 때 보낸 장소 사본의 `placeId` |
| `facts.*.status` | `present` 값 있음, `confirmed_absent` 확인된 부재, `fetch_failed` 조회 실패, `stale` 오래됨, `unsupported` 미지원 |
| `facts.*.basis`, `source` | 근거의 성격과 출처. 등록은 `registered`·`navihelper`, 방문은 `observed`·`fused_location` |
| `facts.*.observedAt`, `receivedAt`, `lastConfirmedAt` | SDK 측정 시각, 트랙 A가 받은 시각, 같은 값을 마지막으로 다시 받은 시각. 없으면 `null` |
| `facts.*.evidenceRefs` | 근거 행 ID. 화면·감사용이며 트랙 B가 해석하지 않음 |
| `registration.value` | 마지막으로 받은 즐겨찾기 목록이 말한 내용: 들어 있는지, 슬롯(`HOME`·`OFFICE`·`EV_CHARGING_STATION`·`DEFAULT`) |
| `lastVisit.value` | 방문 ID, 도착·출발 시각, 강도(`certain` 내비 안내 뒤 구역 들어옴, `observed` 구역 들어옴만) |

상태를 정하는 규칙:

| 사실 | `present` | `confirmed_absent` | `stale` | `fetch_failed` | `unsupported` |
|---|---|---|---|---|---|
| `registration` | 최근 목록에 있음 | 최근 목록에 없음(빈 목록 포함) | 마지막 목록을 받은 지(또는 다시 확인한 지) 14일이 넘음. `value`는 그 목록의 내용(E2 [자체 판단] 🚧) | 목록을 받은 적이 없거나 마지막 요청이 실패함 🚧(받은 적 없음과 실패를 나눌지 검토) | SDK가 미지원이라고 알림 |
| `lastVisit` | 판정된 방문이 있음 | 알려진 방문이 없음 | 쓰지 않음(지난 사실이라 오래되지 않음) | 쓰지 않음 | 쓰지 않음 |

`lastVisit`의 한계: 근접 알림은 등록한 구역에서만 오고 SDK에는 과거 주행 이력이 없습니다. 그래서 트랙 A가 구역을 등록하기 전의 방문은 보이지 않습니다. `confirmed_absent`는 "트랙 A가 아는 방문이 없음"이지 "간 적이 없음"이 아닙니다.

민감정보: 좌표·주소는 넣지 않습니다(거부 예시 `coordinates-exposed`). 이용을 멈춘 장소와 민감 장소는 `404`로 답합니다 🚧.

## 변경·동시성·시간

| 항목 | 결정 내용 |
|---|---|
| 식별·연관 관계 | `userId`+`placeId`가 대상. 요청 추적용 `x-request-id`와 구분 |
| 상태 소유권·전이 | 조회 전용 |
| 버전·충돌 | 해당 없음. 마지막 방문이 바뀌면 승인된 루틴에는 `context-baseline-updated` 사건이 따로 감 |
| 중복 요청·재전달 | 조회라 해당 없음 |
| 시각·유효기간 | 모든 시각은 UTC RFC 3339. 응답은 `asOf` 시점의 사실이며 캐시 기간은 🚧 |
| 취소·응답 불명 | 실패하면 다시 조회. 실패를 "근거 없음"으로 해석하지 않음 |

## 오류와 의존성

공통 기술 오류는 `platform-http@1.0.0`의 `error` 형식을 씁니다.

| 상황 | 응답 | 소비자의 행동 |
|---|---|---|
| 없는 장소, 다른 사용자의 장소, 이용을 멈춘 장소 | `404 NOT_FOUND` | 루틴의 장소를 다시 확인 |
| 잘못된 ID 형식 | `400 INVALID_REQUEST` | 요청 수정 |
| DB 연결 실패 | `503 DEPENDENCY_UNAVAILABLE` | 잠시 뒤 다시 조회. 근거가 없다고 해석하지 않음 |

## 자료·운영 책임

- 저장 소유: 트랙 A `ruple_context`. 트랙 B는 이 DB를 직접 읽지 않음
- 로그: 응답 본문을 남기지 않음
- 보존·삭제: 🚧 미정. `Share/db/rules.md` "이용을 멈출 때"를 따름

## 검증과 등록

```bash
pnpm contract:check context-evidence-context
```

- 정상 예시 4개와 거부 예시 7개. 예시는 합성 시나리오 S1·S2·S3·S6의 값을 바탕으로 손으로 만듦(근거 행 ID 일부는 임의의 UUID)
- 생산자 시험: `place-facts.db.test.ts`에서 응답을 이 스키마와 대조
- 🚧 소비자 검토: 트랙 B 담당자
- 🚧 프로젝트 책임자 확인 근거

스키마 검증 통과는 계약 승인이나 업무 상태 전이의 검증을 뜻하지 않습니다. 세부 절차는 `docs/development/contract-authoring.md`를 따릅니다.
