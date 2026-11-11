# 트랙 A 서버 실행과 적용 절차

트랙 A 서버(`context-api`)를 띄울 때 필요한 설정, 공유 DB 적용 방법, 팀 서버에서 결정이 필요한 항목을 정리한 문서입니다. 비밀번호와 앱키는 이 문서와 저장소에 적지 않습니다.

## 설정값

| 이름 | 없을 때 | 뜻 |
|---|---|---|
| `CONTEXT_DATABASE_URL` | 상태 확인만 응답하고 업무 API가 열리지 않음 | `ruple_context`의 runtime 계정 주소 |
| `CONTEXT_DATABASE_MAX_CONNECTIONS` | 5개 | 서버가 여는 DB 연결 수. 공유 DB의 개발자 계정은 연결 3개 제한이라 2로 둠 |
| `CONTEXT_JUDGMENT_INTERVAL_SECONDS` | 자동 판정이 돌지 않음 | 새 근거를 판정하는 주기(초) |
| `CONTEXT_AUTOMATION_URL` | 승인이 outbox에서 대기 | 트랙 B API 주소 |
| `CONTEXT_SERVICE_TOKEN` | 인증 헤더 없이 호출 | 트랙 B 호출에 쓰는 Bearer 값. 서비스 사이 인증 방식이 정해지면 사용 |
| `TMAP_APP_KEY` | 브리핑의 교통 값과 장소 검색이 "연결되지 않음"으로 응답. 서버는 정상 | SK open API 앱키 |

공통 설정은 `AUTH_MODE`(`deny`, `development`, `verified`), `APP_ENV`, `NODE_ENV`, `HOST`, `PORT`, `CORS_ORIGINS`, `DOCS_ENABLED`이고, 개발 신원은 `DEV_USER_ID`, `DEV_DEVICE_ID`, `DEV_VEHICLE_ID`입니다. `AUTH_MODE=development`는 `127.0.0.1`에서만 허용됩니다.

앱키 파일을 쓸 때는 실행 전에 셸로 불러옵니다.

```bash
set -a; . local-artifacts/tmap.env; set +a
```

## 공유 DB 적용

공유 DB의 테이블 생성은 migrator 계정으로 합니다. 개발자 계정에는 권한이 없습니다. 적용 대상은 `packages/context/server/db/migrations`의 0000~0006이고, 끝나면 `app` 스키마에 테이블 22개가 생깁니다.

```bash
CONTEXT_MIGRATION_URL='<ruple_context migrator 주소>' pnpm exec drizzle-kit migrate --config packages/context/server/drizzle.config.ts
```

```sql
SELECT count(*) FROM information_schema.tables WHERE table_schema = 'app';
```

`Share/track-a-db-docker/initdb`의 SQL을 공유 DB에 직접 실행하면 적용 기록이 남지 않아 다음 migration이 실패합니다. 그 SQL은 로컬 Docker 전용입니다. 공유 DB에는 합성 자료만 넣습니다.

## A·B 흐름 대조 보고서

한 사용자에 대해 트랙 A의 근거·추천·응답과 트랙 B의 루틴·실행, B가 A에 보낸 반응을 추천별로 나란히 적은 Markdown을 만듭니다. 양쪽 기록이 어긋나는 곳(B 실행 결과와 A가 받은 반응 수가 다름, A가 아는 루틴이 B에 없음, 켜짐·꺼짐이 다름, 전달 실패)을 함께 표시합니다. A DB와 B의 조회 API만 읽고 아무것도 바꾸지 않습니다.

```bash
CONTEXT_DATABASE_URL='<ruple_context runtime 주소>' CONTEXT_AUTOMATION_URL=http://127.0.0.1:3002 \
  node packages/context/server/dist/trace/trace-subject.js showcase-user-01
```

결과는 `local-artifacts/trace/` 아래에 생깁니다. Git이 무시하는 폴더라 실제 위치가 담겨도 저장소에 올라가지 않습니다. `CONTEXT_AUTOMATION_URL`이 없으면 A 쪽만 적습니다. B는 B 서버의 개발 사용자로 읽으므로 B의 `DEV_USER_ID`를 대조할 사용자와 같게 둡니다.

## 이미지 빌드

```bash
docker buildx build --load --platform linux/arm64 --file infra/deployment/Dockerfile --target service --build-arg SERVICE=context-api --tag ruple-context-api:local .
```

## 팀 서버에서 결정이 필요한 항목

| 항목 | 지금 상태 | 필요한 것 |
|---|---|---|
| 사용자 인증 | `AUTH_MODE=deny`이고 검증 코드가 없어 업무 API가 열리지 않음 | 인증 방식 결정 |
| 서비스 사이 인증 | 없음 | 방식 결정. A의 호출은 `CONTEXT_SERVICE_TOKEN`, 다른 사용자 조회 허용은 `apps/context-api/src/proposals/http.ts`의 `subjectFor` 한 곳에서 바꿈 |
| B→A 실행 반응 | B가 보내는 본문에 사용자가 없어 A는 호출자의 신원을 소유자로 씀. 개발에서는 A와 B의 `DEV_USER_ID`를 같게 둠 | 서비스 인증과 함께 사용자 전달 방식 결정 |
| 설정 주입 | `infra/k8s/base/context-api.yaml`에 DB 주소와 위 설정이 없음 | Secret과 환경변수 추가 |
| 외부 통신 | Pod 송신 기본 거부 | `apis.openapi.sk.com:443` 허용 |
| 개인 위치 전송 | TMAP 호출에 집과 회사 좌표, 장소 이름이 포함됨 | 실제 사용자 위치로 켤지 결정 |
