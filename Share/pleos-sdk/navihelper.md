# NaviHelper SDK: 내비 조회·실행과 데이터 모양

Pleos 내비 앱과 연결해 즐겨찾기·최근 목적지·현재 목적지·경로 상태·현재 위치를 받고, 경로 요청·취소·화면 전환을 요청하는 SDK입니다. 루플레에서는 M1 근거 수집·정규화의 장소·이동 근거와, M5 차량 동작 실행 연계의 내비 실행 후보에 해당합니다.

- 작성: 2026-11-02, 트랙 A 담당자(유찬호)
- 상태: 초안. 프로젝트 책임자 확인 전
- 기준 버전: `ai.pleos.playground:NaviHelper:3.0.5`, 전이 의존성 `navi-data:3.0.4`
- 근거: Pleos 공개 Maven 저장소의 `-sources.jar`(소스 확인)와 에뮬레이터 호출 기록 2건(호출 확인): 2026-10-26 프로젝트 책임자 환경([기록 요약](../raw/README.md#2026-10-26-에뮬레이터-호출-기록-요약), 원문에 "진민 확인 전")과 2026-11-02 트랙 A 재현·추가 실측([실측 기록](../raw/README.md#navihelper))
- 표기: [확인 수준 표기](../README.md#확인-수준-표기). SDK 소스 원문은 저장소에 넣지 않았고 이름·타입·단위만 옮겼습니다

## 요약

- 조회 메서드는 값을 바로 주지 않고, 결과를 **리스너 콜백으로 따로** 줍니다. 콜백에는 **요청 식별자가 없습니다.**
- 최근 목적지에는 **방문 시각·횟수가 없고**, 도착 이벤트에는 **시각·장소 식별자·좌표가 없습니다.**
- 즐겨찾기는 등록 전에도 **빈 HOME·OFFICE 항목**(이름 빈 칸, 좌표 0·0)이 옵니다.
- 경로 상태의 `isRouting`은 안내 중에도 `false`였으므로 **판단 근거로 쓰지 않습니다.**
- 경로 탐색 완료 신호는 사용 중단 예정인 `onRouteEnded`만 왔습니다(10/26, 11/2 모두).
- **에뮬레이터 내비의 현재 위치는 한 지점에 고정**돼 GPS를 옮겨도 따라오지 않습니다. 내비 앱은 GPS 원문(NMEA)을 직접 해석하는데, 에뮬레이터(`37.2.13`)가 만드는 NMEA의 체크섬이 틀려(항상 `*47`) 모두 버려지기 때문입니다. 그래서 **도착 이벤트는 이 에뮬레이터로 재현할 수 없었습니다.**
- 경로 요청 때 **장소 식별자가 좌표보다 우선**하는 것으로 보입니다. 요청 좌표와 다른 좌표로 안내했고, 최근 목적지에는 요청 좌표가 저장됐습니다. 🚧

## 동작 방식

```mermaid
sequenceDiagram
    participant App as 루플레 차량 앱
    participant SDK as NaviHelper SDK
    participant Navi as Pleos 내비 앱
    App->>SDK: initialize() / addListener()
    SDK->>Navi: 서비스 연결(AIDL)
    App->>SDK: getBookmarkInfo()
    SDK->>Navi: 요청(JSON 문자열)
    Navi-->>SDK: 알림(JSON 문자열)
    SDK-->>App: onBookmarkInfo(List<BookmarkInfo>)
```

- **조회 메서드는 값을 돌려주지 않습니다.** `get…Info()`의 반환은 없고(`Unit`), 결과는 등록한 리스너의 `on…Info()`로 따로 옵니다. (소스 확인)
- **리스너 결과에 요청 식별자가 없습니다.** SDK 내부 전달 구조(`EventData`)에는 `requestId`가 있지만 앱이 받는 콜백에는 없습니다. 같은 종류를 연달아 요청하면 어느 응답이 어느 요청의 것인지 구분할 수 없습니다. (소스 확인·호출 확인)
- SDK와 내비 앱 사이에서는 데이터를 **JSON 문자열**로 주고받습니다. `kotlinx.serialization`으로 직렬화하며, 기본값 필드도 항상 넣고(`encodeDefaults = true`) 모르는 필드는 무시합니다(`ignoreUnknownKeys = true`). 열거형은 이름 문자열(`"HOME"`)로 오갑니다. 앱은 변환이 끝난 Kotlin 객체를 받습니다. (소스 확인)
- 실제로 어떤 이벤트가 오는지는 내비 앱 구현에 따라 달라질 수 있다고 SDK 주석이 밝힙니다. (소스 확인)
- 초기화는 `initialize()` 또는 `initialize(onConnected, onFailed)`입니다. 연결 실패 콜백은 처음 연결 재시도를 모두 소진했을 때 옵니다. 끝낼 때는 `release()`를 부릅니다. (소스 확인)

## 권한

모두 `AndroidManifest.xml`에 선언합니다. 루플레가 쓸 앞의 세 권한은 소스 주석상 보호 수준이 `Normal`(설치 시 자동 허용)입니다.

| 권한(`pleos.car.permission.` 뒤) | 대상 |
| --- | --- |
| `NAVI_ROUTE` | 모든 `get…Info()`, `requestTrip()` |
| `NAVI_ROUTE_SEARCH` | 경로 요청·취소·경유지·경로 옵션·재탐색 |
| `NAVI_CUSTOM_MAP` | `requestNavigationScreen()` |
| `NAVI_CUSTOM_ETC` | 숨김 내부 API(`getInternalApi()`) 전용. 보호 수준 설명 없음. 루플레는 쓰지 않음 |

2026-10-26 호출 확인 때 앞의 세 권한은 가상 기기에서 모두 허용 상태였습니다. 🚧 개발자 계정·프로젝트별 SDK 승인 상태는 미확인입니다.

## 메서드

| 메서드 | 권한 | 결과가 오는 콜백 | 루플레 용도 | 확인 수준 |
| --- | --- | --- | --- | --- |
| `getBookmarkInfo()` | ROUTE | `onBookmarkInfo(List<BookmarkInfo>)` | 집·회사·즐겨찾기 장소 후보 | 호출 확인 |
| `getRecentDestinationInfo()` | ROUTE | `onRecentDestinationInfo(List<RecentDestinationInfo>)` | 반복 장소 후보 | 호출 확인 |
| `getDestinationInfo()` | ROUTE | `onDestinationInfo(DestinationInfo)` | 현재 목적지·남은 거리·시간 | 호출 확인 |
| `getWaypointInfo()` | ROUTE | `onWayPointInfo(List<WaypointInfo>)` | 경유지 | 소스 확인 |
| `getRouteStateInfo()` | ROUTE | `onRouteStateInfo(RouteStateInfo)` | 내비 모드·교통 | 호출 확인 |
| `getCurrentLocationInfo()` | ROUTE | `onCurrentLocationInfo(CurrentLocationInfo)` | 현재 위치·주소 | 호출 확인 |
| `getTBTInfo()` | ROUTE | `onTBTInfo(List<TBTInfo>)` | 회전 안내. 루플레 용도 없음 | 소스 확인 |
| `getChargerOperatorInfo()` | ROUTE | `onChargerOperatorInfo(List<ChargerOperator>)` | 충전 사업자 목록 | 소스 확인 |
| `requestTrip(TripRequest)` | ROUTE | `onTripInfo(TripInfo)` | 특정 장소까지의 **예상** 거리·시간·배터리 | 호출 확인: 즉시 응답, **요청 좌표로 계산** |
| `requestRoute(RouteInfo)` | ROUTE_SEARCH | `onRouteStarted` → `onRouteEnded`(구형) 또는 `onRoutingCompleted` | 목적지 안내 시작 | 호출 확인 |
| `requestRouteWithWaypoints(RouteWithWaypointsRequest)` | ROUTE_SEARCH | `onRouteStarted` 등 | 경유지 포함 안내 | 소스 확인 |
| `cancelRoute()` | ROUTE_SEARCH | `onRouteCancelled()` | 안내 취소 | 호출 확인 |
| `addWaypoint(RequestWaypointInfo)`, `removeWaypoint(WaypointIndex)` | ROUTE_SEARCH | `onWaypointChanged(WaypointChangedInfo)` | 경유지 추가·삭제 | 소스 확인 |
| `changeRouteOption(RouteOption)` | ROUTE_SEARCH | `onRouteOptionChanged(RouteOption)` | 경로 옵션 변경 | 소스 확인 |
| `requestReRoute()` | ROUTE_SEARCH | `onReRouteEnded()` | 재탐색 | 소스 확인 |
| `requestNavigationScreen(NavigationScreenRequest)` | CUSTOM_MAP | 없음 | 내비 화면 띄우기 | 호출 확인(`Foreground`만) |

`requestTrip()`은 **운행 이력이 아닙니다.** 목적지 하나를 주면 그곳까지의 거리·도착 예상 시간·도착 시 배터리 예상치를 계산해 줍니다. Pleos에 과거 운행·방문 이력을 주는 API가 없다는 기존 결론은 그대로입니다.

실행 결과를 어떻게 나눠 기록할지는 [전체 목록 문서의 계약 검토 제안](00-overview.md#계약-검토-제안) 중 `VehicleActionReport` 표를 따릅니다.

## 요청 없이 오는 이벤트

리스너를 등록하면 내비 앱이 상황에 따라 보냅니다.

| 이벤트 | 받는 값 | 발생 조건(소스 주석) | 확인 수준 |
| --- | --- | --- | --- |
| `onRouteStarted` | `RouteStartInfo` | 경로 탐색 시작 | 호출 확인 |
| `onRouteEnded` | 없음 | 경로 탐색 완료. **사용 중단 예정**(`onRoutingCompleted`로 대체) | 호출 확인: 이것만 수신 |
| `onRoutingCompleted` | 없음 | 경로 탐색 완료 | 호출 확인: 미수신 |
| `onReRouteEnded` | 없음 | 재탐색 완료 | 소스 확인 |
| `onRouteOptionChanged` | `RouteOption` | 경로 옵션 변경 | 소스 확인 |
| `onRouteCancelled` | 없음 | 경로 취소 | 호출 확인 |
| `onWaypointChanged` | `WaypointChangedInfo` | 경유지 도착·삭제 | 소스 확인 |
| `onDestinationArrived` | `DestinationArrivedInfo` | 목적지 도착 | 소스 확인. 🚧 도착 시험은 하지 않음 |
| `onWayPointArrived` | `WaypointArrivedInfo` | 경유지 도착 | 소스 확인 |
| `onBookMarkChanged` | 없음 | 즐겨찾기 변경. **내용이 없으므로 다시 조회해야 함** | 소스 확인 |
| `onDestinationChanged` | 없음 | 목적지 변경. 내용 없음 | 소스 확인 |
| `onError` | `NaviErrorCode` | 내비 오류 | 소스 확인 |
| `onNavigationStatus` | `NavigationStatus` | 주행 상태가 바뀔 때마다 | 호출 확인: 안내 시작 뒤 `ROUTE_DRIVE`, 취소 뒤 `FREE_DRIVE` |
| `onDrivingInfo` | `DrivingInfo` | 🚧 주기·조건 설명 없음 | 호출 확인: 경로 시작·취소 때 한 번씩. 주행 중 주기는 미확인 |
| `onCurrentRoadSpeedLimit` | `Int`(km) | 리스너 등록 뒤 **매초** | 소스 확인 |
| `onCameraAlert` | `List<CameraAlert>` | 단속 카메라가 있을 때 | 소스 확인 |
| `onCautionPointInfo` | `List<CautionPoint>` | 주의 구간 | 소스 확인 |
| `onTBTInfo`, `onChargerOperatorInfo`, `onTripInfo` | 메서드 표 참고 | 요청 결과 또는 알림 | 소스 확인 |
| `onCurrentLocationInfo`, `onRouteStateInfo`, `onDestinationInfo`, `onWayPointInfo`, `onRecentDestinationInfo`, `onBookmarkInfo` | 메서드 표 참고 | 조회 결과이자 **값이 바뀔 때도** 온다고 주석에 적힘 | 조회 결과만 호출 확인 |

## 데이터 모양

필드 순서는 소스 선언 순서입니다. `?`는 null 가능, `= 값`은 기본값입니다. 기본값이 있어도 JSON에는 항상 들어 있습니다. 실제로 받은 값은 [에뮬레이터 실측 기록](../raw/README.md)에, 합성 예시는 [합성 모양 예시](../examples/sdk-samples/README.md)에 있습니다.

### 장소 목록

**`BookmarkInfo`** — 즐겨찾기 (호출 확인: 10개 필드 모두 수신)

| 필드 | 타입 | 뜻·단위 |
| --- | --- | --- |
| `latitude`, `longitude` | `Double` | 위도·경도(도). 경로 계산용 좌표 |
| `displayLatitude`, `displayLongitude` | `Double? = null` | 지도 표시용 좌표 |
| `name` | `String` | 장소 이름 |
| `poiId` | `String` | 지도 장소 식별자 |
| `poiSubId` | `String?` | 같은 장소 안의 순번 |
| `address` | `String` | 전체 주소 |
| `category` | `BookmarkType` | `HOME`, `OFFICE`, `EV_CHARGING_STATION`, `DEFAULT` |
| `poiProvider` | `String = ""` | 장소 정보 제공자(예: 42dot, Google) |

호출 확인 메모: 초기 상태에서 `HOME`·`OFFICE` 항목 2개가 왔지만 **이름·주소·식별자가 비어 있고 좌표가 0·0**이었습니다([원문](../../docs/research/pleos-nav-probe-results.md)). 빈 목록이 아니므로, 유효한 장소로 쓰기 전에 걸러야 합니다.

**`RecentDestinationInfo`** — 최근 목적지 (호출 확인: 9개 필드 수신)

`BookmarkInfo`에서 `category`만 빠진 모양입니다: `latitude`, `longitude`, `displayLatitude?`, `displayLongitude?`, `name`, `address`, `poiId`, `poiSubId?`, `poiProvider`.

- **방문 시각·방문 횟수 필드가 없습니다.** 🚧 목록 순서·보존 기간·중복 처리도 미확인입니다.
- 호출 확인: 처음 0개, 목적지를 한 번 지정한 뒤 1개.

### 현재 이동 맥락

**`DestinationInfo`** — 현재 목적지 (호출 확인: 12개 필드 수신)

| 필드 | 타입 | 뜻·단위 |
| --- | --- | --- |
| `latitude`, `longitude` | `Double` | 위도·경도 |
| `displayLatitude`, `displayLongitude` | `Double? = null` | 지도 표시용 좌표 |
| `name`, `address` | `String` | 목적지 이름·주소 |
| `remainDistance` | `Int` | 남은 거리(m) |
| `remainTime` | `Int` | 남은 시간(초) |
| `tollFare` | `Int` | 통행료(원) |
| `poiId` | `String` | 지도 장소 식별자 |
| `poiSubId` | `String?` | 같은 장소 안의 순번 |
| `poiProvider` | `String = ""` | 장소 정보 제공자 |

호출 확인 메모: 안내를 취소하면 빈 목적지가 왔고, 요청 좌표와 반환 좌표가 조금 달랐습니다(🚧 원인 미확인).

**`WaypointInfo`** — 경유지: `name`, `address`, `latitude`, `longitude`, `displayLatitude?`, `displayLongitude?`, `remainDistance`(m), `remainTime`(초), `poiId`, `poiSubId?`, `poiProvider`.

**`RouteStateInfo`** — 경로 상태 (호출 확인: 7개 필드 수신)

| 필드 | 타입 | 뜻 |
| --- | --- | --- |
| `termsAgreement` | `Boolean` | 내비 약관 동의 여부 |
| `naviMode` | `NaviMode` | `NOT_WORKING`, `SAFE_GUIDING`(경로 없이 안전 안내), `ROUTE_GUIDING`(경로 안내), `SIMULATION_GUIDING` |
| `isRouting` | `Boolean` | 소스 주석은 "경로가 활성인지". **호출 확인에서는 안내 중에도 `false`였음** |
| `routeOption` | `RouteOption` | `RECOMMENDED`, `SHORT_DISTANCE`, `SHORT_TIME`, `FREE`, `HIGHWAY`, `COMFORTABLE`, `SCHOOL_ZONE` |
| `remainDestinationChargingInt` | `Int` | 목적지 도착 시 남을 배터리·연료. 🚧 단위 설명 없음 |
| `remainWaypointChargingInt` | `List<Int>` | 경유지별 같은 값 |
| `trafficStatus` | `TrafficStatus?` | 교통 상황([부록](#부록-a-교통-상황)) |

호출 확인 메모:
- `naviMode`는 안내 전 `SAFE_GUIDING`, 안내 중 `ROUTE_GUIDING`, 취소 뒤 다시 `SAFE_GUIDING`이었습니다.
- `isRouting`은 안내 중에도 `false`였습니다. 원문 문서도 "`isRouting`만으로 안내 활성·종료를 판단하는 규칙을 만들지 않는다"고 적었습니다([원문](../../docs/research/pleos-navigation-execution.md)). **안내 여부는 `naviMode`와 `onNavigationStatus`를 함께 보는 안을 제안합니다.** 🚧
- 호출 기록에는 `trafficStatus`가 `trafficStatusRaw`라는 이름으로 남아 있습니다. 검증 앱이 값을 문자열로 기록하며 붙인 이름이고, SDK 필드 이름은 `trafficStatus`입니다.

**`CurrentLocationInfo`** — 현재 위치 (호출 확인: 6개 필드 수신)

| 필드 | 타입 | 뜻 |
| --- | --- | --- |
| `latitude`, `longitude` | `Double` | 위도·경도 |
| `heading` | `Double = 0.0` | 진행 방향. 🚧 단위 설명 없음(도로 추정) |
| `address` | `String` | 현재 주소 |
| `routeId` | `String` | 따라가는 경로 식별자 |
| `currentRouteIndex` | `Int?` | 경로상 현재 위치 순번 |

**시각 필드가 없습니다.** 언제 측정한 위치인지는 앱이 받은 시각으로만 알 수 있습니다.

**`NavigationStatus`**(열거형): `INACTIVE`, `INITIALIZING`, `FREE_DRIVE`(경로 없이 지도만), `ROUTE_DRIVE`(경로 안내 중). 내비 상태이므로 **차량이 서 있는지와는 관계없습니다.**

**`DrivingInfo`**: `destination: DrivingState`, `waypoints: List<DrivingState>`

**`DrivingState`**: `name`, `duration`(초, 현재 위치에서 그 지점까지 예상), `distance`(m, 출발점부터), `remainDestinationChargingValue`(`Int`, 🚧 단위), `isChargingStation`, `isRecommendedChargingStation`, `maxChargingPower`(kW), `targetSoc`(%), `chargerCount`, `chargingPlan: ChargingPlan?`(`duration` 초, `startSoc`·`endSoc` %).

### 경로 시작·도착

**`RouteStartInfo`** (호출 확인: 5개 필드 수신): `duration`(초, 예상), `distance`(m), `tollFare`(🚧 단위 설명 없음. `DestinationInfo`의 같은 이름 필드는 원), `name`, `remainDestinationChargingValue`.

**`DestinationArrivedInfo`** — 목적지 도착 이벤트 (소스 확인)

| 필드 | 타입 | 뜻 |
| --- | --- | --- |
| `duration` | `Int` | 도착까지 걸린 전체 시간(초) |
| `distance` | `Int` | 도착까지 달린 전체 거리(m) |
| `name` | `String` | 목적지 이름 |
| `address` | `String` | 목적지 주소 |

🚧 **에뮬레이터로 재현하지 못했습니다**(2026-11-02). 에뮬레이터 NMEA 체크섬 결함으로 내비 위치가 고정되고, 모의 주행 기능도 없습니다. 체크섬이 맞는 위치 신호를 넣을 수단이나 실차가 필요합니다.

**도착 시각, `poiId`, 좌표가 없습니다.** 방문 근거로 쓰려면 앱이 받은 시각을 붙이고, 직전에 받은 `DestinationInfo`(같은 이름·주소)와 묶어 장소를 식별해야 합니다. 이 결합은 루플레가 만드는 추정이므로 근거에도 추정이라고 표시하는 안을 제안합니다.

**`WaypointArrivedInfo`**: `duration`, `distance`, `index: WaypointIndex`, `name`, `address`. 마찬가지로 시각·식별자가 없습니다.

**`WaypointChangedInfo`**: `index: WaypointIndex`(`FIRST`, `SECOND`, `ALL`), `cmdType: WaypointCmdType`(`ADD`, `REMOVE`), `routeStartInfo: RouteStartInfo`.

### 예상 계산(`requestTrip`)

- **`TripRequest`**: `latitude`, `longitude`, `poiId`, `poiName`, `poiSubId?`
- **`TripInfo`**: `distance`(m), `eta`(초), `estimatedSocAtDest`(도착 시 배터리 %), `energyConsumption`(Wh), `summary: TripSummary`
- **`TripSummary`**: `trafficConditions: List<TrafficInfo>`, `routePoints: List<RoutePointInfo>`
- **`TrafficInfo`**: `congestionType`, `startRatio`·`endRatio`(경로상 위치 0~100)
- 호출 확인(2026-11-02, [실측 값](../raw/emulator-2026-11-02/navihelper/trip-info.json)): 판교 고정 위치에서 양재 좌표까지 `distance` `12319`, `eta` `1129`, `estimatedSocAtDest` `97`, `energyConsumption` `1567.7`, `trafficConditions` 구간 목록이 왔습니다. 🚧 `energyConsumption`의 단위(Wh)는 소스 주석 기준이고 값으로는 확인하지 못했습니다.
- **`RoutePointInfo`**: `latitude`, `longitude`, `poiName`, `poiId`, `ratioOnRoute`(0.0~100.0), `poiType`(`NORMAL`, `EV_CHARGING`), `pointType`(`ORIGIN`, `WAYPOINT`, `DESTINATION`), `settingType`(`AUTO`, `MANUAL`)

### 실행 요청에 넣는 값

**`RouteInfo`**(`requestRoute`에 넣는 값)

| 필드 | 타입 | 뜻 |
| --- | --- | --- |
| `latitude`, `longitude` | `Double` | 목적지 좌표 |
| `displayLatitude`, `displayLongitude` | `Double? = null` | 지도 표시용 좌표 |
| `poiName`, `poiId`, `address` | `String` | 장소 이름·식별자·주소 |
| `poiSubId` | `String`(**null 불가**) | 같은 장소 안의 순번 |
| `routeOption` | `RouteOption = RECOMMENDED` | 경로 옵션 |
| `poiProvider` | `String = ""` | 장소 정보 제공자 |
| `isMobileRequest` | `Boolean = false` | 휴대폰에서 온 요청인지 |

- 즐겨찾기·최근 목적지의 `poiSubId`는 null일 수 있는데 `RouteInfo.poiSubId`는 null이 안 됩니다. 저장한 장소로 안내를 요청할 때 빈 문자열 등으로 바꿔야 합니다. 🚧 내비 앱이 빈 값을 받아 주는지는 미확인입니다.
- `isMobileRequest`는 "휴대폰에서 승인 → 차량 실행" 흐름과 관련 있어 보입니다. 🚧 값에 따른 동작 차이는 미확인입니다.

**`RouteWithWaypointsRequest`**: `destination: RouteInfo`, `waypoints: List<RequestWaypointInfo>`

**`RequestWaypointInfo`**: `latitude`, `longitude`, `poiName?`, `waypointIndex`, `poiId`, `address`, `poiSubId`(null 불가), `poiProvider`

**`NavigationScreenRequest`**(화면 종류): `Foreground`, `FavoriteMain`, `AddHomeFavorite`, `AddWorkFavorite`, `NearbyChargingStations`, `Settings`, `MoveToCurrentLocationOnMap`, `OverviewRoute(info: RouteOverviewShowInfo(durationMs = 5000))`, `SearchPlace(keyword)`, `POIDetailPopup(poiId, poiProvider)`, `RecentDestinations`, `RouteOptionList`, `EditRoute`.

`AddHomeFavorite`·`AddWorkFavorite`는 사용자가 집·회사를 직접 등록하게 이끌 수 있어, 초기 즐겨찾기가 빈 항목뿐일 때 쓸 만한 후보입니다.

### 오류 코드

**`NaviErrorCode`**: `CAUSE_LOW_BATTERY`(배터리 부족), `CAUSE_SEARCH_ROUTE_OVER_DISTANCE`(최대 거리 초과), `CAUSE_SEARCH_ROUTE`(경로 서버 오류), `CAUSE_SEARCH_ROUTE_TOO_SHORT_DISTANCE`(목적지가 너무 가까움), `CAUSE_SEARCH_TRIP`(예상 계산 서버 오류).

`onError`에도 요청 식별자가 없어 어느 요청의 실패인지는 순서로만 짐작할 수 있습니다.

## 트랙 A 해석과 제안

1. **방문 이력은 루플레가 직접 쌓아야 합니다.** M1이 수신 시각을 스스로 기록하고, 도착 이벤트와 직전 목적지 정보를 묶는 안을 제안합니다.
2. **수신 시각과 사건 시각을 구분합니다.** DB에는 "앱이 받은 시각"으로 저장하고 "실제로 일어난 시각"으로 표시하지 않습니다(기존 [데이터 대응표](../../docs/research/pleos-data-api-matrix.md)의 원칙과 같음).
3. **완료 신호를 두 가지 모두 받습니다.** `onRouteEnded`와 `onRoutingCompleted`를 같은 "완료 관찰" 분류로 묶되, 기존 실행 기록 문서처럼 받은 이벤트 이름은 합치지 않고 남기는 안입니다. 🚧 두 신호가 함께 오면 한 번만 처리하는 방법은 미정입니다.
4. **장소 식별은 `poiId` + `poiSubId` + `poiProvider` 조합**이 가장 안정적인 후보입니다. 2026-11-02 실측에서 내비는 요청 좌표 대신 `poiId`의 좌표로 안내했습니다. 🚧 같은 장소의 `poiId`가 내비 앱 버전이나 제공자에 따라 바뀌는지는 미확인입니다.
5. **최근 목적지 좌표와 실제 안내 좌표가 다를 수 있습니다.** 실측에서 최근 목적지에는 요청 좌표(양재)가, 안내 중 목적지에는 `poiId` 좌표(판교)가 들어 있었습니다. 같은 장소를 좌표로 묶으면 서로 다른 장소로 볼 수 있으므로, `poiId`가 있으면 `poiId`로 묶는 안을 제안합니다. 🚧
6. **방문 관찰은 도착 이벤트만으로는 부족할 수 있습니다.** 도착 이벤트는 안내를 켠 경우에만 오고 에뮬레이터 확인도 못 했습니다. FusedLocation 근접 알림은 에뮬레이터에서 동작했으므로 함께 쓰는 안을 제안합니다([FusedLocation](fused-location.md)).
7. 내비 설정에 "주행 이력 삭제: 주행 기록이 삭제되며, 목적지 추천이 초기화됩니다"가 있습니다. **내비 앱은 주행 이력을 갖고 있지만 SDK로 꺼내는 메서드는 없습니다.**

## 남은 확인

- 🚧 `onDestinationArrived`의 실제 발생 조건·중복·오차: 에뮬레이터 NMEA 체크섬 결함으로 재현 불가. 체크섬이 맞는 위치 신호나 실차 필요
- 🚧 `onDrivingInfo`가 주행 중 주기적으로 오는지, `onRoutingCompleted`가 오는 조건(10/26·11/2 모두 미수신), `onDestinationChanged`가 오는 조건(경로 요청에는 오지 않음)
- 🚧 `remainDestinationChargingValue`, `heading`, `RouteStartInfo.tollFare`의 단위
- 🚧 최근 목적지의 개수 상한·정렬·보존 기간
- 🚧 실차에서의 동작

## 부록 A. 교통 상황

- **`TrafficStatus`**: `summary: TrafficCongestionSummary`, `congestionItemList: List<TrafficCongestionInfo>`, `trafficEventList: List<TrafficEventInfo>`
- **`TrafficCongestionSummary`**: `totalCongestionDist`(m), `totalCongestionTime`(초, `Long`), `totalCongestionAvrSpeed`(km/h)
- **`TrafficCongestionInfo`**: `offset`(m, 현재 위치에서 정체 시작까지), `distance`(m), `trafficCongestionTime`(초), `trafficCongestionType`(`UNKNOWN`, `FAST`, `MODERATE`, `SLOW`, `HEAVY`), `avrSpeed`(km/h), `roadName`, `startCrossName`, `endCrossName`
- **`TrafficEventInfo`**: `latitude`, `longitude`, `eventType`(`ETC`, `ACCIDENT`, `ROAD_DAMAGE`, `REPAIRING`, `EVENT`, `DISASTER`), `startTime`·`endTime`(**문자열**, 예 `"2023-11-05T22:08:28"`, 시간대 표기 없음), `description`

## 부록 B. 안전 안내(루플레 용도 없음)

- **`CameraAlert`**: `id`, `type: CameraType`(고정·이동·구간 단속 등 10종), `status`, `speedLimit`(km/h), `remainDistance`(m), `sectionAvrSpeed`(km/h), `isOverSpeed`, `isOverSectionAvrSpeed`
- **`CautionPoint`**: `id`, `type: CautionPointType`(과속방지턱·어린이보호구역 등 23종), `remainDistance`(m)
- **`TBTInfo`**: `type: TurnType`(회전 종류 43종, 숫자 값 있음), `distance`(m, `Double`), `description`
- **`ChargerOperator`**: `id`, `name`
