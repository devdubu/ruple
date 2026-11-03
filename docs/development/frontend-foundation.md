# 프론트 공통 기반 v1

두 트랙이 같은 UI 재료·화면 등록·API 처리 위에서 자기 기능을 설계하도록 구성했습니다. 확정한 React·Vite·TypeScript·Tailwind CSS·shadcn/ui 방식·TanStack Query를 사용합니다. 추천·루틴·실행 상세 화면과 실제 차량 호스트는 후속입니다.

## 시작하기

```bash
pnpm install --frozen-lockfile
pnpm dev:ui
# http://localhost:5173/#/ui-preview

pnpm dev:a
pnpm dev:b
```

미리보기는 명시적으로 켠 개발 서버에서만 등록합니다. 일반 트랙 실행에는 개발 메뉴가 없고 production 빌드에는 미리보기 모듈·경로가 포함되지 않습니다. 예시 입력·상태는 서버 저장이나 실제 차량 실행을 수행하지 않습니다. API·DB·GPU 없이 UI를 확인할 수 있습니다.

## 소유권과 경계

| 위치 | 제공하는 것 |
|---|---|
| packages/presentation | 토큰·컴포넌트·디바이스 프로필·앱 셸·공통 홈·설정·아이콘·화면 등록 |
| packages/platform | 기존 HTTP 기술 계약의 소비자 타입·응답 검사 |
| packages/platform-client | API 클라이언트·서비스 주입·Query·캐시 경계 |
| packages/<도메인>/ui | 담당자가 구현할 기능 화면·서버 상태 연결 |
| apps/web | 트랙 선택·앱 조립·API 주소·Provider·개발 미리보기 |

기능 UI는 앱 내부 파일을 import하지 않습니다. 앱이 클라이언트를 주입하고 기능은 `useApiClient('context')` 등으로 사용합니다. 다른 도메인 내부와 서버 코드는 Nx가 차단합니다. 업무 데이터는 자기 공개 API로 조회합니다.

## 디자인 재료

2026-10-29 사용자 요청에 따라 [Pleos 기준 공통 디자인](pleos-design-system.md)을 적용했습니다. 공식 출처·원시 색상·의미 토큰 대응·폰트·주야간 테마·적용 한계를 해당 문서에서 관리합니다.

토큰 정본은 `packages/presentation/src/styles.css`입니다. Pleos 주·야간 grayscale·중립적인 채움 버튼·Asta Sans·RUPLE 심벌을 기본으로 foreground·muted·border·ring·success·warning·destructive를 의미별 변수로 제공합니다. `bg-card`, `text-muted-foreground` 같은 토큰을 사용하고 기능마다 색상·기본 컴포넌트를 복제하지 않습니다. 최종 제품 화면 명세를 대신하지는 않습니다.

Tailwind 4는 presentation, `packages/*/ui/src`, `apps/web/src`를 스캔합니다. 새 위치에 UI를 만들면 소스를 추가하고, utility는 동적 문자열 조합 대신 완성된 class 이름으로 작성합니다. CSS는 앱에서 한 번 import합니다.

| 컴포넌트 | 기본 동작 |
|---|---|
| Button | primary·secondary·ghost·destructive, 기본 type=button, pending 시 차단 |
| Input·InputField | native 입력, 레이블·필수·도움말·오류의 aria 연결 |
| Card*·PageHeading | 정보 묶음과 페이지 제목 |
| HomeCard | 홈 카드의 제목·상태·설명·기능 화면 이동. 차량 프로필은 제목과 상태만 있는 한 줄 링크 |
| HomeHero | 홈의 대표 카드와 경로 지도. 차량 프로필은 차량 이미지 포함 |
| RouteMap | 경로 하나의 정지 지도와 대체 스케치 |
| Badge | neutral·positive·warning·danger, 문구로도 상태 구분 |
| Dialog* | Radix 기반 명명·포커스 제한·Escape·트리거 복귀 |
| LoadingState·EmptyState·ErrorState | 로딩·확인된 빈 결과·실패·재시도 |
| AsyncContent | 최초 실패와 기존 데이터가 있는 갱신 실패 구분 |
| BareLayout | 로그인·기기 연결처럼 메뉴 없이 표시할 화면의 틀 |

