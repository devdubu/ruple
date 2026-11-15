# 2026-11-15 트랙 A·B 통합과 화면 정리 인계

2026-11-15 하루 동안 머지 리퀘스트(MR) 6건을 master에 병합했습니다. 트랙 B 앱 API와 화면, 트랙 A 추천 고도화, 화면 그림·아이콘 정리, 결함 수정 3건이 들어갔습니다. 기준 커밋은 `cb0ecb2`입니다.

배포는 아직 하지 않았습니다. 배포 전에 웹 데이터 모드를 정하고 Argo CD를 수동으로 동기화해야 합니다(6.1절). 화면 2차 정리 1건은 `feat/ui-visual-polish-2` 브랜치에 있고 병합 전입니다.

## 1. 기준 상태

| 구분 | 상태 | 근거 |
|---|---|---|
| master | `cb0ecb2` (2026-11-15 15:57, !17 병합) | `git log origin/master` |
| 배포 사이트 `ruple.parasix.com` | 2026-11-09 빌드, 오늘 병합분 미반영 | Argo CD 수동 동기화 전 |
| 화면 2차 정리 | `feat/ui-visual-polish-2`, 병합 전 | 3.5절 |
| 공개 계약 등록 | 변경 없음. 초안(`contracts/drafts/`)만 갱신 | 4절 |

처음 읽는 사람은 이 문서, [개발자 인계 기준](../development/developer-handoff.md), [작업 흐름](../governance/workflow.md) 순서로 읽습니다.

## 2. 오늘 병합한 머지 리퀘스트

| 순서 | MR | 브랜치 | 병합 | 주요 내용 | 담당 범위 |
|---|---|---|---|---|---|
| 1 | !11 | `feat/track-b-app-api` | 09:14 | 트랙 B 앱 API, 폰·차량 화면, 차량 절반 폭 배치. 통합 점검에서 고친 3건 포함 | 트랙 B |
| 2 | !14 | `fix/track-b-integration-display` | 09:37 | 트랙 A에서 승인한 루틴을 트랙 B 화면에 쉬운 말로 표시 | 트랙 B 화면 |
| 3 | !15 | `fix/track-b-db-tests-and-cancel-owner` | 13:05 | DB 시험 기대값 보정, 차량 작업 취소·보고 권한 검사 | 트랙 B 서버 |
| 4 | !13 | `feat/context-ai` | 13:09 | 반응에 맞춘 재추천, 출근 요일 학습, 단정 줄이기, A·B 흐름 대조 | 트랙 A |
| 5 | !16 | `feat/ui-visual-polish` | 15:57 | 화면을 그림·아이콘 위주로 정리(1차) | 공통·트랙 A·B 화면 |
| 6 | !17 | `fix/guidance-hold-by-alert` | 15:57 | 열린 알림이 같은 차량의 길안내를 막던 결함 수정 | 트랙 B 서버 |

!13은 트랙 A 담당자(GitLab `Chanho`, 커밋 작성자 이름 YUCHANHO)의 작업이고, 병합 전에 진민 쪽에서 점검·시험했습니다. !11은 트랙 B 담당자(GitLab `illilili`)의 커밋 26건(병합 커밋 1건 별도) 위에 진민의 통합 수정 3건을 더한 것입니다. !14·!15·!16·!17은 진민이 작성했습니다(Claude Code 작업).

## 3. 변경 상세

### 3.1 회차 계획 규칙 (!11, !15)

- 규칙: 주간·주기 일정의 루틴은 로컬 날짜당 회차를 하나만 둡니다. 한 번 일정(once)은 예정 시각 자체가 회차입니다. 끝났거나 취소·건너뛴 회차는 같은 날 다시 잡지 않습니다. 루틴 수정·끄기(`routine_changed`)나 삭제(`routine_deleted`)로 닫힌 날만 다시 계획합니다.
- 위치: `packages/automation/server/src/routines/planning.ts`(`nextPlannableDueAt`), `domain/schedule.ts`(`occurrenceKey`, `nextFreeDueAt`). 루틴 서비스와 판정 루프가 같은 함수를 씁니다.
- 바로잡은 현상: 끝났거나 취소·건너뛴 회차가 같은 날 다시 계획되었습니다.
- !15에서 이 규칙에 맞게 DB 시험 기대값을 고쳤습니다(`drizzle-store.test.ts`).

