# context-learned-places 계약 작성 초안

- 상태: 🚧 초안, 공개 계약으로 등록되지 않음
- 검토 버전: `0.1.0`. 첫 공개 버전은 검토 후 결정
- 생산자·상태 소유 서비스: context-api(트랙 A). 소비: 트랙 A의 근거와 제안 화면
- 작성자 / 검토자 / 계약 책임자 확인 근거: 트랙 A 담당자 작성(2026-11-09) / 🚧 트랙 B 담당자 검토 전 / 🚧 프로젝트 책임자 확인 전
- 관련 요구사항: 트랙 A 1차 범위의 "학습한 장소 보기·삭제", 동의 철회·근거 이용 중단 시험

## 목적과 경계

사용자가 무엇이 학습되었는지 보고 통제하는 경계입니다. 장소를 학습에서 빼거나, 장소를 지우거나, 거절로 막힌 제안을 다시 받을 수 있게 합니다.

이미 승인되어 트랙 B에 등록된 루틴은 이 경계로 바뀌지 않습니다. 🚧 장소 삭제 시 B의 등록 루틴을 어떻게 할지는 B와 합의가 필요합니다.

## 인터페이스

| 호출 | 뜻 | 결과 |
|---|---|---|
| `GET /api/v1/context/places` | 학습한 장소 목록 | `$defs/placeList` |
| `POST /api/v1/context/places/{placeId}/learning` | 학습에서 빼기·되돌리기(`$defs/setLearningRequest`) | `$defs/setLearningResult` |
| `POST /api/v1/context/places/{placeId}/forget` | 장소 삭제 | `$defs/forgetResult` |
| `POST /api/v1/context/proposals/{proposalId}/release` | 거절·연기로 막힌 제안 풀기 | `$defs/releaseResult` |

인증은 공통 가드가 확인한 신원의 `userId`를 씁니다. 다른 사용자의 장소는 없는 것과 같게 `404`입니다.

## 삭제의 뜻

- 이름, 주소, 좌표, 장소 식별자를 지웁니다
- 이 장소의 근거는 판정에 쓰지 않고, 방문 기록을 지우며, 구역 감시를 멈춥니다
- 기다리는 제안을 거둬들이고 제안 문장을 지웁니다
- 내비에 다시 등록되거나 다시 목적지로 지정되면 새 장소로 시작합니다

## 검증

```bash
pnpm contract:check context-learned-places
```

스키마 검증 통과는 계약 승인을 뜻하지 않습니다.
