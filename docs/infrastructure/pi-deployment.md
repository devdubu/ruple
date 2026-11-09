# Ruple 라즈베리파이 배포 기준

Ruple은 기존 Pi k3s 클러스터에 전용 Argo CD 프로젝트와 `ruple-dev` 네임스페이스로 들어갑니다. 배포 선언은 이 저장소의 `infra/k8s/`에서 작성하고, 렌더링한 사본을 repair 저장소에 둡니다. Argo CD는 지금처럼 repair 저장소만 읽습니다. 저장소 준비와 repair 변경안은 끝났고, 아직 클러스터에는 적용하지 않았습니다.

- 분류·목적: 프로젝트. 이 작업이 끝나면 폰·차량·담당자가 같은 서버 주소로 Ruple을 확인할 수 있습니다.
- 기준일: 2026년 11월 1일. 2026년 11월 9일 이미지 저장소 결정을 반영했습니다.
- 이어짐: [k3s 실측 기준선](k3s-baseline-2026-10-27.md), [GitLab 배포 설계](../development/gitlab-delivery.md), [AA 확정본](../architecture/application-architecture.md)
- 근거: parasix-repair `main` `9d8528e`(2026-10-22)의 `infra/k8s`·`infra/pi`, n100a·n150·NAS의 2026-11-01 읽기 점검, parasix-homelab `master` `9f92e9c`(2026-10-20), 2026-11-09 Tailscale 경유 레지스트리·DNS 실측
- 확인 구분: 진민이 2026-11-01 별도 Argo 프로젝트와 렌더링 사본 방식을 승인했습니다. 2026-11-09 진민이 이미지 저장소를 공개 GHCR 대신 내부 GitLab 레지스트리와 기존 Runner로 정했습니다. repair 변경안은 AI 작성 초안이며 진민 검토 전입니다.
- 영향 범위: 이 저장소의 `infra/`, `.gitlab/ci/`. repair·homelab·클러스터는 변경하지 않았습니다.

## 흐름

```text
GitLab Ruple: 코드와 infra/k8s 배포 선언
  ├─ ARM64 이미지 빌드와 게시
  │    └─ 실패: 종료
  └─ 배포 선언에 이미지 다이제스트 고정, 커밋
       └─ 렌더링 사본을 repair 저장소 infra/k8s/ruple 에 커밋
            └─ 진민 봉인 커밋
                 └─ Argo CD 수동 동기화: ruple 프로젝트, ruple-dev
                      └─ pi-2의 web·context-api·automation-api·interaction-api
                           ├─ 내부 경로: web이 /services/* 를 각 API로 전달
                           └─ 외부 경로: ruple.parasix.com → n150 Traefik → Pi Traefik → web
                                └─ 준비 상태 확인
                                     ├─ 실패: 이전 사본으로 되돌려 다시 봉인·동기화
                                     └─ 성공: 같은 커밋을 GitHub에 게시
```

클러스터 규칙은 기존 플랫폼을 따릅니다. 자동 동기화와 prune은 사용하지 않고, 진민의 봉인이 덮은 커밋만 동기화합니다. 비밀값은 저장소에 두지 않습니다. 사본 방식을 택한 이유는 새 저장소 자격과 새 봉인 절차가 필요 없고, 외부 개발자가 쓰는 저장소를 클러스터 출처로 열지 않기 때문입니다. 배포마다 두 저장소에 커밋이 생기는 것은 감수합니다.

## 저장소가 제공하는 것

| 위치 | 내용 |
|---|---|
| `infra/deployment/Dockerfile` | API와 웹 이미지. 빌드 단계는 빌드 머신에서 실행하고 결과만 대상 플랫폼 이미지에 복사 |
| `infra/deployment/nginx.conf` | 정적 웹과 `/services/*` 동일 출처 전달 |
| `infra/deployment/build-images.sh` | 로컬 적재 또는 레지스트리 게시 |
| `infra/k8s/base` | Deployment·Service·NetworkPolicy |
| `infra/k8s/overlays/dev` | 네임스페이스, Ingress, 이미지 지정 |
| `infra/deployment/render-for-repair.sh` | 렌더링 사본을 repair 체크아웃에 기록 |
| `tools/deployment/set-images.mjs` | 게시 결과의 다이제스트로 overlay의 이미지 고정 |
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

## repair 변경안

변경안은 repair `main` `9d8528e` 기준의 패치입니다. repair 소관이므로 진민이 검토한 뒤 적용합니다. 저장소에는 포함하지 않습니다.

- `parasix-cluster`: AppProject `ruple` 추가. 대상은 `ruple-dev`만, 허용 자원은 Deployment·Service·NetworkPolicy·Ingress만, 클러스터 범위 자원 금지, 항상 켜진 deny 창과 수동 동기화, 봉인 strict
- `parasix-cluster`: 네임스페이스 `ruple-dev` 추가. 파드 보안 `restricted` 강제
- `parasix-cluster`: `sync`의 프로젝트와 출처 경로에 `ruple`, `infra/k8s/ruple` 추가
- `infra/check.mjs`: 프로젝트, 네임스페이스별 허용 종류, 출처 경로 추가
- `k8s-check.mjs`: Ruple 사본을 모델 사본 검사에서 분리하고 생성 출처 머리 확인
- `infra/k8s/apps/ruple-dev.yaml`, `infra/k8s/ruple/ruple-dev.yaml` 추가

