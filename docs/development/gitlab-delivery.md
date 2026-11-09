# GitLab 배포 성공 후 GitHub 게시

GitLab에서 개발·검토·배포하고, 실제 배포에 성공한 커밋만 GitHub 기본 브랜치에 반영합니다. 2026-10-30 진민이 이 방식을 확인했습니다. 기존 GitHub 원본·GitLab 실행 사본 설계를 대체하며 상시 미러링과 양방향 동기화는 사용하지 않습니다.

목적은 GitLab에 개발 이력과 배포 책임을 두면서 GitHub에는 배포한 버전을 제공하는 것입니다. 업무 서비스·공개 계약·DB 소유권·기존 ARM64 k3s·Argo CD 배포 방향은 유지합니다. 이번 변경 범위는 배포 보조 도구·후속 작업 정의·인계 문서입니다. 실제 배포 완료와 진민의 결과 확인은 별도입니다.

## 저장소와 현재 범위

| 항목 | 기준 |
|---|---|
| 원본·개발·검토 | GitLab `external-project/Ruple`, 로컬 원격 `origin` |
| GitLab SSH 주소 | `ssh://git@gitlab.parasix.com:2222/external-project/Ruple.git` |
| 배포 실행 | GitLab 파이프라인과 기존 N100 Runner |
| 배포 후 게시 | GitHub `devdubu/ruple`, 로컬 보조 원격 `github` |
| 게시 브랜치 | GitLab 기본 브랜치와 같은 이름. 현재 기준 `master` |
| 실제 배포 명령·컨테이너·Runner 연결 | 🚧 아직 구현·연결하지 않음 |

`master`의 GitLab 최초 전송은 저장소 이전 작업이며 배포 성공 근거가 아닙니다. 공통 개발 기반은 `feat/foundation-workspace`에 있습니다. 기본 브랜치 통합과 실제 배포 연결은 별도입니다. 작업 브랜치의 최초 GitLab 전송은 이 기기의 푸시 보안 훅 오탐으로 차단됐으며, AI가 훅을 우회하거나 기존 공유 이력을 다시 쓰지 않습니다.

새 개발 환경은 GitLab에서 복제합니다. 기존 폴더는 `git remote -v`와 기본 브랜치의 추적 대상을 확인합니다. GitHub에 직접 개발 커밋을 추가하지 않습니다.

```sh
git clone ssh://git@gitlab.parasix.com:2222/external-project/Ruple.git ruple
cd ruple
git remote add github https://github.com/devdubu/ruple.git
git pull --ff-only
```

## 흐름과 성공 기준

```text
GitLab 보호된 기본 브랜치의 커밋
  │
  ├─ 검사·이미지 빌드 실패: 종료
  └─ 실제 배포 명령과 준비 상태 검증 [🚧 미구현]
       │
       ├─ 실패·중단: 성공 결과를 남기지 않음
       └─ 성공: 프로젝트·파이프라인·환경·커밋 기록
            │
            └─ github_after_deploy 작업
                 ├─ 결과 없음·값 불일치·허용하지 않은 참조: 전송 차단
                 ├─ 전송 실패: 경고로 남기고 후속 작업만 재시도
                 └─ 전송 성공: 같은 커밋으로 GitHub 기본 브랜치 갱신
```

`node tools/deployment/delivery.mjs deploy -- <명령> [인자...]`는 실제 배포 명령이 종료 코드 0으로 끝난 뒤에만 `local-artifacts/deployment/success.json`을 만듭니다. 시작 시 이전 결과를 지우므로 실패·중단 뒤 옛 성공 결과를 재사용하지 않습니다. 배포 전후 체크아웃 커밋과 추적 파일의 변경 여부도 확인합니다.

실제 배포 명령은 같은 커밋의 이미지 다이제스트를 배포하고 Argo CD 동기화·준비 상태·대표 경로까지 확인해야 합니다. 이미지 게시·GitOps 선언 변경만으로 성공하면 안 됩니다. 이 도구는 전달받은 명령의 성공을 확인하며 클러스터 준비 상태를 독자적으로 판정하지 않습니다.

