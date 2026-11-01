# Ruple NAS 데이터베이스

Ruple은 NAS에 전용 PostgreSQL 17 인스턴스를 두고 통합 확인용 공유 DB로 사용합니다. 2026-11-01 구축했으며 두 개발자 계정을 발급했습니다. 일상 개발은 기존과 같이 각자의 로컬 DB에서 진행합니다. 구축 도구는 `infra/database/`에 있습니다.

- 분류·목적: 프로젝트. 이 작업이 끝나면 세 서비스와 개발자가 개인 계정으로 같은 서버 DB를 사용할 수 있습니다.
- 기준일: 2026년 11월 1일
- 결정: 2026-11-01 진민이 NAS의 Ruple 전용 인스턴스를 선택했습니다. 기존 PG16 인스턴스는 버전이 다르고 다른 서비스와 접속 규칙·재시작을 공유하므로 사용하지 않습니다.
- 이어짐: [AA 확정본](../architecture/application-architecture.md), [라즈베리파이 배포 기준](pi-deployment.md), [트랙별 DB·모의 실행](../development/isolated-development.md)
- 영향 범위: `infra/database/`, `scripts/smoke_database.py`, NAS의 `/parasix/dev/ruple-db`. 클러스터와 NAS의 기존 DB는 변경하지 않았습니다.

## 구성

| 항목 | 값 |
|---|---|
| 엔진 | PostgreSQL 17, pgvector 0.8.7. 이미지 다이제스트 고정 |
| DB | `ruple_context`, `ruple_automation`, `ruple_interaction` |
| 포트 | 5434. 기존 NAS DB는 5432, 5433을 사용합니다 |
| 자원 | 메모리 제한 1GiB, 최대 연결 60, 임시 파일 2GB |
| 데이터 | NAS의 NVMe `/parasix/dev/ruple-db/data`. `RUPLE_DB_DATA`로 지정하며, 시스템 eMMC에는 두지 않습니다 |
| 접속 | TLS 1.2 이상과 `scram-sha-256` 필수. 평문 접속 거부 |
| 허용 네트워크 | `.env`의 `RUPLE_ALLOWED_CIDRS`에 적은 IPv4 대역만 허용 |
| 관리자 | `ruple_admin`은 원격 접속 불가. 도구가 컨테이너 안에서만 사용 |
| 첫 기동 | 어떤 원격 접속도 받지 않는 상태로 시작하고 `apply`가 규칙을 연 뒤 TLS 적용을 확인 |

PostGIS는 이번 구성에 없습니다. 필요할 때 같은 PostgreSQL 17 기반 이미지로 교체합니다.

## 계정과 권한

| 계정 | 대상 | 권한 |
|---|---|---|
| `ruple_<서비스>_migrator` | 자기 DB | 스키마 변경. migration 전용 |
| `ruple_<서비스>_runtime` | 자기 DB | `app` 스키마 데이터 읽기·쓰기 |
| `dev_<이름>` 트랙 A | `ruple_context` | 데이터 읽기·쓰기. 스키마 변경 불가 |
| `dev_<이름>` 트랙 B | `ruple_automation`, `ruple_interaction` | 데이터 읽기·쓰기. 스키마 변경 불가 |

공유 계정을 쓰지 않습니다. 개인 계정이어야 담당자 변경 시 해당 계정만 회수할 수 있습니다. 발급한 계정은 `dev_chanho`(트랙 A, GitLab `Chanho`)와 `dev_illilili`(트랙 B, GitLab `illilili`)입니다. 진민은 NAS의 도구로 관리합니다. 다른 트랙의 DB에는 접속할 수 없으며, 스키마 변경은 migration으로만 반영합니다. 개발자 계정은 연결 3개, 쿼리 60초, 잠금 대기 5초의 기본 제한을 받습니다.

### 알려진 한계