shadcn/ui 방식으로 컴포넌트 소스를 저장소가 소유합니다. Radix·CVA·clsx·tailwind-merge·lucide-react를 사용하며 `components.json`에 위치를 기록했습니다. 기본 재료는 presentation에, 업무 카드·폼의 구성은 담당 UI 패키지에 둡니다. 표·날짜 선택·음성·Gen UI 렌더러는 아직 없습니다.

본문 건너뛰기·focus-visible·스크린리더 상태·reduced-motion을 기본으로 둡니다. 상세 화면의 접근성·입력 설명·초점 이동은 담당 기능에서 추가 검토합니다.

## 스마트폰·차량 프로필

phone은 본문 16px, 보통 컨트롤 48px, 작은 컨트롤 최소 44px입니다. car는 본문 20px, 버튼 최소 높이 small 64px·default 80px·large 100px입니다. ThemeProvider는 자동·주간·야간을 관리하고 Dialog portal에도 테마와 디바이스 프로필을 전달합니다.

```tsx
<ThemeProvider><DeviceProvider device="car"><Button>내용 확인</Button></DeviceProvider></ThemeProvider>
```

전체 앱은 `VITE_DEVICE_PROFILE=phone|car`로 선택합니다. 미리보기에서는 샘플 영역만 전환합니다.

웹에서 검증한 표시 프로필입니다. 실제 Pleos WebView·Capacitor 호환, 주행 중 허용 정보·입력·마이크·심사 적합성은 미검증입니다. Tailwind 4의 최신 CSS를 사용하므로 대상 WebView 버전을 포함한 호스트 시험이 필요합니다.

## 앱 셸

폰과 차량은 같은 셸을 사용하고, 메뉴 위치는 기기가 아니라 창 방향으로 정합니다. Pleos가 앱에 세로·가로 두 레이아웃을 요구하고 창 크기가 바뀌어도 핵심 기능을 유지하도록 안내하기 때문입니다. 2026-11-03 진민이 이 구조를 승인했습니다. 앱 내부 사이드·하단 메뉴는 Pleos 문서에서 기준을 확인하지 못한 Ruple의 자체 판단입니다.

```mermaid
flowchart TD
    session{"🚧 로그인 상태, 인증 구현 시 연결"}
    session -->|"미인증·기기 미연결"| bare["BareLayout: 메뉴 없음"]
    session -->|"인증"| shell["AppShell: 창 높이 고정"]
    shell --> window{"창 방향"}
    window -->|"세로"| portrait["상단 막대 + 본문 + 하단 메뉴"]
    window -->|"가로"| landscape["왼쪽 레일 + 본문"]
    portrait --> main["main만 스크롤"]
    landscape --> main
    main --> route{"경로 판정, 가장 긴 등록 경로"}
    route -->|"일치"| depth{"세부 경로 있음"}
    route -->|"불일치"| missing["화면을 찾을 수 없어요"]
    depth -->|"없음"| root["기능 첫 화면"]
    depth -->|"있음"| detail["상단 막대에 뒤로 표시, useFeatureSubPath로 전달"]
```

| 영역 | 세로 창 | 가로 창 |
|---|---|---|
| 메뉴 | 하단 | 왼쪽 레일 |
| 상단 막대 | 항상 표시: 로고 또는 뒤로, 설정 | 세부 화면에서만 표시: 뒤로 |
| 설정 | 상단 막대 아이콘 | 레일 맨 아래 |

상태 표시줄·GNB는 앱 창 밖의 시스템 영역이므로 앱 안에 복제하지 않습니다. 크기 값은 `--top-bar-height`, `--rail-width`, `--nav-item-height`, `--nav-icon-size`, `--nav-font-size` 토큰으로 프로필별로 지정합니다. 창 높이가 32rem 미만인 가로 창에서는 메뉴를 표시할 공간을 확보하기 위해 레일의 로고를 숨깁니다.

홈 배치는 창 방향이 아니라 본문 폭으로 정합니다. 기준은 공통 홈 절의 표를 따릅니다.

셸은 `h-dvh`로 창 높이에 고정하고 스크롤은 `main`에서만 발생합니다. 메뉴는 스크롤 영역 밖에 있어 항상 표시됩니다. 주소의 hash가 비어 있으면 첫 화면 경로로 채워 경로 하나가 기록 항목 하나에 대응하게 합니다. 새 기록 항목은 맨 위에서 시작하고, 뒤로가기·앞으로가기는 `history.state`의 항목 키로 이전 위치를 복원합니다.

