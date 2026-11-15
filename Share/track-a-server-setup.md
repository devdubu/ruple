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
| `CONTEXT_COMMUTE_LEAVING` | 꺼짐 | `on`이면 출근 시각이 날마다 다른 사용자에게 "집에서 나설 때" 시작하는 출근을 추천. 트랙 B가 이 조건을 받기 전이라 기본은 꺼 둠 |

공통 설정은 `AUTH_MODE`(`deny`, `development`, `verified`), `APP_ENV`, `NODE_ENV`, `HOST`, `PORT`, `CORS_ORIGINS`, `DOCS_ENABLED`이고, 개발 신원은 `DEV_USER_ID`, `DEV_DEVICE_ID`, `DEV_VEHICLE_ID`입니다. `AUTH_MODE=development`는 `127.0.0.1`에서만 허용됩니다.

TMAP 앱키는 각자 발급합니다. [SK open API](https://openapi.sk.com)에 로그인해 앱을 만들고 TMAP 상품(경로 안내, 대중교통, 장소 검색)을 추가하면 앱키가 나옵니다. 무료 한도는 상품마다 다르고 A 서버는 하루 호출 수를 세어 한도 안에서만 부릅니다. 앱키는 저장소에 올리지 않고, Git이 무시하는 `local-artifacts/tmap.env`에 `TMAP_APP_KEY=<앱키>` 한 줄로 둔 뒤 실행 전에 셸로 불러옵니다.

```bash
set -a; . local-artifacts/tmap.env; set +a
```

## 받아서 함께 돌리기

저장소를 받은 사람이 자기 PC에서 트랙 A와 트랙 B를 실제로 연결해 띄우는 방법입니다. 공유 DB와 팀 서버를 쓰지 않고 각자의 로컬 DB로 돕니다. 저장소의 `pnpm dev:isolated:a`·`b`는 상대 트랙 자리에 모의 응답을 세우므로, 추천을 승인해 루틴이 생기고 실행되는 흐름을 이어서 보려면 이 방법을 씁니다. 트랙 B 화면 코드(`feat/track-b-app-api`)가 합쳐진 브랜치가 필요합니다.

Docker를 켜고 저장소 최상위에서 한 번 준비합니다.

```bash
pnpm install --frozen-lockfile
pnpm db:up a
pnpm db:up b
```

실행합니다. 빌드하고, 시연 사용자 자료를 넣고, 서버 4개와 화면 2개를 띄운 뒤 주소를 알려 줍니다. 끝낼 때는 Ctrl-C를 누릅니다.

```bash
bash Share/track-a-run-together.sh
```

| 띄우는 것 | 주소 |
|---|---|
| 폰 화면 | `http://127.0.0.1:5173` |
| 차량 화면 | `http://127.0.0.1:5174` |
| A 서버(`context-api`) | `127.0.0.1:3001` |
| B 서버(`automation-api`, `interaction-api`, `automation-worker`) | `127.0.0.1:3002`, `3003`, `3004` |

로그인 대신 개발용 사용자 하나(`showcase-user-01`)로 A와 B가 함께 동작합니다. 이 방식은 내 PC에서만 열리고 팀 서버에서는 쓸 수 없습니다. 시연 사용자의 이력은 합성 자료이고 화면에 "시험 자료"로 표시됩니다.

확인 순서는 다음과 같습니다.

1. 폰 화면의 추천 탭에서 카드를 승인합니다. "승인을 기록했어요"가 몇 초 뒤 "루틴에 추가했어요"로 바뀌면 A에서 B로 전달된 것입니다
2. 루틴 탭에 방금 승인한 루틴이 보입니다
3. 루틴을 끄거나 지우면 A가 그 반응을 받아 같은 추천을 다시 내지 않습니다
4. 차량 화면에서도 같은 추천 탭이 보이고 승인할 수 있습니다

추천은 하루에 두 장까지만 보입니다. 두 장에 답하면 그날은 "지금은 추천할 루틴이 없어요"가 나오고, 이는 정상입니다. 처음 상태로 되돌리려면 로컬 DB를 비우고 다시 실행합니다. 로컬 DB의 내용이 모두 지워집니다.

```bash
pnpm db:reset a --confirm-local-reset && pnpm db:reset b --confirm-local-reset
pnpm db:up a && pnpm db:up b
```

에뮬레이터 수집기가 보낸 값으로 보려면 수집기를 켠 채 `RUPLE_USER=emulator-user-11 RUPLE_LOAD_SHOWCASE=0`을 앞에 붙여 실행합니다. 수집기 빌드와 실행은 `prototypes/pleos-nav-probe/README.md`에 있습니다.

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
