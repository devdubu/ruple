# 트랙 A·B 흐름 대조 결과 (2026년 11월 11일)

트랙 A와 트랙 B 서버를 함께 띄우고, 같은 사용자의 추천이 승인·등록·실행·반응까지 양쪽에 똑같이 남는지 대조한 결과입니다.

- 작성: 2026년 11월 11일 실행, 11월 12일 공유. 트랙 A 담당
- 기준 코드: A `feat/context-ai` `32ad4f9`, B `53cc215`(master `6749f1d`에 병합된 B 코드와 같음)
- 사용자: `showcase-user-01`. 합성 쇼케이스 자료이고 실제 위치는 들어 있지 않습니다
- 결과: 세 단계 모두 어긋남 0건

## 세 단계

| 파일 | 상황 | 확인한 것 |
|---|---|---|
| [showcase-ab-1-approved.md](showcase-ab-1-approved.md) | 추천 4건을 승인한 직후 | A 승인 4건이 B 루틴 4개로 등록됨 |
| [showcase-ab-2-executed.md](showcase-ab-2-executed.md) | B 시험 시계를 옮겨 출근 루틴을 실행 | B의 실행 기록 3건(성공, 취소, 만료)과 A가 받은 반응(성공, 건너뜀, 만료)이 건수까지 같음 |
| [showcase-ab-3-disabled.md](showcase-ab-3-disabled.md) | 세차 루틴을 끈 뒤 | B의 꺼짐이 A에 반응으로 왔고, A가 다시 추천하지 않음 |

## 읽을 때 알아 둘 것

- 보고서의 출근 설명 문장은 그때 기준인 "±30분"입니다. 11월 12일부터 출근 시각 기준은 ±20분입니다
- B 실행 결과와 A 반응은 루틴별 건수로 맞춥니다. B가 보내는 반응에는 실행 번호가 없기 때문입니다
- 대조 중 발견한 점 두 가지는 계약 쪽 확인이 필요합니다
  - B 워커가 다른 사용자의 반응을 A에 보내면, A는 호출한 신원의 반응으로 받습니다. B는 사용자 식별을 자기 outbox에만 두고 A로 보내는 본문에서는 빼며, A 계약도 본문에 사용자를 두지 않습니다
  - 차량으로 전달된 뒤의 미루기는 B가 409로 거절합니다

## 다시 만드는 법

A와 B 서버를 같은 개발 사용자(`DEV_USER_ID=showcase-user-01`)로 띄운 뒤 실행합니다.

```bash
CONTEXT_DATABASE_URL=<A 실행 주소> CONTEXT_AUTOMATION_URL=http://127.0.0.1:3002 \
  node packages/context/server/dist/trace/trace-subject.js showcase-user-01
```

결과는 `local-artifacts/trace/`에 생깁니다. 도구 코드는 `packages/context/server/src/trace/`에 있습니다.
