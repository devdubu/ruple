# 트랙 A DB

트랙 A가 소유하는 DB `ruple_context`의 테이블 구성과 데이터 흐름, 공유 DB 적용 방법을 정리합니다. 2026년 11월 10일 현재 구조를 확정 기준으로 삼습니다.

- 작성: 2026년 11월 10일, 트랙 A 담당
- 갱신: 2026년 11월 11일, migration 0005·0006과 승인 뒤 반응 흐름 반영
- 기준 커밋: `master` `cdf7a0a`
- 테이블: 업무 테이블 21개와 개발 도구용 `development_probe` 1개, 외래 키 28개
- 11월 3일 초안(`docs/share-pleos-sdk` 브랜치의 `Share/db/`, 테이블 13개)을 구현하면서 테이블이 늘었습니다. 이 문서가 최신입니다

![트랙 A 전체 ERD](track-a-db-erd.svg)

## 소유와 경계

- 스키마는 `app` 하나입니다. 트랙 B의 DB를 읽거나 외래 키를 두지 않고, B의 루틴은 ID 문자열로만 가리킵니다.
- 수집한 값은 원본(`evidence`)으로 남기고, 방문과 패턴과 제안은 원본에서 다시 계산할 수 있습니다.
- 모든 사용자 자료에 `subject_ref`와 `data_mode`가 있고, 합성 자료는 합성으로 표시합니다.
- 공유 DB에는 합성 자료만 넣습니다.

## 테이블 구성

| 영역 | 테이블 | 하는 일 |
| --- | --- | --- |
| 장소 | `place` | 사용자별 장소와 분류, 학습 제외 여부 |
| 장소 | `geofence` | 장소 도착을 감지할 구역 |
| 장소 | `place_list_item` | 즐겨찾기와 최근 목적지 목록 |
| 근거 원본 | `evidence` | 모든 수집 값의 공통 정보와 상태 |
| 근거 원본 | `evidence_ingest_event` | 같은 값이 두 번 저장되지 않게 막음 |
| 근거 원본 | `visit_observation` | 구역 진입과 이탈 |
| 근거 원본 | `destination_observation` | 내비 목적지 의도 |
| 근거 원본 | `vehicle_state_reading` | 주행거리 등 차량 값 |
| 근거 원본 | `user_declaration` | 사용자가 답한 값 |
| 근거 원본 | `user_feedback` | 실행 뒤 반응 |
| 방문과 패턴 | `place_visit` | 판정된 방문 한 건 |
| 방문과 패턴 | `place_visit_evidence` | 방문의 근거 |
| 방문과 패턴 | `personal_pattern` | 반복 패턴과 추정값 |
| 방문과 패턴 | `pattern_evidence` | 패턴의 근거 |
| 제안과 반응 | `routine_proposal` | 판 번호가 있는 제안 |
| 제안과 반응 | `proposal_evidence` | 제안의 근거 |
| 제안과 반응 | `proposal_response` | 승인, 수정 승인, 거절 |
| 제안과 반응 | `routine_tuning` | 거절 억제와 사용자가 고친 값 |
| 승인 뒤 | `accumulation_baseline` | 장주기와 정비의 다음 시점 기준점 |
| 승인 뒤 | `outbox_event` | B로 보낼 일과 전달 결과 |
| 외부 API | `external_api_call` | TMAP 응답의 짧은 재사용과 하루 호출 수. 24시간 전에 지움 |

그림에 선으로 나오지 않는 관계가 네 개 있습니다. `external_api_call`은 다른 테이블과 관계가 없어 그림에 넣지 않았습니다. 판과 무관하게 유지하거나 대상이 B에 있어 외래 키를 두지 않았습니다.

- `routine_tuning.proposal_id`는 제안을 가리킵니다.
- `outbox_event.aggregate_ref`는 응답 또는 기준점을 가리킵니다.
- `user_feedback.target_ref`는 제안 또는 B 루틴을 가리킵니다.
- `routine_proposal.approved_routine_ref`는 B 루틴을 가리킵니다.

## 데이터 흐름

