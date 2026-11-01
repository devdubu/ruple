# Ruple 라즈베리파이 배포 기준

Ruple은 기존 Pi k3s 클러스터에 전용 Argo CD 프로젝트와 `ruple-dev` 네임스페이스로 들어갑니다. 배포 선언은 이 저장소의 `infra/k8s/`에서 관리합니다. 이미지와 배포 선언은 준비했지만, 클러스터 입구는 repair 플랫폼 변경이 필요하므로 아직 배포할 수 없습니다.

- 분류·목적: 프로젝트. 이 작업이 끝나면 폰·차량·담당자가 같은 서버 주소로 Ruple을 확인할 수 있습니다.
- 기준일: 2026년 11월 1일
- 이어짐: [k3s 실측 기준선](k3s-baseline-2026-10-27.md), [GitLab 배포 설계](../development/gitlab-delivery.md), [AA 확정본](../architecture/application-architecture.md)
- 근거: parasix-repair `main` `9d8528e`(2026-10-22)의 `infra/k8s`·`infra/pi`, parasix-homelab `master` `dfd4ae9`(2026-08-23)의 GitLab·Runner·Traefik 설정
- 확인 구분: 진민이 2026-11-01 별도 Argo 프로젝트 안을 승인했습니다. 세부 내용은 AI 작성 초안이며 클러스터에서 실행하지 않았습니다.
- 영향 범위: 이 저장소의 `infra/`, `.gitlab/ci/`. repair·homelab·클러스터는 변경하지 않았습니다.

## 흐름

```text
GitLab Ruple: 코드와 infra/k8s 배포 선언
  ├─ N100 Runner: 검사, ARM64 이미지 빌드, 이미지 게시
  │    └─ 실패: 종료
  └─ 배포 선언에 이미지 다이제스트 커밋
       └─ 진민 봉인 커밋
            └─ Argo CD 수동 동기화: ruple 프로젝트, ruple-dev
                 └─ pi-2의 web·context-api·automation-api·interaction-api
                      ├─ 내부 경로: web이 /services/* 를 각 API로 전달
                      └─ 외부 경로: ruple.parasix.com → n150 Traefik → Pi Traefik → web
                           └─ 준비 상태 확인 수동 작업
                                ├─ 실패: 이전 다이제스트로 되돌려 다시 동기화
                                └─ 성공: 같은 커밋을 GitHub에 게시
```

클러스터 규칙은 기존 플랫폼을 따릅니다. 자동 동기화와 prune은 사용하지 않고, 진민의 봉인이 덮은 커밋만 동기화합니다. 비밀값은 저장소에 두지 않습니다.

## 저장소가 제공하는 것

| 위치 | 내용 |
|---|---|
| `infra/deployment/Dockerfile` | API와 웹 이미지. 빌드 단계는 빌드 머신에서 실행하고 결과만 대상 플랫폼 이미지에 복사 |
| `infra/deployment/nginx.conf` | 정적 웹과 `/services/*` 동일 출처 전달 |
| `infra/deployment/build-images.sh` | 로컬 적재 또는 레지스트리 게시 |
| `infra/k8s/base` | Deployment·Service·NetworkPolicy |
| `infra/k8s/overlays/dev` | 네임스페이스, Ingress, 이미지 지정 |
| `tools/deployment/manifests.test.mjs` | 비루트·권한 제거·메모리 제한·기본 거부 등 선언 규칙 검사 |
| `.gitlab/ci/images.yml` | 이미지 게시 작업 정의. Runner 확인 후 루트 파이프라인에 연결 |

워커와 `ai-api`는 첫 배포에서 제외합니다. 워커는 처리할 작업이 없고, `ai-api`는 DGX Spark 대상입니다. 이미지가 네이티브 모듈을 포함하면 빌드가 실패하도록 검사하므로 amd64 Runner에서도 에뮬레이션 없이 ARM64 이미지를 만들 수 있습니다. 🚧 N100 Runner에서의 실제 빌드는 미검증입니다.

## 실측

`pnpm test:images`로 재현합니다. 이미지를 빌드해 `scripts/smoke_images.py`로 실행하며, 결과는 `local-artifacts/deployment/image-report.json`에 남습니다. 환경은 macOS arm64의 Docker 29.4.1입니다.

읽기 전용 파일 시스템, 권한 제거, 권한 상승 차단, 선언과 같은 메모리 제한에서 실행해 다음을 확인합니다.

- 웹 첫 화면과 임의 경로의 앱 진입
- `/services/*`를 거친 세 API의 health 응답
- 인증 전 API의 거부: `/ready` 503, 업무 경로 401, 문서·OpenAPI 404
- 허용하지 않은 `/services/*` 404, 보안 헤더, 버전 미노출
- 비루트 사용자, 환경 파일과 소스·개발 의존성 미포함
- 종료 신호에 따른 정상 종료