복원 값은 메모리에만 두므로 새로고침하면 사라집니다. 복원 시점에 내용 높이가 부족하면 스크롤 위치가 낮아지고 그 값이 다시 저장됩니다. 조회 캐시가 없는 비동기 화면으로 돌아가면 맨 위에서 시작할 수 있고, 창 크기가 바뀌어 위치가 낮아진 경우에도 낮아진 값이 유지됩니다.

🚧 iOS Safari의 주소창 높이 변화, PWA 설치 시 안전 영역, 실제 Pleos 앱 창 크기와 WebView 스크롤은 미검증입니다. WebView가 키보드 표시로 창 높이를 줄이는 경우 세로 창이 가로로 판정되어 메뉴 위치가 바뀔 수 있습니다. 차량 수치는 에뮬레이터 설정값 1080×600 기준의 웹 측정이며 실제 앱 창 값이 아닙니다.

## 기능 등록

메타데이터 정본은 `presentation-feature@1.0.0`입니다. id·path·label과 선택적인 description을 정의합니다. React Component는 코드에서 연결하며 서버·AI JSON을 실행하지 않습니다. Gen UI의 동작 허용 목록과는 별도입니다.

```tsx
import { PageHeading, RoutineIcon, type FeatureEntry } from '@ruple/presentation';
function ExamplePage() { return <PageHeading title="내 화면" />; }
export const exampleFeature: FeatureEntry = {
  id: 'example', path: '/example', label: '내 화면', icon: RoutineIcon, Component: ExamplePage,
};
```

자기 UI 패키지에서 export하고 앱 조립부에 등록합니다. 중복 id·path와 잘못된 메타데이터는 시작 시 거부합니다. 현재 경로는 `#/home`, `#/context`, `#/routines`, `#/activity`, `#/settings`입니다. hash 라우팅으로 정적 호스팅에서 직접 진입·뒤로가기를 지원하고, 알 수 없는 경로는 오류를 표시합니다. 화면 전환 시 main으로 초점을 이동하고 기능을 새로 마운트합니다. 편집 이탈 확인은 기능별로 추가합니다.

`label`은 메뉴에 표시되므로 세로 창에서도 한 줄로 들어가는 짧은 이름을 사용합니다. 현재 메뉴는 홈·제안·루틴·실행이며 화면 제목은 기능의 `PageHeading`이 정합니다.

| 코드 전용 필드 | 값 | 용도 |
|---|---|---|
| `icon` | `@ruple/presentation`의 아이콘 | 메뉴 아이콘. 아이콘 라이브러리는 presentation에서만 참조 |
| `navigation` | `main`(기본)·`utility`·`none` | 주 메뉴, 상단 막대·레일 하단, 메뉴 제외. `none` 화면은 설정에서 연결 |

두 필드는 `homeCards`와 같이 코드에서만 연결하므로 `presentation-feature@1.0.0`의 등록 메타데이터에 포함하지 않습니다. 🚧 이 판단은 계약 책임자의 확인 전입니다.

세부 화면은 등록 경로 뒤에 경로를 이어 표현합니다. `#/routines/abc`는 `/routines` 기능으로 연결되며, 기능은 `useFeatureSubPath()`로 `/abc`를 받습니다. 뒤로 링크는 경로를 한 단계 줄인 주소로 이동합니다. 세부 경로의 유효성과 없는 항목의 표시는 담당 기능이 처리합니다.

## 설정

설정은 공통 셸이 제공하는 화면이며 `#/settings`로 이동합니다. 화면 테마 선택을 이곳에서 제공하고, `navigation: 'none'`으로 등록한 화면의 링크를 함께 표시합니다. 개발 미리보기는 이 방식으로 연결하며 production에는 등록되지 않습니다.

## 공통 홈

앱의 첫 화면은 공통 홈입니다. 홈은 배치만 소유하고, 카드의 내용과 조회는 카드를 등록한 기능 패키지가 소유합니다. 2026-11-01 진민이 첫 카드를 다음 이동, 대기 중인 제안, 최근 실행 상태로 정했습니다.