- **다른 개발자의 존재가 보입니다.** PostgreSQL 카탈로그 특성상 개발자는 전체 역할 이름과 트랙, 다른 개발자의 접속 DB, DB별 통계를 조회할 수 있습니다. 쿼리 내용, 접속 주소, 비밀번호, 다른 트랙의 자료는 볼 수 없습니다. 이 때문에 계정 이름에는 실명 대신 GitLab 아이디를 사용합니다.
- **개발자 한 명이 인스턴스를 멈출 수 있습니다.** `work_mem`은 권한으로 제한할 수 없습니다. 큰 값을 지정한 쿼리는 메모리 제한에 걸려 PostgreSQL을 재시작시키고 모든 연결을 끊습니다. NAS의 다른 서비스는 메모리 제한으로 보호됩니다. 시간 제한도 사용자가 바꿀 수 있습니다. 통합 확인용 합성 자료 환경이므로 이 위험을 수용하고, 운영 자료를 넣는 단계에서 다시 판단합니다.
- **개발자가 자기 비밀번호를 약하게 바꿀 수 있습니다.** 허용 주소 밖에서는 접속할 수 없으므로 수용합니다.
- **`docker inspect`로 관리자 비밀번호를 볼 수 있습니다.** Docker 접근 권한이 있는 사람에 한정되고, 이 계정은 원격 접속이 차단돼 있습니다.

## NAS 구축 절차

2026-11-01 이 절차로 구축했습니다. 다시 구축할 때 사용합니다. NAS에 Docker Compose v2와 `openssl`이 필요합니다.

1. 네트워크 목록을 정합니다. Pi 네 대의 주소와 접속을 허용할 개발자 주소를 `/32`로 적습니다. 대역 전체보다 주소 단위를 권장합니다.
2. 저장소를 받고 도구를 실행합니다. `master` 병합 전에는 `--branch feat/deployment-foundation`을 붙입니다.

```bash
git clone ssh://git@gitlab.parasix.com:2222/external-project/Ruple.git ruple
```

```bash
cd ruple/infra/database
```

```bash
RUPLE_DB_BIND=0.0.0.0 RUPLE_DB_DATA=<NVMe의 데이터 경로> ./ruple-db.sh init '<허용 주소 목록>' 'IP:<NAS LAN 주소>,IP:<NAS Tailscale 주소>'
```

첫 번째 값은 쉼표로 구분한 IPv4 CIDR 목록이고, 두 번째 값은 인증서에 넣을 NAS 주소입니다. 값이 잘못되면 서버를 시작하기 전에 멈춥니다. Docker가 공개한 포트는 UFW 규칙을 거치지 않을 수 있으므로 허용 목록이 실제 접근 제한입니다. 기존 NAS처럼 외부에 직접 노출되지 않는 경로인지 함께 확인합니다.

`init`은 비밀번호를 만들어 `infra/database/.env`(권한 600)에 저장합니다. 이 파일을 복사하거나 공유하지 않습니다. `init`이 중간에 실패해도 `.env`는 남고 서버는 닫힌 상태이므로, 원인을 해결한 뒤 `./ruple-db.sh apply`로 이어서 실행합니다. `apply`는 끝까지 성공해야 `Applied`를 출력합니다. 허용 목록을 바꾼 뒤에도 같은 명령을 사용하며, 목록에서 빠진 주소의 기존 연결은 끊습니다. 인증서 이름을 바꾸면 `apply`가 멈춥니다. 🚧 인증서 재발급 절차는 미정입니다.

3. 허용 목록이 실제로 동작하는지 확인합니다. 목록에 없는 기기에서 접속하면 거부 메시지에 PostgreSQL이 본 출발지 주소가 표시됩니다. 2026-11-01 NAS에서 LAN과 Tailscale 경로 모두 실제 기기 주소가 표시되는 것을 확인했습니다.

## 개발자 계정

```bash
./ruple-db.sh add-developer <이름> <a|b>
```

비밀번호는 화면에 출력하지 않고 `developers/dev_<이름>.password`(권한 600)에 저장합니다. 원격 세션 기록에 값이 남지 않게 하기 위함입니다. 같은 이름으로 다시 실행하면 비밀번호와 트랙을 교체하고 기존 연결을 끊습니다. 파일의 값은 개인에게 별도 경로로 전달한 뒤 파일을 지우고, 저장소·채팅·이슈에 남기지 않습니다.

