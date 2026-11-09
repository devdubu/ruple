# Pleos 원본(raw) 데이터: 에뮬레이터 실측 기록

Pleos SDK를 에뮬레이터에서 실제로 호출해서 받은 값을 모은 폴더입니다. 트랙 B 담당자(황규희)가 계약 초안·DB 설계를 검토할 때 필드 이름, 형식, 값이 오는 방식을 바로 참고할 수 있게 정리했습니다.

- 작성: 2026-11-02, 트랙 A 담당자(유찬호)
- 상태: 초안. 프로젝트 책임자 확인 전
- 표기: [확인 수준 표기](../README.md#확인-수준-표기). 이 폴더의 값은 모두 **호출 확인** 수준입니다
- **값은 모두 에뮬레이터 입력값입니다.** 실제 차량·실제 사용자의 데이터가 아닙니다. 장소는 공개 장소(42dot 사옥, 서울시청)이고, 차량 값은 Virtual Console로 넣은 값입니다

## 자료 구분

| 자료 | 위치 | 성격 |
| --- | --- | --- |
| **2026-11-02 실측** | [`emulator-2026-11-02/`](emulator-2026-11-02/) | 이 맥북의 에뮬레이터에서 SDK가 앱에 준 값을 **값까지 그대로** 기록 |
| 2026-10-26 호출 기록 | [`docs/research/results/`](../../docs/research/results/) | 프로젝트 책임자 환경의 첫 호출 시험. 개인정보 보호를 위해 **필드 이름·개수·종류 값만** 기록함. 아래에 요약 |
| 합성 모양 예시 | [`Share/examples/sdk-samples/`](../examples/sdk-samples/) | SDK 소스에 맞춰 지어낸 값. 실측으로 대체하지 못한 모양(도착 이벤트, `requestTrip` 결과 등)을 볼 때만 참고 |

## 실측 환경과 방법

| 항목 | 값 |
| --- | --- |
| 가상 기기 | Pleos Connect 2.1.0(`crp_avd_arm64`), Android 14(API 34), arm64, 사용자 10 |
| 기기 서비스 | 내비 서비스 `3.0.4`, 내비 앱 `3.3.2-rc5-hotfix.3`(10/26과 같음) |
| SDK | NaviHelper `3.0.5`, Vehicle `2.3.2`, FusedLocation `1.1.3` |
| 검증 앱 | [`prototypes/pleos-nav-probe`](../../prototypes/pleos-nav-probe/) `0.4.0`~`0.4.1` |
| Android Emulator | `37.2.13` |

- 앱은 SDK가 준 객체를 공개 getter로 읽어 JSON으로 적습니다. 그래서 **원본 전송 형식이 아니라 "앱이 받은 객체의 모양"** 입니다. `Float` 값도 JSON에서는 `12345`처럼 소수점 없이 보일 수 있습니다(값 형식은 함께 적은 `value_type`을 보세요).
- 차량 값은 Virtual Console의 HTTP 요청(예: `PUT /vehicle/odometer?traveled_distance_km=12345`)으로 바꿨습니다. 보낸 시각과 앱이 받은 시각을 비교해 지연을 쟀습니다.
- 위치는 `adb emu geo fix`로 에뮬레이터 GPS를 1초에 한 번씩 옮겼습니다.
- FusedLocation 권한(`dangerous`)은 시험 앱에만 `adb shell pm grant`로 허용했고, 거부 상태도 `pm revoke`로 따로 시험했습니다.
- Virtual Console은 **브라우저 페이지가 열려 있을 때만** 값을 바꿉니다. 페이지가 3초마다 보내는 `POST /browser/session` 신호가 없으면 `503 emulator_inactive`를 돌려줍니다. 자동 실측에서는 이 신호를 스크립트가 대신 보냈습니다.
- `requestTrip`·`onDrivingInfo`는 검증 앱이 SDK의 `kotlinx.serialization` 직렬화기로 기록했습니다. **SDK가 내비 앱과 주고받는 JSON 형식 그대로**입니다.
- 수집 명령: `capture_probe.py --probe lists|navigation|vehicle|location`. 원본 기록은 Git 제외 폴더 `local-artifacts/`에만 있습니다.

## 파일 목록

### NaviHelper(`navihelper/`)

| 파일 | 데이터 클래스 | 받은 상황 |
| --- | --- | --- |
| [`bookmark-info-list.json`](emulator-2026-11-02/navihelper/bookmark-info-list.json) | `List<BookmarkInfo>` | 등록 전 초기 상태. HOME·OFFICE 2개, **이름·주소·식별자가 비고 좌표 0·0** |
| [`recent-destination-info-list.json`](emulator-2026-11-02/navihelper/recent-destination-info-list.json) | `List<RecentDestinationInfo>` | 42dot 경로를 요청한 뒤. **요청한 좌표(양재)가 그대로 저장됨** |
| [`destination-info-idle.json`](emulator-2026-11-02/navihelper/destination-info-idle.json) | `DestinationInfo` | 안내 없음. 빈 문자열·0으로 채워져 옴(null 아님) |
| [`destination-info-guiding.json`](emulator-2026-11-02/navihelper/destination-info-guiding.json) | `DestinationInfo` | 안내 중. **좌표가 요청과 다른 판교 좌표**(아래 설명) |
| [`route-state-info-idle.json`](emulator-2026-11-02/navihelper/route-state-info-idle.json) | `RouteStateInfo` | 안내 없음(`SAFE_GUIDING`) |
| [`route-state-info-guiding.json`](emulator-2026-11-02/navihelper/route-state-info-guiding.json) | `RouteStateInfo` | 안내 중(`ROUTE_GUIDING`, `isRouting=false`) |
| [`current-location-info.json`](emulator-2026-11-02/navihelper/current-location-info.json) | `CurrentLocationInfo` | 에뮬레이터 내비의 고정 위치 |
| [`route-start-info.json`](emulator-2026-11-02/navihelper/route-start-info.json) | `RouteStartInfo` | `onRouteStarted` |
| [`route-info-request.json`](emulator-2026-11-02/navihelper/route-info-request.json) | `RouteInfo` | `requestRoute()`에 **보낸** 값 |
| [`route-event-sequence.json`](emulator-2026-11-02/navihelper/route-event-sequence.json) | 이벤트 순서 | 경로 요청 → 시작 → 취소까지 받은 콜백과 시각 |
| [`trip-request.json`](emulator-2026-11-02/navihelper/trip-request.json) | `TripRequest` | `requestTrip()`에 **보낸** 값(직렬화 JSON) |
| [`trip-info.json`](emulator-2026-11-02/navihelper/trip-info.json) | `TripInfo` | `onTripInfo`. 예상 거리·시간·도착 시 배터리·구간별 교통(직렬화 JSON) |
| [`driving-info-route-started.json`](emulator-2026-11-02/navihelper/driving-info-route-started.json) | `DrivingInfo` | 경로 시작 때 온 `onDrivingInfo`(직렬화 JSON) |
| [`driving-info-route-cancelled.json`](emulator-2026-11-02/navihelper/driving-info-route-cancelled.json) | `DrivingInfo` | 경로 취소 때 온 `onDrivingInfo`(직렬화 JSON) |

- `RouteStateInfo.trafficStatus`는 검증 앱이 객체를 문자열(`TrafficStatus(summary=…)`)로 적었습니다. 필드 구조는 [NaviHelper 문서](../pleos-sdk/navihelper.md)와 [합성 예시](../examples/sdk-samples/navihelper/route-state-info.json)를 보세요.
- `remainDestinationChargingInt`(안내 중 `77399`)의 단위는 소스와 실측 모두로 알 수 없습니다. 🚧

### Vehicle(`vehicle/`)

| 파일 | 내용 |
| --- | --- |
| [`initial-readings.json`](emulator-2026-11-02/vehicle/initial-readings.json) | 항목별 메서드, 지원 확인 결과, 처음 읽은 값·형식·단위 |
| [`console-change-timeline.json`](emulator-2026-11-02/vehicle/console-change-timeline.json) | 콘솔로 값을 바꾼 요청과 SDK가 준 값, 받기까지 걸린 시간 |
| [`repeat-interval-distance-driven.json`](emulator-2026-11-02/vehicle/repeat-interval-distance-driven.json) | 주행거리 구독 이벤트가 같은 값으로 반복해서 온 간격 |
| [`unsupported-and-denied.json`](emulator-2026-11-02/vehicle/unsupported-and-denied.json) | 미지원(연료·엔진오일·워셔액)과 권한 거부(경고등) 오류 메시지 |
| [`body-and-climate.json`](emulator-2026-11-02/vehicle/body-and-climate.json) | 문 잠금·창문·공조 전원·실내 온도의 지원 영역·값 범위, 콘솔 입력 단계별로 읽은 값 |

### FusedLocation(`fused-location/`)

| 파일 | 데이터 클래스 | 내용 |
| --- | --- | --- |
| [`location-data.json`](emulator-2026-11-02/fused-location/location-data.json) | `LocationData` | `getLastKnownLocation` 결과 |
| [`location-updates-excerpt.json`](emulator-2026-11-02/fused-location/location-updates-excerpt.json) | `LocationData` 목록 | 구독으로 받은 첫 12건과 측정 시각→수신 지연 |
| [`proximity-alert-request.json`](emulator-2026-11-02/fused-location/proximity-alert-request.json) | `ProximityAlertRequest` | 등록에 **보낸** 값(서울시청 반경 200m) |
| [`proximity-alert-callbacks.json`](emulator-2026-11-02/fused-location/proximity-alert-callbacks.json) | `ProximityAlertEvent` 등 | `onRegistered`, `onTransition(ENTER)`, `onTransition(EXIT)`과 직전 위치 |
| [`permission-denied.json`](emulator-2026-11-02/fused-location/permission-denied.json) | 오류 | 권한을 거둔 상태에서 세 메서드가 던진 예외 |

## 결과 요약

### NaviHelper

- 조회 5종과 경로 시작·취소, 주행 상태는 10/26 결과와 같았습니다. `onRoutingCompleted`는 이번에도 오지 않았고 구형 `onRouteEnded`만 왔습니다.
- **목적지 도착(`onDestinationArrived`)은 이 에뮬레이터에서 재현할 수 없었습니다.** 원인은 기능 제약이 아니라 **에뮬레이터의 GPS 신호 결함**입니다. 🚧
  - 내비 앱은 안드로이드 위치 값이 아니라 **GPS 원문 문장(NMEA)을 직접 해석**해 위치를 정합니다(로그의 `GpsLocationSource`, `NmeaParser`).
  - Android Emulator `37.2.13`이 만드는 NMEA 문장은 내용과 관계없이 체크섬이 항상 `*47`입니다(실제 값 예: `5F`, `4C`). 내비 앱은 `NMEA checksum mismatch: expected=47, actual=5F`로 모두 버리고, 현재 위치를 기본값인 판교 한 지점(`37.4127212, 127.094681`)으로 둡니다.
  - 위성 수·속도를 넣은 신호(`geo fix … 50 8 20`), 직접 만든 NMEA(`geo nmea`), 기어 D 모두 같았습니다. 안드로이드 위치 자체는 바뀝니다(`dumpsys location`, FusedLocation 수신).
  - Pleos 문서에도 경로 모의 주행 안내가 없습니다. Virtual Console에는 내비·경로 영역이 없습니다.
  - 따라서 "실차에서만 된다"가 아니라 **"체크섬이 맞는 위치 신호를 넣을 수단이 있으면 에뮬레이터에서도 시험할 수 있다"**가 정확합니다.
- **경로 요청 좌표와 안내 좌표가 다릅니다.** 42dot을 양재 좌표(`37.4854, 127.0364`)와 장소 식별자로 요청했더니, 안내는 같은 식별자의 판교 좌표(`37.4129, 127.0938`, 남은 거리 50m)로 했습니다. 반면 최근 목적지에는 요청한 양재 좌표가 저장됐습니다. 장소 식별자가 좌표보다 우선하는 것으로 보입니다. 🚧
- **`requestTrip`(예상 계산)은 바로 응답했습니다.** 거리 `12319`m, 예상 시간 `1129`초, 도착 시 배터리 `97`%, 에너지 사용 `1567.7`(🚧 단위 미상), 구간별 교통(`trafficConditions`의 비율 구간과 `SLOW`·`MODERATE`·`FAST`)이 왔습니다. 이때는 **요청한 좌표(양재)로 계산**했습니다. 경로 안내가 장소 식별자 좌표(판교)를 쓴 것과 다릅니다.
- `onDrivingInfo`는 경로 시작 때(이름·남은 시간·거리·`targetSoc` 등)와 취소 때(0으로 채워짐) 한 번씩 왔습니다. 차가 움직이지 않아 주기적으로 오는지는 모릅니다. 🚧
- `onDestinationChanged`는 경로를 요청해도 오지 않았습니다. `onBookMarkChanged`는 내비 화면에서 즐겨찾기를 바꿔야 해서 시험하지 않았습니다.
- 내비 설정에 "주행 이력 삭제: 주행 기록이 삭제되며, 목적지 추천이 초기화됩니다"가 있습니다. **내비 앱 안에는 주행 이력이 있지만 SDK로 꺼내는 메서드는 없습니다.**

### Vehicle

| 항목 | 지원 확인 | 값(형식, 단위) | 받는 방식 |
| --- | --- | --- | --- |
| 누적 주행거리 | `READ` | `12346`(Float, km) | **값이 같아도 약 4초(1~5초)마다 반복해서 옴.** 바꾼 값은 0.4~1.4초 뒤 반영 |
| 주행 가능 거리 | 확인 메서드 없음 | `350000`(Float, m) | 주행거리와 같은 방식 |
| 배터리 잔량 | `READ` | `72`(Integer, %) | 바뀔 때만, 약 0.25초 뒤 |
| 기어(숨김 API) | 확인 메서드 없음 | `GEAR_DRIVE`(VehicleGear) | 바뀔 때만, 약 0.25초 뒤. **숨김 API이지만 일반 앱에서 동작** |
| 브레이크 | `READ` | `true`(Boolean) | 바뀔 때만, 약 0.25초 뒤. 콘솔은 0~100%로 넣지만 SDK는 밟음 여부만 줌 |
| 연료 잔량 | ❌ `ERROR_NOT_SUPPORTED_PROPERTY` | | 에뮬레이터가 전기차 기준 |
| 엔진오일 양 | ❌ `ERROR_NOT_SUPPORTED_PROPERTY` | | Virtual Console에도 항목 없음 |
| 워셔액 부족 경고 | ❌ `ERROR_NOT_SUPPORTED_PROPERTY` | | Virtual Console에도 항목 없음 |
| 경고등(`getTelltalesInfo`) | | | `CAR_SAFETY` 권한을 넣어도 `SecurityException: getTelltalesInfo need Permission`. 변화 구독은 `PRIVATE_CAR_SAFETY` 권한 필요 |
| 문 잠금 | `READ_WRITE`, 영역은 `[HOOD]`와 `[앞뒤 문 4개 묶음]`만 | `true`·`false`(Boolean) | 바뀔 때마다 이벤트. **운전석 문 하나로는 읽을 수 없음**(`area ID: 0x1 not supported`) |
| 창문 위치 | `READ_WRITE`, 창문별 범위 **0~10** | `4`(Integer) | 콘솔 0~100%를 SDK는 0~10으로 줌(40% → 4, 100% → 10) |
| 공조 전원 | `READ_WRITE`, 영역은 좌석 5개 묶음만 | `true`·`false`(Boolean) | 운전석 하나로는 읽을 수 없음 |
| 실내 현재 온도 | `READ`, 운전석·조수석·전체 | `19.1`(Float, °C) | Virtual Console에 항목이 없어 바꿔 보지 못함 |

- 읽기 권한 `CAR_DRIVE`, `CAR_ENERGY`, `CAR_SAFETY`는 에뮬레이터에서 보호 수준이 `normal`이라 설치만으로 허용됐습니다.
- **오류 클래스 `VehicleException`과 `ErrorCode`가 배포 파일(AAR)에서 난독화돼 있습니다**(`callback.exception.a`). 앱은 오류 코드를 이름으로 구분할 수 없고 `message` 문자열(예: `ERROR_NOT_SUPPORTED_PROPERTY`)로만 알 수 있습니다.
- 지원 확인에서는 `ERROR_NOT_SUPPORTED_PROPERTY`가 오지만, 값 읽기에서는 같은 상황이 `IllegalArgumentException: property ID is not in carPropertyConfig list…` 메시지로 옵니다. 같은 "미지원"이 메서드마다 다른 모양으로 옵니다.

### FusedLocation

- Pleos 문서상 접근 "준비 중" SDK이지만, **공개 Maven으로 빌드하고 권한을 허용하니 에뮬레이터에서 동작했습니다.** 개발 프로젝트·실차에서 쓸 수 있는지는 별개입니다. 🚧
- `isSupported()`는 `true`였습니다.
- 위치 구독은 GPS 입력마다(약 1초) 왔습니다. `timestampMillis`는 **유닉스 시각(밀리초)** 이고, 측정에서 수신까지 1~2ms 걸렸습니다.
- `confidence`는 항상 `5`였습니다. 에뮬레이터 GPS 정확도(5m)와 같은 값이라 정확도(미터)로 보입니다. 🚧 실차 확인 필요
- `heading`, `altitude`는 항상 `0`이었습니다. 에뮬레이터 입력에 값이 없어서일 수 있습니다. 🚧
- **권한이 없으면 세 메서드(`getLastKnownLocation`, `registerFusedLocationCallback`, `addProximityAlert`) 모두 콜백이 아니라 호출 즉시 `SecurityException: need Permission pleos.car.permission.FUSED_LOCATION`을 던집니다.** `isSupported()`는 권한과 관계없이 `true`였습니다.
- **근접 알림은 경계를 지난 첫 위치에서 바로 왔습니다.** 반경 200m 구역에 들어가 중심에서 약 100m인 위치를 받은 순간 `ENTER`, 나와서 약 220m인 위치를 받은 순간 `EXIT`가 왔습니다. 알림에는 시각·위치가 없습니다.

## 원본의 실제 형식

| SDK | SDK 안쪽 원본 | 앱이 받는 것 |
| --- | --- | --- |
| NaviHelper | 내비 앱과 **JSON 문자열**로 주고받음(`kotlinx.serialization`) | 변환된 Kotlin 객체 |
| Vehicle | 차량 서비스와 `(속성 이름, 영역 번호, 값 문자열)`로 주고받음 | `Int?`, `Float?`, `Boolean?`, 열거형 |
| FusedLocation | 위치 서비스와 AIDL 객체(Parcel)로 주고받음 | Kotlin 객체 |

루플레 서버로 보낼 형식은 이 원본과 별개입니다. 원본을 그대로 서버 계약으로 쓰지 않고, M1이 정리한 형태로 계약 초안을 만든 뒤 프로젝트 책임자가 확정합니다([계약 검토 제안](../pleos-sdk/00-overview.md#계약-검토-제안)).

## 2026-10-26 에뮬레이터 호출 기록 요약

공통 환경: Pleos Connect 2.1.0 가상 기기(Android 14, arm64), Android 사용자 10, NaviHelper 3.0.5. 내비 실행 시험 뒤 확인한 설치 버전은 내비 서비스 `ai.pleos.playground.service.navi 3.0.4`, 내비 앱 `ai.umos.maps.android.navigation.app 3.3.2-rc5-hotfix.3`입니다.

### 두 목록 조회: 검증 앱 0.1.0

원본: [`pleos-nav-probe-2026-10-26.json`](../../docs/research/results/pleos-nav-probe-2026-10-26.json), 절차: [두 목록 조회](../../docs/research/pleos-nav-probe-results.md)

| 시점 | 즐겨찾기 | 최근 목적지 |
| --- | --- | --- |
| 초기 상태 | 2개(HOME·OFFICE, **이름·주소·식별자 비어 있음, 좌표 0·0**), 132ms 만에 수신 | 0개(빈 목록), 160ms |
| 즐겨찾기 추가 뒤 | 3개 | 0개 |
| 목적지 지정 뒤 | 3개 | 1개, 196ms |

받은 필드는 소스 정의와 같았습니다. 즐겨찾기 10개, 최근 목적지 9개(`category` 없음). 빈 목록과 "응답 없음"을 구분해 기록했고, 이 시험에서 응답 없음은 없었습니다.

### 내비 실행: 검증 앱 0.2.1

원본: [`pleos-navigation-execution-2026-10-26.json`](../../docs/research/results/pleos-navigation-execution-2026-10-26.json), 절차: [내비 실행](../../docs/research/pleos-navigation-execution.md)

주요 사건을 순서대로 적었습니다. 시간은 검증 앱 시작부터의 경과입니다.

| 경과 | 사건 | 받은 내용 |
| --- | --- | --- |
| 105ms | 서비스 연결 | |
| 140ms | `onDestinationInfo` | 12개 필드 |
| 157ms | `onRouteStateInfo` | `naviMode=SAFE_GUIDING`, `isRouting=false`, `routeOption=RECOMMENDED`, `termsAgreement=true` |
| 175ms | `onCurrentLocationInfo` | 6개 필드 |
| 21.5초 | 조작자가 경로 요청 | |
| 27.1초 | `onRouteStarted` | 5개 필드 |
| 27.1초 | `onRouteEnded` | 사용 중단 예정 콜백. 새 콜백 `onRoutingCompleted`는 **오지 않음** |
| 27.1초 | `onNavigationStatus` | `ROUTE_DRIVE` |
| 27.1초 | `onRouteStateInfo` | `naviMode=ROUTE_GUIDING`, **`isRouting=false`** |
| 286.2초 | 조작자 취소 → `onRouteCancelled` | 약 0.24초 뒤 수신 |
| 286.3초 | `onNavigationStatus` | `FREE_DRIVE` |
| 286.3초 | `onRouteStateInfo` | `naviMode=SAFE_GUIDING`, `isRouting=false` |

- 사건 수: `onRouteStateInfo` 5회, `onDestinationInfo` 4회, `onCurrentLocationInfo` 3회, `onNavigationStatus` 2회(`ROUTE_DRIVE`, `FREE_DRIVE`). 표에는 주요 사건만 적었습니다.
- 안내 중에도 `isRouting`은 `false`였습니다. 원문도 "`isRouting`만으로 안내 활성·종료를 판단하는 규칙을 만들지 않는다"고 적었습니다.
- 목적지 도착(`onDestinationArrived`)은 이 시험에서 일어나지 않았습니다.
- SDK 이벤트에는 검증 앱의 요청 식별자가 없어, 요청과 응답은 시각 순서로만 대응시켰습니다.

## 아직 확인하지 못한 것

- 🚧 NaviHelper 목적지·경유지 도착: 에뮬레이터 GPS 결함(NMEA 체크섬)으로 재현 불가. 체크섬이 맞는 위치 신호를 넣을 수단이나 실차가 필요
- 🚧 NaviHelper `onBookMarkChanged`(내비 화면 조작 필요), `onDrivingInfo`가 주행 중 주기적으로 오는지
- 🚧 Vehicle 연료·엔진오일·워셔액: 에뮬레이터 미지원. 실차에서 되는지도 근거 없음
- 🚧 FusedLocation 위치 공유 차단(개인정보 설정), 앱이 백그라운드일 때의 동작