```mermaid
flowchart LR
    automation["automation-ui: 다음 이동"] -->|"homeCards"| web["apps/web 조립"]
    context["context-ui: 대기 중인 제안"] -->|"homeCards"| web
    interaction["interaction-ui: 최근 실행 상태"] -->|"homeCards"| web
    web -->|"defineAppFeatures"| gate{"등록 검사"}
    gate -->|"잘못된 등록"| stop["시작 거부, 앱 오류 화면"]
    gate -->|"통과"| home["presentation 공통 홈"]
    home -->|"order 순서로 배치"| boundary["카드별 ScreenBoundary"]
    boundary -->|"렌더 실패"| failed["해당 카드만 오류·재시도"]
```

```tsx
function ExampleCard() {
  return <HomeCard title="내 카드" status="연결 전" description="설명" href="#/example" actionLabel="내 화면 열기" />;
}
export const exampleFeature: FeatureEntry = {
  id: 'example', path: '/example', label: '내 화면', Component: ExamplePage,
  homeCards: [{ id: 'example-card', order: 40, Component: ExampleCard }],
};
```

`homeCards`는 코드 안의 기능 등록 입력이며 서버·AI 응답으로 전달하지 않으므로 `presentation-feature@1.0.0`의 등록 메타데이터에 포함하지 않습니다. 🚧 이 판단은 계약 책임자의 확인 전입니다. 카드 id는 소문자로 시작하고 소문자·숫자·하이픈으로 이루어진 48자 이내의 고유 값이며 `order`는 유한한 숫자여야 합니다. 트랙별 실행에서는 등록된 기능의 카드만 표시합니다.

잘못된 카드 등록은 시작 시 거부하므로 카드 하나로도 앱이 시작되지 않습니다. 렌더 실패는 해당 카드에만 격리하며 다른 카드는 유지합니다.

`대기 중인 제안`과 `최근 실행 상태`는 업무 계약이 없어 `연결 전`으로 표시합니다. 자료가 없다고 표현하면 확인된 부재로 오해할 수 있으므로 빈 결과 문구를 사용하지 않습니다. 담당 기능은 계약 합의 후 카드 내용과 조회를 연결합니다. 🚧 홈 제목 문구, 카드의 세부 표시 항목, 차량 프로필의 주행 중 허용 정보는 미정입니다.

### 대표 카드

`homeCards` 항목에 `hero: true`를 지정하면 홈의 대표 카드가 됩니다. 앱 전체에서 하나만 등록할 수 있습니다. 대표 카드가 없는 트랙별 실행에서는 제목과 카드 목록만 표시합니다.

| 본문 폭 | 배치 | 지도 시점 |
|---|---|---|
| 42rem 미만 | 위쪽에 창 폭의 지도, 그 위로 겹친 대표 카드, 아래에 나머지 카드 | 폰: 목적지 3D 시점, 차량: 경로 전체 |
| 42rem 이상 | 왼쪽에 대표 카드, 오른쪽에 지도와 나머지 카드 | 폰: 목적지 3D 시점, 차량: 경로 전체 |

`다음 이동`은 시각 구성을 확인하기 위해 합성 경로를 표시하고 `시험 자료`로 구분합니다. 자료는 `packages/automation/ui/src/sample-trip.ts`에 있으며 공개 장소 사이를 OSRM으로 한 번 계산한 값입니다. 실제 사용자 자료나 학습 결과가 아닙니다. 공개 형식이 아니므로 다른 패키지가 참조하지 않고, 트랙 B가 루틴 계약 합의 후 조회로 교체합니다.

### 경로 지도

`RouteMap`은 MapLibre GL JS로 OpenFreeMap 지도에 경로를 그립니다. 지도 조작을 받지 않는 정지 화면이므로 본문 스크롤을 가로막지 않습니다. 라이브러리는 지도가 표시될 때 지연 로드합니다. 경로 스케치를 항상 아래에 깔아 두어, 지도를 쓸 수 없는 호스트에서도 경로를 표시합니다.

```mermaid
flowchart TD
    start["RouteMap 표시, 경로 스케치 먼저 표시"] --> gl{"WebGL 2 지원"}
    gl -->|"미지원"| fallback["스케치 유지, data-map-state=fallback"]
    gl -->|"지원"| load["maplibre-gl 지연 로드, 스타일 요청"]
    load -->|"스타일·타일 정보 실패, 타일 전부 실패"| fallback
    load -->|"일부 타일 실패"| load
    load -->|"성공"| ready["경로·건물 추가, 지도와 출처 표시, data-map-state=ready"]
    ready -->|"WebGL 컨텍스트 유실"| fallback
```