패치 상태에서 `infra/check.mjs`(자기 시험 포함)와 `k8s-check.mjs`가 통과했습니다. `ruple-dev`에 Role, 값이 든 Secret, 고정하지 않은 이미지를 넣거나 다른 네임스페이스로 보내면 잡히는 것도 확인했습니다. `parasix-cluster`는 문법 검사만 통과했고 실제 실행은 하지 못했습니다. Kustomize를 렌더링 단계에서 끝내므로 Argo CD에는 일반 YAML 폴더로 보입니다.

## 첫 배포 절차

1. **Runner 준비:** 선행 조건의 Runner 조치를 마친 뒤 Protected 전용·전용 태그 Runner를 둡니다. buildx가 필요합니다.
2. **이미지 게시:** 루트 `.gitlab-ci.yml`에 `.gitlab/ci/images.yml`을 연결하고, 보호된 기본 브랜치 push로 `$CI_REGISTRY_IMAGE`에 게시합니다.
3. **이미지 고정:** 게시 작업 산출물 `local-artifacts/deployment/*.metadata.json`을 받아 `node tools/deployment/set-images.mjs <CI_REGISTRY_IMAGE 값>`을 실행하고 커밋합니다.
4. **repair 반영:** 패치를 적용하고 `infra/deployment/render-for-repair.sh <repair 체크아웃>`으로 사본을 갱신한 뒤 repair `main`에 올립니다. 패치에는 `parasix-k3s`의 레지스트리 HTTP 미러 설정과 `ruple-dev` 이미지 받기 자격 생성 절차가 들어갑니다. 자격 값은 진민이 화면에 표시하지 않고 입력합니다.
5. **플랫폼 설치:** 진민이 변경을 검토하고 `install-host`로 네 노드에 설치합니다. 레지스트리 설정을 읽도록 k3s를 `pi-2`부터 다시 시작하고 Pod 상태를 대조합니다. 이어서 `parasix-cluster plan`과 `apply`를 실행합니다.
6. **봉인:** 진민이 봉인 커밋을 만듭니다. 봉인 키가 있는 기기가 필요합니다.
7. **동기화:** `parasix-cluster sync`로 뿌리 앱과 `ruple-dev`를 동기화하고 `status`로 확인합니다.
8. **외부 경로:** n150 Traefik에 라우터를 추가합니다. `secure-headers@file`, `rate-limit@file`을 적용합니다.
9. **확인:** 공개 주소의 첫 화면과 `/services/context/health`를 확인합니다.

## 선행 조건

- **Runner 격리:** 2026-11-01 확인 결과 `n100a`의 Runner는 docker executor이고 작업 컨테이너에 호스트 Docker 소켓을 넘기며 전용 태그가 없습니다. 같은 호스트에 GitLab이 있습니다. 프로젝트에 push할 수 있는 사람은 CI 작업으로 호스트 권한을 얻어 GitLab과 CI 변수에 닿을 수 있습니다. Protected 전용으로 제한하거나 소켓을 제거하기 전에는 `.gitlab/ci/images.yml`을 연결하지 않습니다. 🚧 Runner의 Protected 설정은 GitLab 서버 쪽 값이라 확인하지 못했습니다.
- **Auto DevOps:** Ruple 프로젝트에는 루트 `.gitlab-ci.yml`이 없어도 Auto DevOps 파이프라인이 실행됩니다. 2026-11-01 push에서 컨테이너 스캔 작업이 실행된 것을 확인했습니다. 2026-11-02부터 11-05까지 두 트랙 담당자가 작업 브랜치를 push했으므로, 위 Runner 설정이 그대로라면 이미 외부 push가 호스트 Docker 권한을 가진 작업을 실행할 수 있는 상태입니다. 배포 작업보다 먼저 Ruple의 Auto DevOps를 끄고 Ruple 프로젝트에서 기존 Runner 사용을 끕니다. 기존 Runner 자체를 태그 지정 작업만 받게 바꾸면 태그 없이 실행되는 parasix-os CI가 함께 멈추므로, Runner 전체 설정은 Ruple 전용 Runner를 둔 뒤 정합니다. 🚧 그 기간의 작업이 이 Runner에서 실행됐는지는 확인하지 못했습니다.
- **평문 구간:** TLS는 n150 Traefik에서 끝나고 n150에서 Pi까지는 LAN 평문입니다. 인증을 연결하기 전에 이 구간의 TLS 또는 사설 터널을 정하고, Pi Traefik이 n150에서만 요청을 받게 제한합니다. n150의 Ruple 라우터에는 `secure-headers@file`과 `rate-limit@file`을 적용합니다.
- **이미지 고정:** 배포 선언은 다이제스트만 허용합니다. 레지스트리의 태그 보호와 보호 파이프라인 산출물을 다이제스트 출처로 사용합니다.
- **송신 경로:** 모든 Pod의 송신은 기본 거부이고 DNS와 web에서 API로 가는 경로만 열려 있습니다. DB나 외부 호출을 연결할 때 해당 목적지만 추가합니다.
- **토큰 범위:** `RUPLE_GITHUB_TOKEN`은 배포 후 게시 작업의 환경으로 범위를 제한합니다.