`publish`는 성공 결과와 현재 GitLab 프로젝트·파이프라인·배포 환경·커밋을 대조한 뒤 해당 커밋을 명시적 참조로 푸시합니다. 최신 브랜치를 다시 가져오거나 다른 브랜치·태그를 함께 보내지 않습니다. 전체 Git 이력이 필요합니다. GitHub 브랜치는 배포한 커밋을 가리키며 부모 이력도 함께 보존됩니다. 보이는 모든 커밋이 각각 배포됐다는 뜻은 아닙니다.

## 실제 파이프라인 연결

`.gitlab/ci/github-after-deploy.yml`은 재사용할 후속 작업 정의입니다. 루트 `.gitlab-ci.yml`은 2026-11-09 이미지 게시 작업(`.gitlab/ci/images.yml`)만 불러오도록 만들었습니다. 실제 `deploy` 작업이 아직 없어 이 후속 작업은 연결하지 않았습니다. 아래는 연결 예시이며 실행 가능한 배포 파이프라인의 완료를 뜻하지 않습니다.

```yaml
include:
  - local: /.gitlab/ci/github-after-deploy.yml

stages: [verify, build, deploy]

variables:
  RUPLE_DEPLOY_ENVIRONMENT: ruple-dev

deploy:
  extends: .ruple-deploy
  environment:
    name: $RUPLE_DEPLOY_ENVIRONMENT
  script:
    # 🚧 이 파일은 아직 없습니다. 실제 배포·준비 상태 검증 명령 구현 후 연결합니다.
    - node tools/deployment/delivery.mjs deploy -- ./infra/deployment/deploy.sh
```

연결 시 실제 `verify`·`build` 검사를 정의하고 `deploy`가 이를 통과한 뒤 실행되게 합니다. 수동 배포라면 `deploy`의 작업 수준에 `when: manual`과 `allow_failure: false`를 함께 적용하고 후속 작업과 참조 조건을 일치시킵니다. 배포 템플릿은 매칭 규칙에서 `when`을 지정하지 않아 이 선택을 덮지 않습니다. 배포 실패를 허용하거나 후속 작업의 `needs`를 선택 사항으로 바꾸지 않습니다.

후속 작업은 보호된 기본 브랜치의 `push`·`web` 파이프라인만 허용합니다. `deploy` 성공에 의존하며 성공 결과 아티팩트를 전달받습니다. GitHub 전송은 자원 그룹으로 직렬화하고 실패 시 `allow_failure: true` 경고로 분리합니다. 배포 성공 결과는 유지되며 아티팩트 보존 기간 안에는 후속 작업만 재실행할 수 있습니다.

자원 그룹은 실행 순서를 최신순으로 보장하지 않습니다. 오래된 작업이 늦게 실행돼도 강제 푸시 없이 전송하므로 GitHub의 앞선 이력을 되돌리지 못합니다. 분기된 이력은 실패로 남기고 사람이 확인합니다. 의도한 롤백은 과거 커밋의 강제 푸시 대신 변경을 되돌리는 새 커밋을 검증·배포합니다.

## Runner와 인증정보

이미지 게시 작업은 2026-11-09 등록한 Ruple 프로젝트 Runner에서 `docker:28-cli` 이미지로 실행합니다. 이 Runner는 태그 `k8s`, 보호된 브랜치 전용, 프로젝트 잠금, 태그 없는 작업 거부로 설정했고 docker executor로 호스트 Docker를 사용합니다. 배포 후 GitHub 게시 작업에는 Node.js 24와 Git이 필요하며, 실행 이미지와 Runner 태그는 🚧 그 작업을 연결할 때 정합니다.

| GitLab CI/CD 변수 | 설정 |
|---|---|
| `RUPLE_DEPLOY_ENVIRONMENT` | 실제 배포 환경. 배포·후속 작업에서 동일하게 사용 |
| `RUPLE_GITHUB_TOKEN` | `devdubu/ruple` 전용 GitHub 토큰. Protected·Masked·Hidden 적용, 변수 확장 비활성화 |