한 번 대체 화면으로 전환하면 이후 지도 로드가 끝나도 대체 화면을 유지합니다. 제목과 대표 카드가 덮는 가장자리는 배치 쪽에서 `--map-inset-top`, `--map-inset-bottom`으로 지정해, 경로 전체 시점과 스케치에서 경로의 양 끝이 가려지지 않게 합니다. 지도 시점은 표시할 때 한 번 계산하므로, 창을 돌려 배치가 바뀌어도 다음 표시 전까지 유지됩니다.

| 항목 | 기준 |
|---|---|
| 지도 자료 | OpenFreeMap. API 키가 없고 상업 사용이 가능하며 출처 표기가 필수입니다. 지도 위와 설정 화면에 표기합니다 |
| 제외한 대안 | Mapbox는 차량 용도 앱에 별도 개발 라이선스를 요구합니다. 카카오·네이버·TMAP은 공개 문서에서 3D 시점 지원을 확인하지 못했습니다 |
| 색상 | 경로·건물 색은 `styles.css`의 Pleos 토큰에서 읽고, 지도 스타일은 주간·야간 테마를 따릅니다 |
| 라벨 | `name:ko`를 우선 표시합니다 |
| 보안 정책 | `infra/deployment/headers.inc`에서 `connect-src`에 `https://tiles.openfreemap.org`를, `img-src`에 `blob:`을 허용합니다 |
| 작업자 파일 | Vite가 `maplibre-gl-worker`를 `.mjs` 자산으로 내보냅니다. nginx 기본 형식표에 `mjs`가 없어 `infra/deployment/nginx.conf`에서 `text/javascript`로 지정합니다. 정적 호스트를 바꾸면 같은 설정이 필요합니다 |

브라우저는 지도 타일을 OpenFreeMap에 직접 요청합니다. 요청한 타일 좌표로 표시 지역이 외부에 전달되므로, 지금은 합성 경로만 표시합니다. 🚧 실제 사용자 경로를 표시하기 전에 자체 호스팅 또는 동의·보관 기준을 결정합니다. 🚧 Pleos WebView의 WebGL 2와 외부 링크 동작, 주행 중 표시 제한, 국내 지도 자료의 품질, 실제 경로 계산 제공자는 미검증입니다.

### 차량 이미지

차량 프로필의 대표 카드는 `packages/presentation/src/assets/vehicle.webp`를 표시합니다. 실시간 3D 대신 미리 렌더링한 이미지를 사용합니다. 2026-11-03 M3 Max의 Chromium에서 11.8MB GLB 모델을 three.js 0.186.1로 그려 비교했습니다. 첫 `render()` 호출에 `performance.now()` 기준 약 3초가 걸렸고, 프레임당 `renderer.info` 삼각형 수는 약 42만 개였습니다(유리 재질 때문에 모델을 두 번 그리며, 모델 자체는 약 21만 개). 같은 화면의 정지 이미지는 불러와 디코딩하는 데 수십 밀리초가 걸렸습니다. 각 1회 측정이고 측정 코드는 저장소에 없으며, 차량 기기에서 측정한 값이 아닙니다.

이미지는 Khronos 샘플 자산 Car Concept(CC BY 4.0)을 수정해 만들었습니다. 번호판과 운전대 엠블럼을 제거하고 타이어 측면과 측면 패널의 색상·요철 질감을 지워 Khronos 상표가 나타나지 않게 했습니다. 출처 전문은 `/licenses/car-concept-CC-BY-4.0.txt`와 설정 화면에 있습니다. 🚧 제품용 차량 그래픽을 확정하기 전까지 쓰는 임시 자산이며, 실제 사용자의 차종이나 차량 상태를 뜻하지 않습니다. 주행 중 신호를 연결하면 차량 이미지는 주행 중 화면에서 제외합니다.

## API·서버 상태

주소는 앱의 `src/lib/api.ts`에서 구성하고 ApiClientsProvider로 주입합니다. 기능 UI에는 앱 내부 import가 필요하지 않습니다. 아래는 기존 기술 계약을 조회하는 예제입니다.

