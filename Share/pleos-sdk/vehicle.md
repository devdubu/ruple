# Vehicle SDK: 차량 상태 조회·제어와 데이터 모양

차량의 문·창문·공조·좌석·조명·배터리·연료·주행 거리 등을 읽고, 일부를 제어하는 SDK입니다. 루플레에서는 M1 근거 수집·정규화의 차량 상태 근거와, M5 차량 동작 실행 연계의 실행 후보에 해당합니다.

- 작성: 2026-11-02, 트랙 A 담당자(유찬호)
- 상태: 초안. 프로젝트 책임자 확인 전
- 기준 버전: `ai.pleos.playground:Vehicle:2.3.2`, 전이 의존성 `vehicle-data:1.1.11`. 비교용으로 구버전 `2.0.3`의 클래스 이름을 확인함
- 근거: Pleos 공개 Maven 저장소의 `-sources.jar`(소스 확인)와 **2026-11-02 에뮬레이터 실측**(호출 확인, [실측 기록](../raw/README.md#vehicle)). 실측한 항목은 "1차 후보" 표의 "실측" 칸에 적었습니다
- 규모: 기능 묶음 20개, 선언된 메서드 517개(같은 이름의 겹치는 형태와 숨김 메서드 포함, 세는 방법은 [검증 기록](../README.md#검증-기록)). 루플레와 관련 있는 것 위주로 정리하고 나머지는 이름만 적었습니다
- 표기: [확인 수준 표기](../README.md#확인-수준-표기). SDK 소스 원문은 저장소에 넣지 않았습니다

## 요약

- 조회는 모두 콜백으로 오고, **모든 값이 null일 수 있습니다.** 차종마다 지원이 달라 지원 여부 확인이 먼저입니다.
- **차량 속도·시동 상태·주차 브레이크를 읽는 공개 메서드가 없습니다.** 기어 API는 숨김(`@hide`) 처리돼 있습니다.
- 값에 **측정 시각이 없습니다.**
- 호출 확인(에뮬레이터): 주행거리·주행 가능 거리는 **값이 같아도 약 4초마다 반복해서** 오고, 배터리·기어·브레이크는 **바뀔 때만** 약 0.25초 뒤 옵니다. 연료·엔진오일 양·워셔액은 에뮬레이터가 지원하지 않습니다.
- **오류 클래스 `VehicleException`·`ErrorCode`가 배포 파일에서 난독화돼 있어**, 앱은 오류 코드를 `message` 문자열로만 알 수 있습니다.
- 제어 실패에는 **주행 중 제한(`ERROR_DRIVING_RESTRICTED`)** 이 따로 있습니다.
- 차량 제어 권한은 Pleos 문서상 접근 "준비 중"입니다([S05]). 🚧

## 동작 방식

```kotlin
val vehicle = Vehicle(context)
vehicle.initialize()
vehicle.getEvBattery().getEvBatteryStateOfCharge(
    onComplete = { soc: Int? -> /* 값 또는 null */ },
    onFailed = { e: Exception -> /* VehicleException */ },
)
vehicle.release()
```

- `Vehicle(context)` → `initialize()` → `getXxx()`로 기능 묶음을 얻은 뒤 호출합니다. 위 예시는 사용 형태를 보이려고 트랙 A가 쓴 것입니다.
- 메서드 종류는 다섯 가지입니다.
  - `check…Capabilities(onComplete, onFailed)`: 이 차량이 그 기능을 지원하는지와 접근 수준
  - `get…(onComplete, onFailed)`: 현재 값 한 번 읽기
  - `register…(listener)`, `unregister…(listener)`: 값이 바뀔 때마다 받기
  - `set…`, `move…`, `select…`: 제어
- **모든 조회 결과는 null일 수 있습니다**(`Int?`, `Boolean?` 등). null과 실패(`onFailed`)는 다른 상황입니다. 🚧 어떤 경우 null이 오는지는 호출 확인이 필요합니다.
- 리스너는 모두 `onFailed(e: Exception)`를 공통으로 가집니다. 예: `GearSelectionListener.onSelected(gear: VehicleGear?)`.
- 내부적으로는 차량 서비스와 AIDL로 통신하며 **원본 값은 문자열**입니다. 조회 결과는 `(속성 이름 String, 영역 번호 Int, 값 String?)`으로 오고, SDK가 이를 `Int`·`Float`·`Boolean`·열거형 등으로 바꿔 앱에 줍니다. 설정할 때도 값을 문자열로 보내며, 배열 값과 지원 정보는 JSON(Gson)입니다.

### 지원 여부와 접근 수준

- **`CapabilityConfig(accessType: AccessType = NONE)`**
- **`AccessType`**: `NONE`, `READ`, `WRITE`, `READ_WRITE`
- 영역이 있는 기능(문·창문·좌석 등)은 지원 영역 목록이나 영역별 값 범위(`AreaBounds<Int>`)를 함께 줍니다.

### 영역(Area)

좌석·문·창문 등은 위치를 지정합니다. 예: `DoorArea(DoorValue.ROW_1_LEFT)`. 영역 종류는 `SeatArea`, `DoorArea`, `WindowArea`, `MirrorArea`, `WheelArea`, `TurnSignalArea`, `GlobalArea`입니다.

### 오류

**`VehicleException.errorCode: ErrorCode`**

| 코드 | 값 | 뜻 |
| --- | --- | --- |
| `ERROR_INTERNAL_SERVICE` | 30001 | 차량 서비스 내부 오류 |
| `ERROR_SERVICE_CONNECTION_FAILURE` | 40001 | 서비스 연결 실패 |
| `ERROR_DRIVING_RESTRICTED` | 50001 | **주행 중 제한**으로 거부 |
| `ERROR_NOT_SUPPORTED_PROPERTY` | 60001 | 지원하지 않는 속성 |
| `ERROR_NOT_SUPPORTED_VALUE_TYPE` | 60002 | 지원하지 않는 값 형식 |
| `ERROR_NOT_SUPPORTED_AREA` | 60003 | 지원하지 않는 영역 |
| `ERROR_EMPTY_RESULT` | 70001 | 결과 없음 |
| `ERROR_SECURITY_PERMISSION` | 800001 | 권한 없음 |
| `ERROR_UNDEFINED` | 99999 | 알 수 없음 |

이 오류들을 근거 상태와 실행 결과로 나누는 방법은 [계약 검토 제안](00-overview.md#계약-검토-제안)에 있습니다.

## 권한

`pleos.car.permission.` 뒤에 붙는 이름입니다. 읽기와 제어 권한이 나뉩니다.

| 영역 | 읽기 | 제어 |
| --- | --- | --- |
| 주행(기어·브레이크·주행 거리·주행 모드·조향 각도) | `CAR_DRIVE` | `CONTROL_CAR_DRIVE` |
| 에너지(배터리·연료) | `CAR_ENERGY` | `CONTROL_CAR_ENERGY` |
| 차량 정보(VIN·배터리 용량·표시 단위) | `CAR_INFO` | `CONTROL_CAR_INFO` |
| 공조(핸들 열선 포함) | `CAR_CLIMATE` | `CONTROL_CAR_CLIMATE` |
| 좌석(좌석 열선·통풍 포함) | `CAR_SEATS` | `CONTROL_CAR_SEATS` |
| 문 | `CAR_DOORS` | `CONTROL_CAR_DOORS` |
| 창문·와이퍼 | `CAR_WINDOWS` | `CONTROL_CAR_WINDOWS` |
| 조명·방향지시등 | `CAR_LIGHTS` | `CONTROL_CAR_LIGHTS` |
| 거울 | `CAR_MIRRORS` | `CONTROL_CAR_MIRRORS` |
| 안전·타이어 | `CAR_SAFETY` | `CONTROL_CAR_SAFETY` |
| 하이패스(ETCS) | `CAR_TOLL` | `CONTROL_CAR_TOLL` |

- `PRIVATE_CAR_…` 권한도 정의돼 있습니다. 타이어 공기압 조회처럼 숨김 메서드에 붙어 있어 일반 앱용이 아닌 것으로 보입니다.
- 🚧 각 권한의 보호 수준(설치 시 자동 허용인지, 사용자 동의가 필요한지)은 소스에 적혀 있지 않습니다.
- 🚧 Pleos 문서는 Vehicle State(상태 읽기)를 바로 쓸 수 있는 항목으로, Vehicle Control(제어)을 "준비 중" 항목으로 소개합니다([S05]). 제어 권한을 실제로 받을 수 있는지는 개발 프로젝트의 승인 상태에 달려 있습니다.

## 조회 항목

### 1차 후보(트랙 A 제안)

기준 문서의 상태형 관리 대상("연료·배터리·워셔액·저압·정비·문·창문·공조", [전체 아키텍처](../../docs/planning/full-architecture-review-2026-10-26.md))과, 정차 판단에 필요한 항목을 골랐습니다. 🚧 실제 1차 범위는 이 제안과 별개로 정해집니다.

| 근거 | 메서드(조회 / 변화 구독) | 값 타입 | 단위·값 | 권한 | 실측(2026-11-02 에뮬레이터) |
| --- | --- | --- | --- | --- | --- |
| 연료 잔량 | `Fuel.getFuelPercent` / `registerFuelPercent` | `Int?` | % | `CAR_ENERGY` | ❌ 미지원(`ERROR_NOT_SUPPORTED_PROPERTY`) |
| 배터리 잔량 | `EvBattery.getEvBatteryStateOfCharge` / `registerEvBatteryStateOfCharge` | `Int?` | % | `CAR_ENERGY` | ✅ `72`(Integer). 바뀔 때만, 약 0.25초 뒤 |
| 주행 가능 거리 | `Odometer.getRangeRemainingDistance` / `registerRangeRemainingListener` | `Float?` | m | `CAR_DRIVE` | ✅ `350000`(Float, m). 약 4초마다 반복 |
| 누적 주행 거리(정비 주기 계산) | `Odometer.getCurrentDistanceDriven` / `registerDistanceDriven` | `Float?` | km | `CAR_DRIVE` | ✅ `12346`(Float, km). 약 4초마다 반복, 바뀐 값은 0.4~1.4초 뒤 |
| 엔진오일 양 | `Safety.getEngineOilLevelState` | `OilLevelState?` | `LOW`, `HIGH`, `NORMAL`, `ERROR`, `CRITICALLY_LOW` | `CAR_SAFETY` | ❌ 미지원(`ERROR_NOT_SUPPORTED_PROPERTY`) |
| 워셔액 부족 경고 | `Safety.hasLowWasherFluidWarning` | `Boolean?` | | `CAR_SAFETY` | ❌ 미지원(`ERROR_NOT_SUPPORTED_PROPERTY`) |
| 타이어 저압 기준값 | `Tire.getLowTirePressure(area)` | `Float?` | kPa. 현재 공기압 조회는 숨김 API | `CAR_SAFETY` | 🚧 미실측 |
| 문 잠금 | `Door.getDoorLockState(area)` / `registerDoorLockState` | `Boolean?` | | `CAR_DOORS` | ✅ `true`·`false`. 바뀔 때마다 이벤트. 영역은 `[HOOD]`와 앞뒤 문 4개 묶음만 지원, 운전석 하나로는 읽기 불가 |
| 창문 열림 정도 | `Window.getCurrentWindowPosition(area)` | `Int?` | 범위는 지원 정보의 `AreaBounds`(에뮬레이터 0~10) | `CAR_WINDOWS` | ✅ 범위 **0~10**(Integer). 콘솔 40% → `4` |
| 실내 온도 | `HVAC.getHvacTemperatureCurrent(area)` | `Float?` | °C(단위 지정 형태도 있음) | `CAR_CLIMATE` | ✅ `19.1`(Float, °C), 운전석 영역 |
| 공조 전원 | `HVAC.getHvacPowerState(area)` | `Boolean?` | | `CAR_CLIMATE` | ✅ `true`·`false`. 좌석 5개 묶음 영역만 지원 |
| 기어(정차 판단 후보) | `Gear.getCurrentGearSelectionState` / `registerGearSelection` | `VehicleGear?` | `GEAR_PARK`, `GEAR_DRIVE`, `GEAR_REVERSE`, `GEAR_NEUTRAL`, `GEAR_1`~`GEAR_9`, `GEAR_UNKNOWN`. **숨김 API** | `CAR_DRIVE` | ✅ `GEAR_DRIVE`·`GEAR_PARK`. 숨김 API이지만 동작. 바뀔 때만, 약 0.25초 뒤 |
| 브레이크 페달 | `Brake.getCurrentBrakePedalStatus` / `registerBrakePedalStatus` | `Boolean?` | true = 밟는 중 | `CAR_DRIVE` | ✅ `true`·`false`. 바뀔 때만, 약 0.25초 뒤 |

### 참고 항목

| 근거 | 메서드 | 값 타입 | 단위·값 | 권한 |
| --- | --- | --- | --- | --- |
| 주행 모드 | `DrivingMode.getCurrentDrivingModeState` | `DrivingModeType?` | `NORMAL`, `ECO`, `SPORT` | `CAR_DRIVE` |
| 크루즈 상태·목표 속도 | `DrivingMode.getCruiseControlState`, `getCruiseControlTargetSpeed` | `CruiseControl?`, `Float?` | 상태 6종, m/s | `CAR_DRIVE` |
| 트립 주행 거리(이번·누적·주유 후) | `Odometer.getTripCurrentDrivingDistance` 등 | `Float?` | m | `CAR_DRIVE` |
| 트립 주행 시간(이번·누적·주유 후) | `Odometer.getTripCurrentDrivingTime` 등 | `Int?` | 🚧 단위 설명 없음 | `CAR_DRIVE` |
| 배터리 에너지·용량 | `EvBattery.getEvBatteryLevel`, `getEvBatteryCapacity` | `Float?` | Wh | `CAR_ENERGY`, `CAR_INFO` |
| 충전 중 여부 | `EvBattery.getEvChargeSwitchState` | `Boolean?` | | `CAR_ENERGY` |
| 전비·연비(순간·현재·누적·충전/주유 후) | `EvBattery.get…EvEfficiency`, `Fuel.get…FuelEconomy` | `Float?` | 🚧 단위 설명 없음 | `CAR_ENERGY` |
| 설정 온도, 에어컨·자동 공조 | `HVAC.getHvacTemperature(area, unit)`, `getHvacAcState`, `getHvacAutoState` | `Float?`, `Boolean?` | | `CAR_CLIMATE` |
| 좌석 착석·안전띠 | `Seat.getCurrentSeatOccupancy`, `getCurrentSeatBeltBuckledState` | `Boolean?` | | `CAR_SEATS` |
| 브레이크액·변속기 오일 | `Safety.getBrakeFluidLevelState`, `getTransmissionOilLevelState` | `OilLevelState?` | | `CAR_SAFETY` |
| 경고등 | `Safety.getTelltalesInfo` / `registerTelltales` | `Telltales` | 경고등 종류·상태·색 | `CAR_SAFETY` |
| 온도 표시 단위 | `Display.getCurrentTemperatureDisplayUnit` | `TemperatureUnit?` | | `CAR_INFO` |
| 차대번호·연결 자원 이름 | `CarInfo.getVINInfo`, `getCRNInfo` | `String?` | **차량 식별 정보** | `CAR_INFO` |

### 주의할 점

- **`Gear`(기어)는 소스에서 `@hide`로 표시돼 있고**, `Vehicle.getGear()`도 숨김입니다. 에뮬레이터에서는 일반 앱이 읽기·구독 모두 할 수 있었습니다(호출 확인). 정식 지원이라고 장담할 수는 없습니다. 🚧
- 타이어 공기압 조회(`Tire.getTirePressure` 등)와 `CarInfo.getCapabilityInfo`도 숨김이며 `PRIVATE_` 권한이 필요합니다.
- **차량 속도, 시동 상태, 주차 브레이크를 읽는 공개 메서드가 2.3.2에 없습니다.** 속성 정의(`PleosPropertyIds`)에는 `PERF_VEHICLE_SPEED`, `IGNITION_STATE`, `PARKING_BRAKE_ON`이 있고 열거형 `IgnitionState`(`UNDEFINED`, `LOCK`, `OFF`, `ACC`, `ON`, `START`)도 있지만, 이를 쓰는 메서드가 없습니다. 구버전 2.0.3에는 `DrivingMode.getSpeedListener`와 `VehicleSpeedListener`가 있었습니다.
- `Vehicle` 클래스 설명의 예시에 나오는 `Display.getCurrentSpeedDisplayUnit()`은 실제 `Display`에 없습니다. 공식 문서 예시도 실제 버전과 대조해야 합니다.
- `Odometer.getTripInstantaneousDrivingDistance`는 사용 중단 예정입니다.
- **연료 종류(엔진 차량·전기차 등)를 읽는 공개 메서드가 없습니다.** 열거형 `FuelType`은 정의돼 있지만 공개 기능 묶음(`api/`)의 어느 메서드도 이를 돌려주지 않습니다.
- 경고등 읽기(`Safety.getTelltalesInfo`)는 소스 표시와 달리 `CAR_SAFETY` 권한으로는 거부됐습니다(`SecurityException: getTelltalesInfo need Permission`, 호출 확인). 변화 구독(`registerTelltales`)은 `PRIVATE_CAR_SAFETY` 권한이 필요합니다. 일반 앱은 쓰기 어려워 보입니다.
- 경고등(`Safety.getTelltalesInfo`)의 종류(`TelltaleType`)에는 `PARKING_BRAKE`, `ENGINE_OIL_PRESSURE`(엔진오일 압력), `ENGINE_TEMPERATURE`, `ENGINE` 등이 있습니다. 경고등은 그 시점의 경고이며, 정비 시기를 알려 주는 값은 아닙니다.
- 주행 기록 묶음(`TripStatistics<T>`: `current`, `instantaneous`, `cumulative`, `sinceRefill`, `raw`)은 **차량이 지금 보여 주는 누계 값**입니다. 과거 운행별 이력이 아닙니다.
- **VIN·CRN은 차량을 특정하는 식별 정보입니다.** 저장·전송하지 않는 것을 기본으로 제안합니다.

## 제어 항목(M5, 트랙 B 판단 대상)

M5는 트랙 B 영역입니다. 아래는 트랙 A가 조사 중에 함께 정리한 참고 자료이고, 어떤 제어를 쓸지는 트랙 B와 기존 Q03 결정 사항입니다. 🚧

| 기능 | 메서드 | 넣는 값 | 권한 |
| --- | --- | --- | --- |
| 공조 전원·에어컨·자동·최대 냉방 | `HVAC.setHvacPower`, `setHvacAc`, `setHvacAuto`, `setHvacMaxAc` | `area: SeatArea`, `Boolean` | `CONTROL_CAR_CLIMATE` |
| 설정 온도 | `HVAC.setHvacTemperature` | `area`, `Float`, `TemperatureUnit` | `CONTROL_CAR_CLIMATE` |
| 바람 세기·방향 | `HVAC.setHvacFanSpeed`, `setHvacFanDirection` | `Int` / `FanDirectionType` | `CONTROL_CAR_CLIMATE` |
| 성에 제거·최대 성에 제거 | `HVAC.setHvacDefroster`, `setHvacMaxDefrost` | `WindowArea`·`SeatArea`, `Boolean` | `CONTROL_CAR_CLIMATE` |
| 내기 순환·자동 내기·공기 청정 | `HVAC.setHvacRecirculation`, `setHvacAutoRecirculation`, `setHvacAirCleaner` | `Boolean` | `CONTROL_CAR_CLIMATE` |
| 좌석 열선·냉방 | `Seat.setHvacSeatTemperature` | `area`, `Int` | `CONTROL_CAR_SEATS` |
| 좌석 통풍 | `Seat.setHvacSeatVentilation` | `area`, `Int` | `CONTROL_CAR_SEATS` |
| 핸들 열선 | `SteeringWheel.setHvacSteeringWheelHeat` | `Int` | `CONTROL_CAR_CLIMATE` |
| 사이드미러 열선 | `SideMirror.setHvacSideMirrorHeat` | `MirrorArea`, `Int` | `CONTROL_CAR_MIRRORS` |
| 좌석 기억 위치 | `Seat.selectSeatMemory` | `area`, `Int` | `CONTROL_CAR_SEATS` |
| 창문 열기·잠금 | `Window.setWindowPosition`, `setWindowLock` | `area`, `Int` / `Boolean` | `CONTROL_CAR_WINDOWS` |
| 문 잠금 | `Door.setDoorLock` | `area`, `Boolean` | `CONTROL_CAR_DOORS` |
| 실내 무드등 | `Light.setAmbientLightSwitch`, `setAmbientLightBrightness`, `setAmbientLightBrightnessColor`(ARGB) | `area`, 값 | 소스 표시는 읽기 권한 `CAR_LIGHTS` 🚧 |
| 충전 시작·중지·목표 충전량 | `EvBattery.setEvChargeSwitch`, `setEvChargePercentLimit`(%) | `Boolean` / `Float` | `CONTROL_CAR_ENERGY` |

- 제어 결과 콜백은 대부분 `(영역, 적용된 값?)` 형태입니다. 예: `setHvacAc` → `onComplete(SeatArea, Boolean?)`. 이 값은 [`VehicleActionReport` 제안](00-overview.md#계약-검토-제안)의 "관찰된 적용 값"에 해당하며, 실제 상태 변화의 확정은 아닙니다.
- 열선·통풍 단계 값(`Int`)의 범위는 지원 정보(`check…Capabilities`)에서 확인해야 합니다. 🚧
- 무드등 설정 메서드에 제어 권한이 아니라 읽기 권한(`CAR_LIGHTS`)이 붙어 있습니다. 소스 표기 오류일 수 있어 호출 확인이 필요합니다. 🚧
- 문 열기(`setDoorPosition`), 주행 가능 거리 쓰기(`setRangeRemainingDistance`)처럼 위험하거나 실행 대상이 아닌 제어는 루틴 대상에서 빼는 것이 트랙 A 의견입니다. 판단은 트랙 B가 합니다.

## 그 밖의 기능 묶음(이름만)

- **Light**: 전조등(상향·하향)·미등·안개등·실내등·독서등의 스위치·상태(`LightSwitch`, `LightState`), 주행 모드별 무드등 색 자동
- **Window**: 블라인드, 스마트 글라스(상태·단계·구역)
- **Wiper**: 와이퍼 상태·스위치
- **Seat**: 좌석 앞뒤·높이·기울기·등받이·머리받침·허리 지지·안전띠 높이 위치 조회와 이동(`MoveControl`)
- **Door**: 글로브박스 잠금
- **TurnSignal**: 방향지시등 상태
- **SteeringWheel**: 앞바퀴 조향 각도(도)
- **Toll**: 하이패스 안내 음량
- **Safety**: 에어백 전개·활성, 안전띠 미착용 경고, 전원 차단 경고

## 트랙 A 해석과 제안

1. **"정차 중" 조건을 속도로 판단할 수 없습니다.** 숨김 API인 기어 `GEAR_PARK`는 에뮬레이터에서 동작했으므로 1순위 후보로 제안합니다. 🚧 실차에서도 되는지 확인 뒤 결정
2. **조회 결과를 근거 상태로 나눕니다.** 값 있음·조회 실패·미지원을 [`EvidenceContext` 제안](00-overview.md#계약-검토-제안)대로 구분하는 안입니다.
3. **지원 여부를 먼저 확인합니다.** 지원하지 않는 루틴을 제안하지 않도록, M1이 지원 정보를 "미지원" 근거로 받는 안을 제안합니다. 🚧 어느 모듈이 어떤 계약으로 줄지는 프로젝트 책임자·트랙 B와 정할 사항입니다.
4. **차량 값도 시각이 없습니다.** 앱의 수신 시각을 함께 저장합니다.
5. **반복해서 오는 값은 바뀔 때만 저장합니다.** 주행거리·주행 가능 거리는 같은 값이 몇 초마다 다시 오므로, 받은 값을 모두 쌓으면 같은 기록이 계속 늘어납니다. 직전 값과 다를 때만 저장하는 안을 제안합니다.
6. **엔진오일 루틴은 오일 양이 아니라 주행거리와 마지막 정비 시점으로 판단합니다.** 엔진오일 양은 에뮬레이터에서 미지원이고, 소스 주석도 "양"이지 "교체 시기"가 아닙니다.
7. **"미지원"이 메서드마다 다른 모양으로 옵니다.** 지원 확인은 `ERROR_NOT_SUPPORTED_PROPERTY`, 값 읽기는 `IllegalArgumentException: property ID is not in carPropertyConfig list…` 메시지였습니다. M1이 두 경우를 모두 "미지원"으로 묶어야 합니다.

## 남은 확인

- ~~에뮬레이터 가상 콘솔에서 위 조회 값이 실제로 나오는지~~ → 2026-11-02 주요 5항목 호출 확인. 🚧 null이 언제 오는지는 관찰하지 못함(이번 실측에서 null 없음)
- ~~숨김 API(`Gear`)를 일반 앱이 호출할 수 있는지~~ → 에뮬레이터에서 호출 확인
- 🚧 연료·엔진오일 양·워셔액: 에뮬레이터 미지원이라 실차(엔진차) 확인 필요
- ~~문·창문·공조~~ → 2026-11-02 호출 확인. 🚧 타이어 저압 기준값은 미실측
- 🚧 영역이 있는 항목은 **차가 지원하는 영역 묶음으로만** 읽힘(에뮬레이터: 문 4개 묶음, 좌석 5개 묶음). 실차의 영역 구성은 다를 수 있으므로 지원 확인(`check…Capabilities`)으로 영역을 먼저 받아야 함
- 🚧 주행 시간·전비·연비의 단위
- 🚧 제어 권한(`CONTROL_…`)을 개발 프로젝트에서 받을 수 있는지
- 🚧 가상 기기·실차에 깔린 Vehicle 서비스 버전

## 출처

- [S05] Pleos 프로젝트 생성·SDK 접근 신청: https://document.pleos.ai/en/docs/pleos-only/create-my-project

[S05]: https://document.pleos.ai/en/docs/pleos-only/create-my-project