```bash
./ruple-db.sh list
```

```bash
./ruple-db.sh remove-developer <이름>
```

제거하면 로그인을 먼저 막고, 진행 중인 세션을 끊고, 개발자가 남긴 객체를 관리자로 옮긴 뒤 계정을 삭제합니다.

개발자 접속에는 NAS 경로가 필요합니다. 🚧 외부 개발자의 Tailscale 초대와 ACL은 별도로 정합니다. 서버 인증서는 다음 명령으로 받아 개발자에게 전달합니다. 비밀값은 아니지만 NAS 주소가 들어 있습니다.

```bash
./ruple-db.sh certificate > ruple-db.crt
```

```bash
psql "host=<NAS 주소> port=5434 dbname=ruple_context user=dev_<이름> sslmode=verify-full sslrootcert=ruple-db.crt"
```

## 운영 전 미정 사항

- 🚧 백업: 이 도구는 백업을 제공하지 않습니다. homelab 문서(2026-08) 기준 NAS PostgreSQL 백업은 미구현이고, repair 백업 보관처도 같은 NAS입니다. 합성 자료만 넣고, 지속 자료를 적재하기 전에 NAS 밖 사본과 복원 시험을 완료합니다.
- 🚧 서비스 연결: API는 아직 DB를 사용하지 않습니다. 연결할 때 `*_DATABASE_URL`을 클러스터 비밀로 주입하고, `ruple-dev`의 송신 정책에 NAS 주소와 포트만 추가합니다.
- 🚧 개발자 접속 경로: 현재 허용 목록에는 Pi 네 대만 있습니다. 두 개발자의 접속 주소를 추가해야 로그인할 수 있습니다.
- 🚧 인증서 갱신: 자체 서명 인증서의 유효 기간은 825일입니다. 갱신 절차는 미정입니다.
- 🚧 Repair DB: 이 구성은 Ruple만 다룹니다. Repair DB를 NAS로 옮기는 일은 D-infra-1을 바꾸는 별도 결정입니다.

## 검증

```bash
pnpm test:database
```

임시 Docker 프로젝트에서 실제 PostgreSQL 17.11을 띄워 다음을 확인하고 볼륨까지 삭제합니다. 환경은 macOS arm64입니다.

- 잘못된 허용 목록·인증서 이름·개발자 이름이 서버 시작이나 SQL 실행 전에 차단되는지
- `apply` 전 새 서버가 원격 접속을 받지 않는지
- 재시작 전후의 평문 접속 거부, 인증서 검증(`verify-full`), 관리자 원격 접속 거부
- 서비스 계정의 자기 DB 한정, runtime의 스키마 변경 거부
- 트랙별 개발자의 DB 접근 범위, 스키마 변경과 대형 객체 생성 거부
- `apply` 재실행 시 자료 유지, 설정 파일 손상 시 중단
- 비밀번호 교체와 계정 제거 때 기존 연결 종료, 개발자가 남긴 객체가 있어도 제거되는지
- 허용 목록 밖 접속 거부와 기존 연결 종료
- 상세 로그 설정에서도 비밀번호 미기록, `.env` 권한 600

시험 접속은 Docker 내부 망을 사용합니다.

2026-11-01 NAS(Ubuntu 24.04 x86_64, Docker 29.8.2)에서 다음을 확인했습니다. 평문과 허용 목록 밖 접속 거부, 재시작 뒤 TLS 유지, 계정별 DB 접근 권한과 역할 속성, 서버 설정, 로그에 비밀번호 없음, 기존 NAS DB 두 개의 정상 상태입니다. 허용 주소에서의 실제 로그인은 개발자 주소를 추가한 뒤 확인합니다. Pi에서의 접속은 시험하지 못했습니다.

2026-11-01 첫 실행에서 `init`이 1회 실패했고 오류 출력을 남기지 못해 원인을 확인하지 못했습니다. 이후 실행은 도구 수정으로 인한 실패를 제외하고 모두 통과했습니다.