메모리 값은 소량의 health 요청 뒤 측정한 값입니다. 업무 부하에서의 사용량이 아니므로 기능을 연결한 뒤 다시 측정합니다.

## repair에 요청할 변경

현재 플랫폼은 repair 저장소만 출처로 허용합니다. 다음 변경은 repair 소관이며 진민의 검토와 네 노드 재설치가 필요합니다.

1. `parasix-cluster`에 AppProject `ruple` 추가: 대상은 `ruple-dev`만, 출처는 Ruple GitLab 저장소만, 클러스터 범위 자원과 Role·RoleBinding 금지, 항상 켜진 deny 창과 수동 동기화, 봉인 strict
2. `ruple-dev` 네임스페이스와 파드 보안 라벨 추가
3. `check.mjs`의 출처 조건과 `parasix-cluster sync`의 프로젝트 조건에 Ruple 앱 허용
4. `infra/k8s/apps`에 자식 Application 추가: 출처 경로 `infra/k8s/overlays/dev`
5. Argo CD의 Ruple 저장소 읽기 자격 추가
6. `ruple-dev`의 ResourceQuota 지정
7. 첫 동기화 후 Traefik에서 `web`으로 가는 NetworkPolicy 경로, DNS 송신, kubelet probe 확인

Kustomize 빌드는 기존 앱에서 쓰지 않았습니다. 🚧 Argo CD core에서의 렌더링과 봉인 규칙 적용을 확인해야 합니다.

## 선행 조건

- **Runner 격리:** `.gitlab/ci/images.yml`은 Protected 전용 Runner와 전용 태그를 확인하기 전에 파이프라인에 연결하지 않습니다. `n100a`의 Runner는 Docker 소켓을 쓰며 같은 호스트에 GitLab이 있습니다. 작업의 `rules`는 다른 브랜치가 정의한 작업을 막지 못하므로, 비보호 작업이 호스트 권한으로 GitLab과 보호 변수에 닿을 수 있습니다. 소켓을 쓰지 않는 BuildKit 또는 격리된 빌드 호스트도 함께 검토합니다.
- **평문 구간:** TLS는 n150 Traefik에서 끝나고 n150에서 Pi까지는 LAN 평문입니다. 인증을 연결하기 전에 이 구간의 TLS 또는 사설 터널을 정하고, Pi Traefik이 n150에서만 요청을 받게 제한합니다. n150의 Ruple 라우터에는 `secure-headers@file`과 `rate-limit@file`을 적용합니다.
- **이미지 고정:** 배포 선언은 다이제스트만 허용합니다. 레지스트리의 태그 보호와 보호 파이프라인 산출물을 다이제스트 출처로 사용합니다.
- **송신 경로:** 모든 Pod의 송신은 기본 거부이고 DNS와 web에서 API로 가는 경로만 열려 있습니다. DB나 외부 호출을 연결할 때 해당 목적지만 추가합니다.
- **토큰 범위:** `RUPLE_GITHUB_TOKEN`은 배포 후 게시 작업의 환경으로 범위를 제한합니다.

## 실행 전 미정 사항

- 🚧 인증: 개발 인증은 비운영 루프백에서만 허용합니다. 서버의 API는 `AUTH_MODE=deny`로 시작하며 업무 요청을 거부합니다. 대표 흐름을 서버에서 실행하려면 최소 인증을 먼저 연결해야 합니다. 그때 probe도 `/ready`로 옮기고, 외부 경로에서 `/ready`를 차단합니다.
- 🚧 이미지 저장소: GitLab Container Registry 접근과 pull 인증
- 🚧 Runner: executor, tag, buildx 사용 여부. homelab 설정에는 `n100a`의 Docker 소켓 연결만 확인됩니다. `config.toml`은 저장소에 없습니다.
- 🚧 도메인과 외부 경로: `ruple.parasix.com` 확정, n150 Traefik 경로, Pi Traefik 진입. repair의 외부 경로(R-5)도 완료 기록이 없습니다.
- 🚧 자원: `pi-2`의 메모리 여유는 2026-10-27 기준 약 2.5GiB이고 repair 서버 계획과 공유합니다. 전체 Pod의 requests·limits를 확인해야 합니다.
- 🚧 DB: 위치는 [NAS 전용 인스턴스](nas-database.md)로 정했습니다. 현재 API는 DB를 사용하지 않으므로 선언에 DB가 없습니다. 연결할 때 비밀 주입과 NAS 송신 경로를 추가합니다.
- 🚧 차량 프로필: 현재 웹 이미지는 `phone` 프로필로 빌드합니다. 차량 호스트 배포는 별도입니다.

## 검증 명령

```bash
pnpm test:images
pnpm test:delivery
kubectl kustomize infra/k8s/overlays/dev
```

로컬 시험 통과는 클러스터 배포 성공이 아닙니다.
