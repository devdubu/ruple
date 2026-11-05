# context-place-options 계약 작성 초안

- 상태: 🚧 초안, 공개 계약으로 등록되지 않음. 구현 없음(트랙 B 확인과 최근 목적지 수집 뒤 구현)
- 검토 버전: `0.1.0`. 첫 공개 버전은 검토 후 결정
- 생산자·상태 소유 서비스: context(트랙 A, M1). 장소와 목록 근거는 `ruple_context`가 정본
- 소비 서비스·화면: 루틴 직접 등록 화면(트랙 B 시안 `feat/track-b-mockup`의 장소 고르기). 화면이 사용자 신원으로 트랙 A에 직접 물음(E4)
- 작성자 / 검토자 / 계약 책임자 확인 근거: 트랙 A 담당자 작성(2026-11-05, 결정 M4·E3·E4) / 🚧 트랙 B 담당자 검토 전 / 🚧 프로젝트 책임자 확인 전
- 관련: `Share/track-b-db.md`(수동 등록 장소 선택지 = 즐겨찾기 + 최근 목적지), 등록 요청 초안 `context-routine-approval-request`의 장소 사본

## 목적과 경계

사용자가 루틴을 직접 등록할 때 고를 수 있는 장소 목록입니다. 폰에는 장소 검색 기능이 없어서, 고를 수 있는 장소는 내비 즐겨찾기와 최근 목적지 두 가지뿐입니다(2026-11-02 에뮬레이터 실측). 트랙 B는 고른 장소의 사본(이름·주소·좌표·POI)을 등록 루틴에 보관하므로 이 응답에 그 값을 함께 넣습니다.

장소 분류, 방문 기록, 판정 결과는 이 계약에 넣지 않습니다. 최근 목적지는 장소 목록 용도로만 쓰고 방문·제안 판정에는 쓰지 않습니다(M4).

## 인터페이스

| 항목 | 결정 내용 |
|---|---|
| 호출 또는 이벤트 | 요청·응답. 🚧 경로 예: `GET /api/v1/context/place-options` |
| 입력·정상 출력 | 응답은 `$defs/placeOptions`(예시 `bookmarks-and-recent`, `empty-bookmarks-recent-not-received`) |
| 정상 응답 코드·접수 의미 | `200`. `asOf` 시점에 마지막으로 받은 두 목록으로 만든 선택지 |
| 인증·인가 | 서버가 확인한 신원(`platform-http` `principal.userId`)의 장소만. 클라이언트가 보낸 사용자 값을 쓰지 않음 |
| 조회·빈 결과·페이지 | 선택지가 없으면 빈 배열. 왜 비었는지는 `sources`로 구분. 1차는 목록이 짧아 페이지 없음 |

## 필드 정의

| 필드 | 뜻 |
|---|---|
| `asOf` | 응답을 만든 시각(UTC) |
| `dataMode` | `test`·`real` |
| `sources.bookmarks`, `sources.recentDestinations` | 목록마다 상태와 마지막으로 받은 시각. `present` 받음, `confirmed_absent` 빈 목록, `fetch_failed` 받지 못함, `stale` 14일 넘게 다시 받지 못함(E2 [자체 판단] 🚧), `unsupported` 미지원 |
| `options[].placeId` | 트랙 A의 장소 ID |
| `options[].origin` | `bookmark` 즐겨찾기, `recent_destination` 최근 목적지. 같은 장소가 둘 다에 있으면 `bookmark` |
| `options[].registeredCategory` | 즐겨찾기 슬롯(`HOME`·`OFFICE`·`EV_CHARGING_STATION`·`DEFAULT`). 최근 목적지면 `null` |
| `options[].name`, `address`, `latitude`, `longitude`, `poiId`, `poiSubId`, `poiProvider` | SDK가 준 값. 빈 문자열은 `null`로 바꿈(실측: 빈 즐겨찾기는 빈 문자열·좌표 0으로 옴) |

순서와 거르기(E3):

- 즐겨찾기를 먼저(`HOME`, `OFFICE`, `EV_CHARGING_STATION`, `DEFAULT` 순), 다음에 최근 목적지(목록 순서)
- 같은 장소(POI 식별자가 같음)는 한 번만
- 빈 즐겨찾기 슬롯, POI 식별자가 없어 장소로 묶지 못한 항목은 뺌 🚧(좌표로 묶는 규칙 미정)
- 민감 장소(의료·종교)와 사용자가 이용을 멈춘 장소는 뺌

민감정보: 사용자가 등록한 장소 이름·주소·좌표가 들어갑니다. 본인 화면에만 보여 주고 로그에 남기지 않습니다.

## 변경·동시성·시간

| 항목 | 결정 내용 |
|---|---|
| 식별·연관 관계 | `placeId`가 장소. 요청 추적용 `x-request-id`와 구분 |
| 상태 소유권·전이 | 조회 전용 |
| 버전·충돌 | 해당 없음. 목록이 바뀌면 다음 조회부터 반영 |
| 중복 요청·재전달 | 조회라 해당 없음 |
| 시각 | 모든 시각은 UTC RFC 3339 |
| 취소·응답 불명 | 실패하면 다시 조회. 실패를 "장소 없음"으로 해석하지 않음 |

## 오류와 의존성

| 상황 | 응답 | 소비자의 행동 |
|---|---|---|
| 인증 없음 | `401 UNAUTHENTICATED` | 로그인·기기 연결 확인 |
| DB 연결 실패 | `503 DEPENDENCY_UNAVAILABLE` | 잠시 뒤 다시 조회 |

## 자료·운영 책임

- 저장 소유: 트랙 A `ruple_context`
- 구현 전제: 최근 목적지 목록 수집(`recent_destination_list`)이 아직 없음. 수집 계약 확장(6단계 ⑤) 뒤 구현
- 보존·삭제: 🚧 미정. `Share/db/rules.md` "이용을 멈출 때"를 따름

## 검증과 등록

```bash
pnpm contract:check context-place-options
```

- 정상 예시 2개와 거부 예시 6개. 구현 전이라 합성 시나리오 S1·S2 값을 바탕으로 손으로 만듦(세차장의 장소 ID는 임의의 UUID)
- 🚧 생산자 시험: 구현 뒤 응답을 이 스키마와 대조
- 🚧 소비자 검토: 트랙 B 담당자

스키마 검증 통과는 계약 승인이나 업무 상태 전이의 검증을 뜻하지 않습니다. 세부 절차는 `docs/development/contract-authoring.md`를 따릅니다.
