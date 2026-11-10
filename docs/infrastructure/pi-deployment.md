# Ruple 라즈베리파이 배포 기준

Ruple은 기존 Pi k3s 클러스터에 전용 Argo CD 프로젝트와 `ruple-dev` 네임스페이스로 들어갑니다. 배포 선언은 이 저장소의 `infra/k8s/`에서 작성하고, 렌더링한 사본을 repair 저장소에 둡니다. Argo CD는 지금처럼 repair 저장소만 읽습니다. repair 변경은 2026-11-09 병합해 클러스터에 적용했고(네임스페이스·AppProject·레지스트리 미러·이미지 받기 자격), 이미지 게시 Runner를 격리했습니다. 같은 날 이미지 게시, 사본 작성, 외부 경로 연결을 마쳤고, 2026-11-10 첫 동기화로 첫 배포를 끝냈습니다. `https://ruple.parasix.com`에서 첫 화면과 세 API의 health 응답을 확인했습니다. 남은 일은 DB 연결과 인증 연결 전 접근 범위 재검토 등이며 [선행 조건](#선행-조건)과 [실행 전 미정 사항](#실행-전-미정-사항)에 적었습니다.

- 분류·목적: 프로젝트. 이 작업이 끝나면 폰·차량·담당자가 같은 서버 주소로 Ruple을 확인할 수 있습니다.
- 기준일: 2026년 11월 1일. 2026년 11월 9일 이미지 저장소 결정, 클러스터 적용, Runner 격리를 반영했고, 2026년 11월 10일 첫 배포 결과를 반영했습니다.
- 이어짐: [k3s 실측 기준선](k3s-baseline-2026-10-27.md), [GitLab 배포 설계](../development/gitlab-delivery.md), [AA 확정본](../architecture/application-architecture.md)
- 근거: parasix-repair `main` `9d8528e`(2026-10-22)의 `infra/k8s`·`infra/pi`, n100a·n150·NAS의 2026-11-01 읽기 점검, parasix-homelab `master` `9f92e9c`(2026-10-20), 2026-11-09 Tailscale 경유 레지스트리·DNS 실측, parasix-repair `main` `0fa07dd`의 실행 기록 `infra/pi/runs/2026-11-09-ruple-dev.md`, 2026-11-09 GitLab 프로젝트·Runner 설정 조회, parasix-repair 봉인 커밋 `3fa1ab0`, 같은 실행 기록에 repair 커밋 `0207112`로 더한 첫 배포 절, parasix-homelab `master` `213c64a`(Ruple 라우터)·`c68fd4c`(TLS-ALPN 전환), 2026-11-10 공개 주소 점검(2026-11-09 23:55Z)
- 확인 구분: 진민이 2026-11-01 별도 Argo 프로젝트와 렌더링 사본 방식을 승인했습니다. 2026-11-09 진민이 이미지 저장소를 공개 GHCR 대신 내부 GitLab 레지스트리로 정했습니다. 같은 날 진민이 repair 변경을 검토·병합하고 직접 적용했으며, Runner 격리안(전용 프로젝트 Runner, 트랙 담당자 Developer 역할)을 승인했습니다. 진민이 Windows 개발 PC의 봉인 키 추가(repair D-infra-28), n150 인증서 발급의 TLS-ALPN 전환과 80 포트 미개방을 정했고, 봉인과 동기화를 직접 실행했습니다.
- 영향 범위: 이 저장소의 `infra/`, `.gitlab/ci/`, 루트 `.gitlab-ci.yml`, GitLab Ruple 프로젝트의 Runner·멤버 설정. repair와 클러스터 변경은 repair 저장소에 기록합니다.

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
| `.gitlab/ci/images.yml` | 이미지 게시 작업 정의. 루트 `.gitlab-ci.yml`이 불러오며 태그 `k8s` Runner에서 실행 |

워커와 `ai-api`는 첫 배포에서 제외합니다. 워커는 처리할 작업이 없고, `ai-api`는 DGX Spark 대상입니다. 이미지가 네이티브 모듈을 포함하면 빌드가 실패하도록 검사하므로 amd64 Runner에서도 에뮬레이션 없이 ARM64 이미지를 만들 수 있습니다. 2026-11-09 N100 Runner의 첫 `master` 파이프라인에서 네 이미지를 빌드·게시했습니다(게시 작업 147초). 2026-11-10 첫 동기화에서 네 이미지가 `pi-2`에서 실행되는 것을 확인했습니다(재시작 0).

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

패치 상태에서 `infra/check.mjs`(자기 시험 포함)와 `k8s-check.mjs`가 통과했습니다. `ruple-dev`에 Role, 값이 든 Secret, 고정하지 않은 이미지를 넣거나 다른 네임스페이스로 보내면 잡히는 것도 확인했습니다. 작성 당시 `parasix-cluster`는 문법 검사만 통과했고, 2026-11-09 진민이 병합 후 클러스터에 적용했습니다. Kustomize를 렌더링 단계에서 끝내므로 Argo CD에는 일반 YAML 폴더로 보입니다.

## 첫 배포 절차

1. **Runner 준비:** 2026-11-09 완료. 선행 조건의 Runner 격리를 마치고 Ruple 프로젝트 Runner(태그 `k8s`)를 n100a의 기존 Runner 컨테이너에 등록했습니다. 작업 이미지 `docker:28-cli`의 buildx를 사용합니다.
2. **이미지 게시:** 루트 `.gitlab-ci.yml`이 `.gitlab/ci/images.yml`을 불러옵니다. 보호된 기본 브랜치 push로 `$CI_REGISTRY_IMAGE`에 게시합니다. 2026-11-09 `8c650b7`의 파이프라인에서 첫 게시를 마쳤습니다.
3. **이미지 고정:** 게시 작업 산출물 `local-artifacts/deployment/*.metadata.json`을 받아 `node tools/deployment/set-images.mjs <CI_REGISTRY_IMAGE 값>`을 실행하고 커밋합니다. 2026-11-09 `8c650b7` 빌드의 다이제스트로 고정했고, 네 다이제스트가 레지스트리의 같은 태그 다이제스트와 일치하는 것을 확인했습니다.
4. **repair 반영:** repair 변경(AppProject·네임스페이스·`parasix-k3s`의 레지스트리 HTTP 미러·이미지 받기 자격 실행기)은 2026-11-09 병합했습니다. 이미지를 고정한 뒤 `infra/deployment/render-for-repair.sh <repair 체크아웃>`으로 사본을 만들고 자식 앱과 함께 repair `main`에 올립니다. 2026-11-09 첫 사본과 자식 앱을 repair `main`에 병합했습니다.
5. **플랫폼 설치:** 2026-11-09 완료. 진민이 repair RUNBOOK 24-1 ~ 24-4를 실행했습니다(`install-host` pi-1·pi-2, `pi-2` 레지스트리 미러와 k3s 재시작, `parasix-cluster apply`, 이미지 받기 자격). 기록은 repair `infra/pi/runs/2026-11-09-ruple-dev.md`에 있습니다.
6. **봉인:** 2026-11-09 완료. 진민이 Windows 개발 PC에서 repair 봉인 커밋 `3fa1ab0`을 만들었습니다. 봉인 키는 맥과 Windows 개발 PC 두 개이며(repair D-infra-28), 절차는 repair RUNBOOK 16(맥)과 16-1(Windows)에 있습니다.
7. **동기화:** 2026-11-10 완료. 진민이 `parasix-cluster sync`를 두 번 실행해 뿌리 앱과 `ruple-dev`를 차례로 동기화했습니다. 앱 목록(`kubectl get applications`)에서 앱 여섯이 모두 Synced·Healthy였고 비교 커밋은 봉인 커밋이었습니다. `ruple-dev` 파드 넷은 그때 `pi-2`에서 Running이었고 재시작은 0이었습니다. 이미지는 HTTP 레지스트리에서 받았고, 이벤트에 받은 시간이 남은 API 이미지 셋은 8초 안팎이 걸렸습니다.
8. **외부 경로:** 2026-11-09 완료. homelab `traefik/dynamic/routes-remote.yml`에 라우터를 추가하고 `secure-headers@file`, `rate-limit@file`을 적용했습니다. 백엔드는 `pi-2`의 Tailscale 주소입니다. 인증서는 n150 Let's Encrypt의 TLS-ALPN(443) 방식으로 받으며 80 포트는 열지 않습니다.
9. **확인:** 2026-11-10 08:55(한국 시각, 2026-11-09 23:55Z) 공개 주소에서 첫 화면 200과 인증서 검증 통과, 세 API의 `/services/*/health` 200, `/services/context/ready` 503(`AUTH_MODE=deny`에 따른 의도된 거부), 허용하지 않은 `/services/*` 404, HSTS·CSP·`X-Frame-Options: DENY`·`nosniff` 헤더와 서버 버전 미노출을 확인했습니다.

## 선행 조건

- **Runner 격리:** `n100a`의 기존 인스턴스 Runner는 docker executor이고 작업 컨테이너에 호스트 Docker 소켓을 넘기며, 태그 없는 작업과 보호되지 않은 브랜치를 받습니다(2026-11-01 확인, 2026-11-09 설정 파일로 재확인). 같은 호스트에 GitLab이 있어 이 Runner에서 작업을 실행할 수 있는 사람은 호스트 권한을 얻어 GitLab과 CI 변수에 닿을 수 있습니다. 2026-11-09 다음과 같이 격리했습니다.
  - Ruple 프로젝트에서 인스턴스·그룹 Runner를 껐습니다.
  - Ruple 전용 프로젝트 Runner를 등록했습니다. 태그 `k8s`, 보호된 브랜치 전용, 프로젝트 잠금, 태그 없는 작업 거부입니다. 이 Runner도 호스트 Docker 소켓을 사용합니다.
  - 두 트랙 담당자의 역할을 Developer로 바꿨습니다. Ruple 멤버 중 보호된 `master`에 push·병합할 수 있는 사람은 프로젝트 책임자뿐이므로(GitLab 인스턴스 관리자 계정은 별도), 소켓을 쓰는 작업은 검토를 거쳐 `master`에 들어간 정의만 실행됩니다.
  - 두 담당자 계정의 새 프로젝트·그룹 생성을 막아, 다른 프로젝트를 만들어 기존 인스턴스 Runner에 닿는 경로도 닫았습니다.
  - 🚧 기존 인스턴스 Runner의 소켓 분리는 homelab 쪽 과제로 남았습니다. 작업 브랜치와 머지 리퀘스트용 검사 Runner(소켓 없음)도 아직 없습니다.
- **Auto DevOps:** 2026-11-01 push에서 Auto DevOps 파이프라인 4개가 기존 인스턴스 Runner에서 실행됐습니다. 2026-11-09 확인 시 프로젝트의 Auto DevOps는 꺼져 있고, 11-01 이후 만들어진 파이프라인은 없습니다. 11-02부터 11-05까지 작업 브랜치 push로 실행된 작업도 없습니다. 그때 레지스트리에 남은 Auto DevOps 이미지 저장소 2개(`master`, `feat-deployment-foundation`)는 배포에 쓰지 않습니다. 🚧 삭제 여부는 프로젝트 책임자가 정합니다.
- **평문 구간:** TLS는 n150 Traefik에서 끝납니다. 2026-11-09 백엔드를 `pi-2`의 Tailscale 주소로 두어 n150에서 Pi까지는 Tailscale(WireGuard)로 암호화됩니다. 평문 HTTP는 n150과 `pi-2` 각 호스트 안에서만 보입니다(2026-11-10 기준 Ruple 파드는 모두 `pi-2`에 있습니다). n150의 Ruple 라우터에는 `secure-headers@file`과 `rate-limit@file`을 적용했습니다. 🚧 Pi Traefik이 n150에서만 요청을 받게 하는 제한은 아직 없으며, 인증을 연결하기 전에 접근 범위와 함께 정합니다.
- **이미지 고정:** 배포 선언은 다이제스트만 허용합니다. 레지스트리의 태그 보호와 보호 파이프라인 산출물을 다이제스트 출처로 사용합니다.
- **송신 경로:** 모든 Pod의 송신은 기본 거부이고 DNS와 web에서 API로 가는 경로만 열려 있습니다. DB나 외부 호출을 연결할 때 해당 목적지만 추가합니다.
- **토큰 범위:** `RUPLE_GITHUB_TOKEN`은 배포 후 게시 작업의 환경으로 범위를 제한합니다.

## 실행 전 미정 사항

- 🚧 인증: 개발 인증은 비운영 루프백에서만 허용합니다. 서버의 API는 `AUTH_MODE=deny`로 시작하며 업무 요청을 거부합니다. 대표 흐름을 서버에서 실행하려면 최소 인증을 먼저 연결해야 합니다. 그때 probe도 `/ready`로 옮기고, 외부 경로에서 `/ready`를 차단합니다.
- 이미지 저장소: 2026-11-09 진민이 내부 GitLab 레지스트리로 정했습니다. 레지스트리는 n100a의 Tailscale 주소 5050 포트에서 HTTP로 응답하며, 이 구간은 Tailscale(WireGuard)로 암호화됩니다. 근거는 homelab `servers/n100a/docker-compose.yml`의 `registry_external_url` 기록(포트 게시 `b887962`), 2026-11-09 Tailscale 경유 `/v2/` 요청의 401·`registry/2.0` 응답, parasix-os CI가 같은 Runner로 같은 레지스트리에 게시하는 전례입니다. Pi 노드는 Tailscale로 클러스터에 가입해 있어 n150 헤어핀 문제를 거치지 않습니다. containerd는 HTTP 레지스트리에 미러 설정이 필요하므로 repair `parasix-k3s`가 `registries.yaml`을 관리하며, 2026-11-09 `pi-2`에 적용했습니다. 2026-11-09 `pi-2`·`pi-3` 호스트에서 Tailscale 경유 `/v2/` 요청이 401로 응답해 레지스트리까지 닿는 것을 확인했습니다. 같은 날 `pi-2`에서 배포 토큰으로 web 이미지의 pull 토큰 발급이 200으로 응답했습니다. 그때 web 이미지 저장소는 아직 없었습니다. 2026-11-10 첫 동기화에서 containerd가 미러 설정으로 HTTP 레지스트리의 이미지를 받았습니다. 받은 이벤트가 남은 것은 API 이미지 셋이고, web은 Running 상태로 미루어 확인했습니다. 고정한 overlay에는 `$CI_REGISTRY_IMAGE`의 내부 주소가 들어갑니다. 2026-11-09 진민이 사본 추적을 위해 고정값을 이 저장소 `master`에 커밋하기로 정했습니다. 🚧 GitHub 게시 때 이 overlay를 그대로 공개할지는 게시 작업을 연결할 때 정합니다.
- 🚧 Runner: 동시 작업은 n100a의 Runner 전체에서 1개라 다른 프로젝트 작업과 차례를 기다립니다. N100에서의 ARM64 빌드와 HTTP 레지스트리 게시는 2026-11-09 첫 `master` 파이프라인에서 성공했습니다. 지금은 문서만 바꾼 커밋을 포함해 `master`의 모든 커밋이 이미지를 다시 만듭니다.
- 도메인과 외부 경로: 2026-11-09 연결했습니다. `ruple.parasix.com`은 `*.parasix.com` 와일드카드로 공인 주소에 풀리고, 라우터 추가 전에는 n150 Traefik이 기본 인증서로 404를 냈습니다. 라우터는 homelab `traefik/dynamic/routes-remote.yml`에 추가했고(`213c64a`), 백엔드는 DHCP 주소 변경 영향을 받지 않고 n150에서 Pi까지 구간도 암호화되는 `pi-2`의 Tailscale 주소로 정했습니다. 인증서는 당초 HTTP-01로 받을 계획이었으나 인터넷에서 n150의 80 포트가 닿지 않아 n150의 발급·갱신이 실패하고 있었으므로, 진민의 결정으로 TLS-ALPN(443)으로 바꿨습니다(`c68fd4c`). 80 포트는 열지 않습니다. Pi의 Traefik과 ServiceLB는 `pi-2`에만 떠 있습니다.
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
