# context-place-check 계약 작성 초안

- 상태: 🚧 초안, 공개 계약으로 등록되지 않음. 트랙 A 구현 있음(트랙 B 검토 전)
- 검토 버전: `0.2.0`(2026-11-12, 조회 요청에 선택 칸 `surface` 추가, 응답 모양은 같음). `0.1.0`. 첫 공개 버전은 검토 후 결정
- 생산자·상태 소유 서비스: context(트랙 A). 답은 `ruple_context`의 `user_declaration`이 정본
- 소비 서비스·화면: `추천` 화면의 정비소 확인 카드(폰)
- 작성자 / 검토자 / 계약 책임자 확인 근거: 트랙 A 담당자 작성(2026-11-10) / 🚧 트랙 B 담당자 검토 전 / 🚧 프로젝트 책임자 확인 전

## 목적과 경계

Pleos 즐겨찾기 분류에는 정비소가 없어 정비소 방문을 스스로 알 수 없습니다. TMAP 업종으로 후보를 찾아 사용자에게 묻고, 사용자의 답만 장기 저장합니다. TMAP 업종은 질문을 만드는 데만 씁니다.

## 인터페이스

| 항목 | 결정 내용 |
|---|---|
| 조회 | `GET /api/v1/context/place-checks`. 선택 칸 `surface=phone|car`(기본 phone). 차량은 3분 안에 확인된 마지막 기어가 P일 때만 질문을 주고, 그 밖에는 빈 `checks`. 응답은 `$defs/placeChecks` |
| 답변 | `POST /api/v1/context/place-checks/{placeId}/answer`. 입력 `$defs/placeCheckAnswer`, 응답 `200` `$defs/placeCheckResult` |
| 인증·인가 | 서버가 확인한 신원의 장소와 방문만 |

## 언제 묻는가

- 최근 14일 안에 방문한 장소의 마지막 방문만 봅니다. 한 번에 최대 3건입니다.
- `is_maintenance`: 분류가 없는 장소이고, TMAP 검색 결과 가운데 300m 안에 업종에 "정비"가 들어간 곳이 있을 때입니다. 한 번 답하면 다시 묻지 않습니다.
- `item_done`: 이미 정비소인 장소의 새 방문에 항목 답이 없을 때입니다.
- 민감 장소, 학습 제외 장소, 이용을 멈춘 장소는 묻지 않습니다. TMAP을 쓸 수 없으면 묻지 않습니다.

## 답의 효과

| 답 | 저장 | 효과 |
|---|---|---|
| `isMaintenance: true`, `itemDone` 필수 | `place_category_confirmed` = `maintenance`, `maintenance_item_done` = 항목 | 장소 분류를 정비소(사용자 지정)로 바꿈. `engine_oil`이면 바로 판정해 정비 제안을 만듦 |
| `isMaintenance: false` | `place_category_confirmed` = `not_maintenance` | 장소 분류는 그대로이고 다시 묻지 않음 |

같은 질문에 대한 답은 처음 답이 유지되며 다시 보내면 `recorded: false`입니다.

## 민감정보

요청에 장소 이름이 들어가 TMAP으로 전달됩니다. 검색어는 임시 저장소에 해시로만 남습니다.

## 오류와 의존성

| 상황 | 응답 | 소비자의 행동 |
|---|---|---|
| 인증 없음 | `401 UNAUTHENTICATED` | 로그인·기기 연결 확인 |
| 항목 없이 정비소라고 답함 | `400 INVALID_REQUEST` | 항목을 고르게 함 |
| 다른 사용자 또는 없는 방문 | `404 NOT_FOUND` | 목록을 다시 조회 |

## 검증과 등록

```bash
pnpm contract:check context-place-check
```

- 생산자 시험: `place-checks.db.test.ts`에서 응답을 이 스키마와 대조
- 🚧 소비자 검토: 트랙 B 담당자

스키마 검증 통과는 계약 승인이나 업무 상태 전이의 검증을 뜻하지 않습니다. 세부 절차는 `docs/development/contract-authoring.md`를 따릅니다.
