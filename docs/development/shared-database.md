# 공유 개발 DB 연결 안내

공유 개발 DB는 NAS의 PostgreSQL 17이며, 트랙 간 통합 확인에 사용합니다. 일상 개발은 지금처럼 [자기 환경의 로컬 DB](isolated-development.md)에서 진행합니다. 접속에는 개인 계정, 서버 인증서, 허용된 네트워크 주소가 필요합니다.

## 준비

진민에게 다음을 받습니다.

| 항목 | 설명 |
|---|---|
| 서버 주소 | NAS의 Tailscale 주소. 저장소에 적지 않습니다 |
| 계정 | `dev_<GitLab 아이디>` |
| 비밀번호 | 개인별로 별도 전달 |
| 인증서 | `ruple-db.crt`. 서버 확인용이며 비밀값은 아닙니다 |

접속할 기기의 Tailscale 주소를 진민에게 먼저 알립니다. 등록되어야 접속할 수 있습니다.

## 연결 정보

| 항목 | 값 |
|---|---|
| 포트 | 5434 |
| SSL 모드 | `verify-full` |
| 스키마 | `app` |

| 트랙 | 접속할 수 있는 DB |
|---|---|
| A | `ruple_context` |
| B | `ruple_automation`, `ruple_interaction` |

## 연결 방법

`psql`로 확인합니다. 비밀번호는 입력 창에 넣습니다.

```bash
psql "host=<서버 주소> port=5434 dbname=<DB 이름> user=dev_<아이디> sslmode=verify-full sslrootcert=/절대경로/ruple-db.crt"
```

접속되면 다음 쿼리로 확인합니다. `ssl`이 `t`로 나와야 합니다.

```sql
SELECT current_user, current_database(), ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid();
```

DBeaver 같은 GUI 도구는 위 값을 입력하고, SSL 설정에서 SSL 사용을 켠 뒤 SSL 모드 `verify-full`, CA 인증서 `ruple-db.crt`를 지정합니다.

앱이나 스크립트에서는 연결 문자열을 사용합니다. 값은 Git 제외 파일이나 환경변수에만 둡니다.

```text
postgresql://dev_<아이디>:<비밀번호>@<서버 주소>:5434/<DB 이름>?sslmode=verify-full&sslrootcert=/절대경로/ruple-db.crt
```

`sslmode=require`로 낮추지 않습니다. 서버 확인이 빠집니다.

## 권한과 제한

- `app` 스키마의 데이터 읽기·쓰기만 가능합니다. 테이블 생성·변경·삭제는 할 수 없습니다.
- 다른 트랙의 DB에는 접속할 수 없습니다.
- 계정당 동시 연결은 3개입니다. 쿼리는 60초, 잠금 대기는 5초, 트랜잭션 유휴는 60초로 제한합니다.
- 합성 자료만 넣습니다. 실제 위치·차량·개인정보를 넣지 않습니다. 이 DB는 아직 백업하지 않습니다.
- 다른 개발자의 계정 이름과 접속 중인 DB는 서로 보입니다. 쿼리 내용은 보이지 않습니다.

## 스키마 변경

현재 세 DB의 `app` 스키마에는 테이블이 없습니다. 스키마는 [기존 절차](isolated-development.md)대로 자기 도메인 패키지의 Drizzle migration으로 작성하고 로컬에서 확인합니다. 🚧 공유 DB 적용 절차는 자동화 전이므로 진민에게 요청합니다.

## 문제 해결

| 오류 | 원인과 조치 |
|---|---|
| `no pg_hba.conf entry for host "<주소>"` | 표시된 주소가 등록되지 않았습니다. 그 주소를 진민에게 알립니다 |
| `pg_hba.conf rejects connection` | SSL 없이 접속했습니다. 연결 정보를 확인합니다 |
| `password authentication failed` | 계정 또는 비밀번호가 틀렸습니다 |
| `permission denied for database` | 자기 트랙의 DB가 아닙니다 |
| `permission denied for schema` 또는 `table` | 허용되지 않은 작업입니다 |
| `certificate verify failed`, `does not match host name` | 인증서 파일 경로와 서버 주소를 확인합니다 |
| 연결 시간 초과 | Tailscale 연결 상태를 확인합니다 |
| `canceling statement due to statement timeout` | 60초 제한을 넘었습니다. 쿼리를 줄입니다 |
| `too many connections for role` | 사용하지 않는 연결을 닫습니다 |

## 비밀번호 관리

비밀번호를 저장소, 이슈, 채팅, 로그에 남기지 않습니다. 유출이 의심되거나 교체가 필요하면 진민에게 요청합니다. 교체하면 기존 연결이 끊깁니다.