```text
SDK 수집기 또는 합성 이력
  -> evidence와 세부 테이블에 저장
  -> 방문 판정: place_visit
  -> 패턴과 제안: personal_pattern, routine_proposal
  -> 제안 카드에서 사용자 응답: proposal_response
  -> 승인이면 B로 보낼 일 기록: outbox_event
  -> 전달 작업이 B의 POST /routines/approvals 호출
  -> B가 준 루틴 ID를 제안에 저장, 기준점 생성
```

승인 뒤에는 B의 실행 결과와 새 방문이 다시 제안으로 이어집니다.

```text
B가 실행 반응을 POST /api/v1/context/routine-reactions로 보냄
  -> evidence와 user_feedback에 저장
  -> 판정이 반복된 건너뜀·미룸(routine_tuning)이나 달라진 실제 출발 시각(place_visit)을 찾음
  -> 조정 제안: routine_proposal의 mode adjust
  -> 승인이면 outbox_event에 routine_adjustment_requested 기록
  -> 전달 작업이 B의 PATCH /api/v1/routines/{id}로 일정을 바꿈

승인된 장주기 장소에 새 방문이 생김
  -> accumulation_baseline의 다음 시점 갱신
  -> outbox_event에 baseline_updated 기록
  -> 전달 작업이 B의 POST /api/v1/routines/baselines 호출
```

수집과 응답은 요청이 오면 바로 저장합니다. 판정은 `CONTEXT_JUDGMENT_INTERVAL_SECONDS`를 주면 새 값이 들어온 사용자만 주기적으로 돌고, B 전달은 `CONTEXT_AUTOMATION_URL`을 주면 5초마다 돕니다.

## 로컬에서 바로 띄우기

공유 DB를 기다리지 않고 A DB를 Docker로 띄워 시험할 수 있습니다. 테이블 구조와 합성 자료(출근, 세차, 1회 방문, 정비 시나리오)가 함께 들어갑니다. 실제 위치와 에뮬레이터 값은 들어 있지 않습니다.

```bash
cd Share/track-a-db-docker
docker compose up -d --wait
```

- 접속: `postgres://ruple_local:ruple_local@127.0.0.1:55441/ruple_context`
- A 서버에 연결: `CONTEXT_DATABASE_URL`에 위 주소를 넣습니다.
- 초기화: `docker compose down -v` 뒤 다시 올립니다.
- 시험 사용자: `synthetic-user-01`~`04`
- 포함 파일: [테이블 구조](track-a-db-docker/initdb/01-schema.sql), [합성 자료](track-a-db-docker/initdb/02-synthetic-data.sql)

## 공유 DB 적용 방법

옮기는 것은 빈 테이블 구조뿐입니다. 로컬의 합성 자료와 에뮬레이터 값은 옮기지 않습니다.

- 적용 파일: `packages/context/server/db/migrations` 0000~0006
- 실행 계정: `ruple_context_migrator`. 개발자 계정은 테이블을 만들 수 없습니다
- 이 Docker용 SQL을 공유 DB에 직접 실행하면 적용 기록이 남지 않아 다음 migration이 실패합니다. 공유 DB는 아래 명령으로 적용합니다
- 명령: 저장소에는 로컬 DB용 명령만 있습니다. `CONTEXT_MIGRATION_URL`에 공유 DB 주소를 주고 `drizzle-kit migrate --config packages/context/server/drizzle.config.ts`를 실행하는 방법이 후보이며, 공유 DB에서는 시험하지 못했습니다
- 로컬 검증: 같은 PostgreSQL 17 계열의 로컬 DB에 7개 모두 적용합니다

적용 뒤 아래 쿼리의 결과가 22이면 정상입니다.

```sql
select count(*) from information_schema.tables where table_schema = 'app';
```

## 앞으로 바뀔 수 있는 부분

- 공통 신원에 기기 종류가 생기면 `proposal_response`에 nullable 컬럼이 하나 늘 수 있습니다.
- 지름길은 위치 궤적 테이블이, RAG는 문서와 벡터 테이블이 늘어납니다.
- 외부 교통 API 응답은 약관상 임시로만 두고 근거나 학습 자료로 쌓지 않습니다.

위 변경은 모두 새 테이블이나 허용값 추가입니다. 기존 테이블의 PK, FK, relation을 바꾸거나 NOT NULL 컬럼을 더하지 않으며, migration을 추가하는 방식으로 적용합니다.