### 3.2 단독 실행 개발 신원 (!11)

`tools/development/cli.mjs`의 `childEnvironment`가 트랙 B 단독 실행에 개발용 기기·차량 ID(`DEV_DEVICE_ID`, `DEV_VEHICLE_ID`)와 서비스 서로의 주소(`INTERACTION_API_URL`, `AUTOMATION_API_URL`)를 넣습니다. 전에는 차량 화면 요청이 400으로 실패했습니다.

### 3.3 차량 작업 취소·보고 권한 (!15)

- 취소 요청은 작업 주인 또는 서버 사이 호출(개발 신원은 서버 사이 호출의 대역)만 할 수 있습니다.
- 차량 보고는 그 작업의 차량만 할 수 있습니다.
- 위치: `packages/interaction/server/src/service.ts`(`cancelRequest`, `reportVehicleAction`), `apps/interaction-api/src/dispatch/dispatch.module.ts`

### 3.4 길안내 보류 규칙 (!17)

- 규칙: 한 차량에는 길안내 하나만 보냅니다. 같은 차량의 다른 길안내가 끝날 때까지 다음 길안내는 `due`(화면 "요청 준비 중")로 기다립니다.
- 결함: 이 판단이 알림(장주기·정비)까지 셌습니다. 알림은 폰에 전달되면 사용자가 처리할 때까지 열려 있어서, 그동안 그 차량의 길안내가 모두 멈췄습니다. API 모드에는 "다녀왔어요"가 없어 데모에서 쉽게 재현됩니다.
- 수정: `listActiveExecutionsForVehicle`이 차량에 보낸 건(`vehicle_action_ref` 있음)만 셉니다. DB 저장소와 메모리 저장소를 함께 고쳤습니다.
- 확인: 시험 2건(메모리, 실제 DB)이 수정 전 실패, 수정 후 통과합니다. 로컬 스택에서 세차 알림이 열린 상태로 새 길안내를 넣자 워커가 한 판정 주기 안에 보냈습니다(판정 요약 `due 1`, `requested 1`, `held 0`).

### 3.5 화면 정리 (!16, 2차는 병합 전)

사용자 요청은 "글이 많으면 피곤하니 아이콘·사진·그림 위주로"였습니다. 목업 확인 후 아래 방향으로 정리했습니다.

| 구분 | 1차 (!16, 병합) | 2차 (`feat/ui-visual-polish-2`, 병합 전) |
|---|---|---|
| 공통 | 트랙 A 일러스트와 그림 도구(`placeArt`, `Art`, `WeekdayDots`, `CycleRing`)를 `packages/presentation`으로 이동. `HomeCard`에 선택 속성 `art` 추가. 상태·장소 아이콘 9종 추가(`icons.ts`) | 정비 답·장소 관리용 아이콘 7종 추가 |
| 루틴 | 알람형 카드(그림, 큰 시각, 요일 칩, 다음 실행 오늘·내일·날짜). 라벨 행 제거 | 목적지 선택 목록과 선택 칸에 장소 그림 |
| 실행·알림 | 상태 알약(`statusTone` 6묶음: 대기, 진행, 완료, 멈춤(취소·만료·취소 요청 중), 문제(실패·확인 안 됨), 미룸). 차량 확인 화면 큰 그림, 장소 이름에 맞춘 "로/으로" | 해당 없음 |
| 홈 | 폰 홈 카드 그림, 이름 붙은 요일 칩. 차량은 시각 옆 작은 칩 | 해당 없음 |
| 트랙 A 추천 | 제목 아래 설명 제거 | 정비 확인 답을 아이콘 타일로, 장소 관리를 한 줄과 아이콘 버튼으로, 출근 미리보기의 같은 안내 문장 중복 제거, 하단 문장 링크를 아이콘 버튼으로 |
| 문구 제거 | 기능 화면의 제목 아래 설명 줄(개발용 미리보기 화면 `apps/web/src/dev/ui-preview.tsx`는 제외), "방문 확인은 준비 중이에요", "내비 화면으로 넘어가면…", "수정·추가·삭제는 휴대폰에서…" | 해당 없음 |

차량 화면 제약:

- 가로 차량 홈(1080×600)은 스크롤 없이 한 화면에 들어가야 합니다(`foundation.spec.ts`). 그래서 차량 홈 카드에는 그림을 넣지 않았습니다.
- 차량 홈 요일 칩 글자는 11px입니다. 차량 작은 글자 토큰(`--font-size-sm: 1.125rem`, 18px, `packages/presentation/src/styles.css` 112행)보다 작습니다. 칩을 키우면 홈이 스크롤됩니다.
- 절반 폭 차량 창(540px)에서는 루틴 "건너뛰기" 버튼을 아랫줄 전체 폭으로 내립니다.

화면의 접근성 이름(버튼·링크 이름)은 그대로 두었습니다. 기존 시험과 음성 조작이 그 이름을 씁니다.

## 4. 계약 영향

- 등록된 공개 계약(`contracts/catalog.json`)은 바꾸지 않았습니다.
- !11이 트랙 B 초안 3종을 갱신했습니다: `contracts/drafts/automation-executions`, `automation-routines`(README만), `interaction-dispatch`.
- !13이 트랙 A 초안을 갱신했습니다: `contracts/drafts/context-place-check`, `context-proposal-response`, `context-routine-approval-request`, `context-routine-proposal`, `context-routine-reaction` 5종.
- !14·!15·!16·!17은 계약 파일을 바꾸지 않았습니다.
- 공통 영역인 `packages/presentation`이 바뀌었습니다(!16, 2차). 기존 호출은 그대로 동작하지만 양쪽 담당자의 확인 대상입니다.

## 5. 검증

| 대상 커밋 | 점검 | 결과 |
|---|---|---|
| `06c449a` (!13 병합 시점 master) | lint·typecheck·test·build | 19개 프로젝트 통과 |
| `06c449a` | `node harness/check.mjs` | 통과(646개 파일) |
| `06c449a` | 계약 검사·도구 시험 | 계약 2건 통과, 도구 시험 통과 |
| `06c449a` | 실제 DB 시험(트랙 A·B 서버) | 421건 통과 |
| `06c449a` | 종단 간 시험(E2E, Playwright) | 13건 통과, 3건 실패(기존 결함, 6.4절) |
| `06a0af7` (!16) | lint·typecheck·test·build, 하네스, E2E | 19개 통과, 645개 파일 통과, E2E 13건 통과·3건 기존 실패 |
| `055c366` (!17) | automation 3개 프로젝트, 실제 DB 시험, 하네스 | 통과, 646개 파일 통과, 워커 실기 확인(3.4절) |
| `a781738` (2차, 원 커밋) | lint·typecheck·test·build, 하네스, E2E | 19개 통과, 645개 파일 통과, E2E 13건 통과·3건 기존 실패 |
| `be071f0` (2차를 `cb0ecb2` 위로 옮긴 커밋) | lint·typecheck·test·build, 하네스, E2E | 19개 통과, 646개 파일 통과(이 문서 포함 작업 트리), E2E 13건 통과·3건 기존 실패 |

E2E 실패 3건은 master에서도 같은 행(`apps/web/e2e/foundation.spec.ts` 29·45·149행)에서 같은 이유로 실패합니다.

검증 범위의 한계:

- 기준 커밋 `cb0ecb2` 자체는 따로 돌리지 않았습니다. `be071f0`이 `cb0ecb2`에 2차 화면 정리만 더한 커밋이라 그 결과로 대신합니다.
- `055c366`(!17)은 부모 `06c449a` 위에서 검증했습니다. !16과 겹치는 파일은 없습니다.
- `be071f0`에는 실제 DB 시험을 돌리지 않았습니다. 2차는 화면 파일만 바꿨고, DB 시험은 데모용 로컬 DB를 건드리기 때문입니다(6.4절 3번).

브라우저 확인(API 모드, 실제 로컬 DB):

- 폰 375·320px, 차량 1080×600·540×600에서 화면 밖으로 넘치는 요소가 없습니다.
- 가로 차량 홈은 스크롤이 생기지 않습니다(본문 600/600px).

재현 명령:

```bash
pnpm nx run-many -t lint typecheck test build
node harness/check.mjs
pnpm exec playwright test --config apps/web/playwright.config.ts
```