```tsx
import { parseRuntimeContext } from '@ruple/platform';
import { apiErrorDetails, serviceQueryKey, useApiClient, useQuery } from '@ruple/platform-client';
import { AsyncContent } from '@ruple/presentation';

function ConnectionExample() {
  const api = useApiClient('context');
  const query = useQuery({
    queryKey: serviceQueryKey('context', 'runtime-context'),
    queryFn: ({ signal }) => api.get('/api/v1/runtime/context', parseRuntimeContext, { signal }),
  });
  const { message, requestId } = apiErrorDetails(query.error);
  return <AsyncContent {...query} errorMessage={message} requestId={requestId}
    onRetry={() => { void query.refetch(); }}>
    {(data) => <p>요청 번호: {data.requestId}</p>}
  </AsyncContent>;
}
```

업무 응답은 합의한 계약으로 decoder를 작성합니다. JSON을 TypeScript 타입으로 강제 캐스팅하지 않습니다. 클라이언트는 HTTP 오류·규격 위반·네트워크·timeout·취소를 구분하고 원본 서버 메시지·HTML 대신 코드에 따른 한국어 문구와 유효한 요청 ID를 제공합니다.

요청마다 UUID를 전달하고 오류 본문·헤더의 ID 충돌은 규격 오류로 처리합니다. timeout은 기본 10초이며 AbortSignal을 연결합니다. 조회·변경의 자동 재시도는 기본 비활성화합니다. 중복 방지·승인·409 충돌 처리는 업무 계약으로 설계합니다. 현재는 JSON API용이며 204·파일·음성 스트리밍은 별도 계약·어댑터가 필요합니다.

쿠키는 기본 전송하지 않습니다. 토큰은 명시적인 getAccessToken callback으로만 제공하며 저장·로그·신원 헤더 생성을 하지 않습니다. 주소 탈출·자격 증명 포함 URL·redirect를 차단합니다. 실제 로그인 제공자는 아직 없습니다.

AsyncContent는 최초 로딩·네트워크 대기·확인된 빈 결과·오류를 구분합니다. 기존 데이터가 있으면 갱신 실패 때 내용을 유지합니다. isEmpty 판정은 담당 기능이 지정합니다.

## 주소·캐시

Vite 개발 프록시는 `/services/context`, `/services/automation`, `/services/interaction`, `/services/ai`를 로컬 3001·3002·3003·3010에 연결합니다. 같은 origin에서 개발하므로 기본 CORS를 변경하지 않아도 됩니다. 직접 연결은 VITE_*_API_URL과 백엔드의 정확한 CORS origin으로 설정합니다.

독립 개발용 주소입니다. 운영 BFF·Ingress·AI 공개 경로는 배포 전 별도 구성합니다. VITE_*는 브라우저에 공개되므로 토큰·비밀을 넣지 않습니다.

Query key는 serviceQueryKey로 서비스 이름을 앞에 붙이고 자원·식별자를 잇습니다. 기본 staleTime은 30초, 미사용 캐시는 5분이며 브라우저 저장소에 영속화하지 않습니다. 사용자·차량 맥락이 바뀌면 앱 cacheScope를 불투명한 세션 경계로 바꿉니다. 새 QueryClient를 만들고 기존 요청·캐시를 취소·제거합니다. 토큰을 scope나 query key에 넣지 않습니다. 현재 앱 scope는 anonymous이고 실제 로그인·차량 전환은 후속입니다.

## 검사와 다음 단계

```bash
pnpm check
pnpm test:smoke
pnpm exec playwright install chromium
pnpm test:ui
```

test:ui는 production 빌드 후 개발·production 웹 서버를 띄워 Chromium에서 경로·입력·포커스·차량 크기·API 오류·개발 미리보기 제외를 검사합니다. API·DB·GPU가 필요하지 않습니다. 기존 Chromium은 PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH로 선택할 수 있습니다. CI는 Chromium 설치 후 같은 검사를 수행합니다.

개발 DB·기술 계약 기반 peer 모의 서버는 [독립 개발 안내](isolated-development.md)에 제공합니다. 실제 인증·차량 호스트·주행 규제·주야간 신호·푸시·음성·PWA 설치 시험은 후속입니다.