GitHub 토큰은 Contents 읽기·쓰기와 `.github/workflows` 변경 전송을 위한 Workflows 읽기·쓰기가 필요합니다. 토큰은 대화·저장소·아티팩트에 넣지 않습니다. Git URL·명령 인자·credential helper에도 저장하지 않습니다. 임시 `GIT_ASKPASS` 파일은 환경변수만 참조하고 작업 종료 시 삭제합니다. 현재 인증정보 등록·실제 원격 게시 성공은 🚧 미확인입니다.

GitHub 푸시 후 기존 GitHub 품질 검사가 실행될 수 있습니다. 배포 책임은 GitLab에 유지하며 GitHub Actions에 중복 배포를 추가하지 않습니다.

## 기존 준비 기준과 남은 작업

- N100의 기본 빌드는 amd64, 기존 k3s의 목표는 arm64입니다. ARM64 빌드·실행 확인 전 배포 완료로 판정하지 않습니다.
- 이미지 저장소는 2026-11-09 진민 결정에 따라 내부 GitLab 레지스트리를 사용합니다. 레지스트리는 Tailscale 주소에서 HTTP로 응답하므로 Pi 노드에 레지스트리 미러 설정과 k3s 재시작이 필요합니다. 근거와 남은 확인은 [라즈베리파이 배포 기준](../infrastructure/pi-deployment.md)의 「실행 전 미정 사항」에 있습니다.
- 기존 `parasix` DB·PVC·Secret을 재사용하지 않습니다. Ruple 전용 자원·접근·라우팅·백업/복원을 먼저 정합니다.
- 컨테이너와 배포 선언은 [라즈베리파이 배포 기준](../infrastructure/pi-deployment.md)에 준비했습니다. 루트 파이프라인과 Runner는 이미지 게시까지 연결했습니다. 배포 명령·프로젝트 변수·클러스터 동기화는 아직 연결하지 않았습니다. 성공 처리만 하는 임시 배포 작업은 만들지 않습니다.
- 봉인 커밋에 진민의 암호가 필요하므로 파이프라인은 이미지 게시까지 담당합니다. 배포 확인은 봉인과 동기화 뒤 수동 작업으로 실행합니다.
- 실제 연결 뒤 성공 배포·실패 배포·GitHub 전송 실패와 재시도를 원격에서 검증합니다. 로컬 시험과 서버 배포 성공, 진민의 결과 확인은 구분합니다.

## 로컬 검증

```sh
node --test tools/deployment/*.test.mjs
HARNESS_BASE=ecba05b node harness/check.mjs
git diff --check
```

게시 시험은 임시 로컬 Git 저장소와 로컬 HTTP 인증 서버에서 실행하며 GitHub나 클러스터에 접근하지 않습니다. 정상 게시·불필요한 참조 제외·재시도, 실패·중단 뒤 결과 제거, 결과 누락·불일치, 허용하지 않은 참조, 배포 중 소스 변경, 인증 누락·실제 인증 요청, 오래된 작업의 되돌림 차단을 확인합니다. 시험 코드는 `tools/deployment/delivery.test.mjs`에 있으며 `pnpm check`와 `pnpm test:delivery`에 연결했습니다.

## 공식 근거

- [GitLab 작업 의존성](https://docs.gitlab.com/ci/yaml/#needs), [수동 작업](https://docs.gitlab.com/ci/jobs/job_control/): 배포 성공 의존·실행 조건·실패 처리
- [GitLab 자원 그룹](https://docs.gitlab.com/ci/resource_groups/), [CI/CD 변수](https://docs.gitlab.com/ci/variables/): 후속 작업 직렬화와 인증정보 설정
- [GitLab BuildKit](https://docs.gitlab.com/ci/docker/using_buildkit/), [Docker 다중 플랫폼 빌드](https://docs.docker.com/build/building/multi-platform/): Runner·대상 아키텍처 조건
- [Argo CD 배포 자동화](https://argo-cd.readthedocs.io/en/latest/user-guide/ci_automation/): 이미지·배포 선언·실제 동기화 구분
- [GitHub 전송 인증 권한](https://docs.gitlab.com/user/project/repository/mirror/push/#set-up-a-push-mirror-from-gitlab-to-github): 저장소·작업 흐름 전송 권한