## 실행 전 미정 사항

- 🚧 인증: 개발 인증은 비운영 루프백에서만 허용합니다. 서버의 API는 `AUTH_MODE=deny`로 시작하며 업무 요청을 거부합니다. 대표 흐름을 서버에서 실행하려면 최소 인증을 먼저 연결해야 합니다. 그때 probe도 `/ready`로 옮기고, 외부 경로에서 `/ready`를 차단합니다.
- 이미지 저장소: 2026-11-09 진민이 내부 GitLab 레지스트리로 정했습니다. 레지스트리는 n100a의 Tailscale 주소 5050 포트에서 HTTP로 응답하며, 이 구간은 Tailscale(WireGuard)로 암호화됩니다. 근거는 homelab `servers/n100a/docker-compose.yml`의 `registry_external_url` 기록(포트 게시 `b887962`), 2026-11-09 Tailscale 경유 `/v2/` 요청의 401·`registry/2.0` 응답, parasix-os CI가 같은 Runner로 같은 레지스트리에 게시하는 전례입니다. Pi 노드는 Tailscale로 클러스터에 가입해 있어 n150 헤어핀 문제를 거치지 않습니다. containerd는 HTTP 레지스트리에 미러 설정이 필요하므로 repair `parasix-k3s`가 `registries.yaml`을 관리하도록 바꿉니다. 2026-11-09 `pi-2`·`pi-3` 호스트에서 Tailscale 경유 `/v2/` 요청이 401로 응답해 레지스트리까지 닿는 것을 확인했습니다. 🚧 containerd의 실제 pull은 미검증입니다. 🚧 `$CI_REGISTRY_IMAGE`에는 내부 주소가 들어가므로, 고정한 overlay를 GitHub 게시 대상에 그대로 둘지 repair 사본에만 둘지 정해야 합니다.
- 🚧 Runner: 동시 작업은 1개이고 태그가 없습니다. ARM64 빌드 시험과 전용 태그 지정이 남았습니다.
- 🚧 도메인과 외부 경로: `ruple.parasix.com`은 `*.parasix.com` 와일드카드로 공인 주소에 풀리고, n150 Traefik은 라우터가 없어 기본 인증서로 404를 냅니다(2026-11-09 실측). 라우터는 homelab `traefik/dynamic/routes-remote.yml`에 추가하고 인증서는 n150의 Let's Encrypt HTTP-01로 받습니다. 백엔드를 `pi-2`의 Tailscale 주소로 두면 DHCP 주소 변경 영향을 받지 않고 n150에서 Pi까지 구간도 암호화되므로 이 안을 검토합니다. 2026-11-09 n150에서 `pi-2`의 Tailscale 주소로 `Host: ruple.parasix.com` 요청을 보내 Pi Traefik의 404 응답을 받았습니다(Ingress 적용 전). Pi의 Traefik과 ServiceLB는 `pi-2`에만 떠 있습니다.
- 🚧 자원: `pi-2`의 메모리 여유는 2026-10-27 기준 약 2.5GiB이고 repair 서버 계획과 공유합니다. 전체 Pod의 requests·limits를 확인해야 합니다.
- 🚧 DB: 위치는 [NAS 전용 인스턴스](nas-database.md)로 정했습니다. 현재 API는 DB를 사용하지 않으므로 선언에 DB가 없습니다. 연결할 때 비밀 주입과 NAS 송신 경로를 추가합니다. 2026-11-09 `pi-2`·`pi-3` 호스트에서 NAS 5434 포트로 Tailscale·LAN 경로 모두 TCP 연결을 확인했습니다. Pod 송신 경로와 허용 목록에 들어간 주소는 미검증입니다.
- 🚧 k3s 내부망 전환: 2026-11-01 진민이 첫 배포 뒤로 미뤘습니다. agent의 서버 접속 주소를 Tailscale에서 LAN으로 바꾸는 repair 변경이며 D-infra-13을 바꿉니다. Pi 네 대의 주소 고정을 먼저 확인합니다.
- 🚧 차량 프로필: 현재 웹 이미지는 `phone` 프로필로 빌드합니다. 차량 호스트 배포는 별도입니다.

## 검증 명령

```bash
pnpm test:images
pnpm test:delivery
kubectl kustomize infra/k8s/overlays/dev
```

로컬 시험 통과는 클러스터 배포 성공이 아닙니다.