실제 DB 시험은 `pnpm db:up a`, `pnpm db:up b`로 DB를 띄운 뒤 `CONTEXT_DATABASE_URL`, `AUTOMATION_TEST_DATABASE_URL`, `INTERACTION_TEST_DATABASE_URL`에 `local-artifacts/development/<트랙>/state.json`의 runtime 주소를 넣고 `pnpm exec vitest run packages/context/server/src packages/automation/server/src packages/interaction/server/src`로 실행합니다. 주소에는 비밀번호가 들어 있으므로 출력하거나 기록하지 않습니다. E2E는 5173·5274·4173 포트를 쓰므로 같은 포트의 개발 서버를 먼저 내립니다.

## 6. 남은 일 (중요도 순)

### 6.1 배포 전 (진민)

1. 웹 데이터 모드 결정: `infra/deployment/Dockerfile` 26~27행은 `VITE_DEVICE_PROFILE`만 넘기고 `VITE_DATA_SOURCE`는 넘기지 않습니다. `apps/web/src/main.tsx` 14행의 기본값은 `mock`이므로 그대로 빌드하면 트랙 B 화면(루틴·실행)이 목업 데이터로 뜹니다. 트랙 A 화면은 이 설정과 상관없이 API를 부릅니다(같은 파일 13행 주석). API 모드로 배포하려면 빌드 인자를 추가해야 합니다.
2. Argo CD 수동 동기화. 현재 배포 사이트는 2026-11-09 빌드입니다.
3. 화면 2차 정리(`feat/ui-visual-polish-2`) 병합 여부.

### 6.2 트랙 B (illilili 판단 필요)

1. 연기 후 깨우기(`wake`)가 원래 예정 시각을 연기 시각으로 덮어씁니다(`packages/automation/server/src/domain/execution.ts` 201행).
2. 루틴 수정·삭제로 취소할 때(`routines/service.ts` 311행 `cancelOpen`) 취소 요청 시각(`cancelRequestedAt`)을 남기지 않습니다. 차량의 취소 보고는 사유가 `user_cancel`로 고정됩니다(`domain/execution.ts` 174행).
3. 연기된(`snoozed`) 루틴의 "건너뛰기"가 409로 거부됩니다.
4. 이름 없는 승인 장소는 목적지 이름이 주소로 표시됩니다(`routines/approvals.ts` 154행).

### 6.3 트랙 A (YUCHANHO 판단 필요)

1. 장소별 정비 기준점이 없어 엔진오일 추천이 중복될 수 있습니다.
2. 첫날에는 출근 미리보기 카드가 숨겨집니다.
3. 출근 시나리오 적재 도구가 적재 뒤 판정을 돌리지 않습니다.

### 6.4 기초팀·공통

1. E2E 기존 실패 3건(`foundation.spec.ts` 29·45·149행).
2. 차량 홈 요일 칩 글자 크기(3.5절).
3. automation DB 시험이 판정 루프(`runEvaluationCycle`)를 DB 전체에 고정 시각으로 돌립니다. 데모용 로컬 DB에 붙여 돌리면 다른 사용자의 실행 건도 그 시각으로 판정됩니다. 2026-11-15에 실제로 데모 사용자 길안내의 이력이 11/03 시각으로 기록됐습니다. CI처럼 빈 DB에서는 문제가 없습니다. 데모 DB와 시험 DB를 나누는 것을 권합니다.

## 7. 로컬에서 두 트랙을 함께 띄우기

- 트랙별 단독 실행은 [개발자 인계 기준](../development/developer-handoff.md)의 `pnpm db:up a|b`, `pnpm dev:isolated:a|b`를 따릅니다.
- 두 트랙을 한 기기에서 함께 띄우는 절차는 트랙 A가 `Share/track-a-run-together.sh`와 `Share/track-a-server-setup.md`에 정리했습니다(!13).
- 함께 띄울 때는 API를 빌드한 뒤 웹을 `VITE_DATA_SOURCE=api`, `VITE_DEV_TRACK=all`로 실행합니다. 폰은 5173, 차량은 `VITE_DEVICE_PROFILE=car`로 5174를 씁니다.
- 시연용 사용자는 `showcase-user-01`입니다. 개발 인증(`AUTH_MODE=development`)에서 `DEV_USER_ID`로 지정합니다.
