# FusedLocation SDK: 위치와 근접 알림(지오펜스)

차량 위치를 받고, 지정한 원형 구역에 들어가거나 나갈 때 알림을 받는 SDK입니다. M1 근거 수집·정규화의 방문 관찰 후보로, 이번 조사에서 가장 중요한 발견입니다.

- 작성: 2026-11-02, 트랙 A 담당자(유찬호)
- 상태: 초안. 프로젝트 책임자 확인 전
- 기준 버전: `ai.pleos.playground:FusedLocation:1.1.3`, 데이터 `fused-location-data:0.0.3`
- 근거: Pleos 공개 Maven 저장소의 `-sources.jar`(소스 확인)와 **2026-11-02 에뮬레이터 실측**(호출 확인, [실측 기록](../raw/README.md#fusedlocation)). 실측한 항목은 표에 "호출 확인"으로 따로 적었습니다
- 🚧 Pleos 문서는 FusedLocation을 접근 "준비 중" 항목으로 소개하고([S05]), 지원 여부 확인과 값이 없을 수 있음을 안내합니다([S08]). **에뮬레이터에서는 공개 Maven으로 빌드하고 권한을 허용하니 동작했습니다.** 개발 프로젝트·실차에서 쓸 수 있는지는 미확인입니다
- 표기: [확인 수준 표기](../README.md#확인-수준-표기). SDK 소스 원문은 저장소에 넣지 않았습니다

## 요약

- 원형 구역을 등록하면 **들어올 때(`ENTER`)와 나갈 때(`EXIT`)** 알림을 줍니다. 내비 안내 없이 간 방문도 관찰할 수 있는 후보입니다.
- 알림에는 **시각과 위치가 없습니다.** 위치 데이터(`LocationData`)에는 측정 시각이 있습니다.
- 권한은 **사용자 동의가 필요한 위험 권한**(`dangerous`)이고, 사용자가 위치 공유를 막을 수 있습니다.

## 권한

`pleos.car.permission.FUSED_LOCATION` 하나입니다. 소스 주석과 에뮬레이터 모두 보호 수준이 **`dangerous`** 입니다. 앱 설치만으로는 허용되지 않고, 실행 중에 사용자에게 허용을 받아야 합니다. 권한이 없으면 **리스너의 `onError`가 아니라 메서드 호출 자체가 `SecurityException`을 던집니다**(호출 확인). 앱은 호출을 예외 처리로 감싸야 합니다.

## 메서드

| 메서드 | 결과 | 설명 |
| --- | --- | --- |
| `initialize()`, `release()` | | 서비스 연결·해제 |
| `isSupported()` | `Boolean` | 위치 서비스 패키지가 기기에 있는지. 초기화·연결과 무관하며 서비스를 시작하지 않음 |
| `getLastKnownLocation(callback)` | `FusedLocationListener.onChanged(LocationData?)` | 마지막으로 알려진 위치 한 번 |
| `registerFusedLocationCallback(listener)`, `unregister…` | `onChanged(LocationData?)` 반복 | 위치 갱신 구독. 호출 확인: 에뮬레이터 GPS 입력마다(약 1초) 옴. 🚧 실차 갱신 주기는 미확인 |
| `addProximityAlert(request, listener)` | `onRegistered(alertId)`, `onTransition(event)`, `onError(e)` | 원형 구역 진입·이탈 알림 등록 |
| `removeProximityAlert(alertId)` | | 등록 해제. 모르는 ID는 조용히 무시 |
| `showLocationAccessBlockedPopup()` | | 사용자가 개인정보 설정에서 위치 공유를 막았을 때 안내 팝업 |

리스너의 `onError(exception)`에는 `LocationException(errorCode)`가 옵니다.

## 데이터 모양

실제로 받은 값은 [에뮬레이터 실측 기록](../raw/README.md)에, 합성 예시는 [합성 모양 예시](../examples/sdk-samples/README.md)에 있습니다. 이 SDK의 원본은 JSON이 아니라 AIDL 객체이므로, 둘 다 "앱이 받는 객체를 JSON으로 적은 모양"입니다.

**`LocationData`** — 위치

| 필드 | 타입 | 뜻 |
| --- | --- | --- |
| `latitude` | `Double` | 위도 |
| `longitude` | `Double` | 경도 |
| `altitude` | `Double` | 고도. 🚧 단위 설명 없음(m 추정). 에뮬레이터에서는 항상 0 |
| `heading` | `Float` | 진행 방향. 🚧 단위 설명 없음. 에뮬레이터에서는 항상 0 |
| `confidence` | `Float` | 위치 신뢰도. 에뮬레이터에서는 항상 5로, GPS 정확도 입력(5m)과 같음. 🚧 정확도(m)로 추정, 실차 확인 필요 |
| `timestampMillis` | `Long` | 측정 시각. 호출 확인: **유닉스 시각(밀리초)**, 수신까지 1~2ms |

Pleos SDK의 위치·장소·차량 값 가운데 **측정 시각이 들어 있는 유일한 데이터**입니다. `onChanged`의 인자는 null일 수 있습니다.

**`ProximityAlertRequest`** — 근접 알림 등록 요청

| 필드 | 타입 | 조건 |
| --- | --- | --- |
| `latitude` | `Double` | -90~90, 유한한 값 |
| `longitude` | `Double` | -180~180, 유한한 값 |
| `radiusMeters` | `Float` | 0보다 큼(m) |
| `transitionTypes` | `Set<ProximityTransition>` | 비어 있으면 안 됨 |

조건을 어기면 `onError`로 알려 줍니다.

**`ProximityTransition`**: `ENTER`(구역 안으로 들어옴), `EXIT`(구역 밖으로 나감)

**`ProximityAlertEvent`** — 알림

| 필드 | 타입 | 뜻 |
| --- | --- | --- |
| `alertId` | `String` | 등록 성공 때 받은 ID |
| `transition` | `ProximityTransition` | 일어난 변화 |

**알림에 시각과 위치가 없습니다.** 언제 들어왔는지는 앱이 받은 시각으로 기록해야 합니다.

호출 확인(에뮬레이터, 서울시청 반경 200m): 등록 즉시 `onRegistered`가 왔고, 구역 안 첫 위치(중심에서 약 100m)를 받은 순간 `ENTER`, 구역 밖 첫 위치(약 220m)를 받은 순간 `EXIT`가 왔습니다. 실제 값은 [실측 기록](../raw/emulator-2026-11-02/fused-location/proximity-alert-callbacks.json)에 있습니다.

**`ErrorCode`**

| 코드 | 값 | 뜻 |
| --- | --- | --- |
| `ERROR_INTERNAL_SERVICE` | 30001 | 서비스 내부 오류 |
| `ERROR_SERVICE_CONNECTION_FAILURE` | 40001 | 연결 실패 |
| `ERROR_DRIVING_RESTRICTED` | 50001 | 주행 중 제한 |
| `ERROR_EMPTY_RESULT` | 70001 | 결과 없음 |
| `ERROR_SECURITY_PERMISSION` | 800001 | 권한 없음 |
| `ERROR_LOCATION_DISABLED` | 800002 | 위치 꺼짐 |
| `ERROR_UNDEFINED` | 99999 | 알 수 없음 |

## 트랙 A 해석과 제안

1. **방문 관찰의 유력한 후보입니다.** 즐겨찾기·최근 목적지 좌표로 근접 알림을 등록하면, 내비 안내 없이 간 방문도 `ENTER`·`EXIT`로 관찰할 수 있습니다. 내비 도착 이벤트(`onDestinationArrived`)는 안내를 켠 경우에만 옵니다.
2. **머문 시간을 추정할 수 있습니다.** `ENTER`와 `EXIT`의 수신 시각 차이로 머문 시간을 잡으면, 지나가기만 한 경우를 거를 수 있습니다. 이것도 루플레의 추정이므로 근거에 추정이라고 표시하는 안을 제안합니다.
3. **위치는 민감 정보입니다.** 사용자가 허용하지 않거나 위치 공유를 막은 상태도 정상 상황으로 다뤄야 합니다. 이 상태는 근거의 "조회 실패"가 아니라 `EvidenceContext`의 **이용 범위**에 "허용 안 됨"으로 두는 안을 제안합니다([계약 검토 제안](00-overview.md#계약-검토-제안)). 🚧
4. **실제 위치는 저장소와 공유 자원에 넣지 않습니다.** 프로젝트 책임자가 준비 중인 공유 개발 DB도 합성 자료만 쓰도록 안내돼 있습니다. 🚧 이 안내 문서(`docs/development/shared-database.md`)는 아직 `master`가 아니라 `feat/deployment-foundation` 브랜치에만 있습니다.
5. 🚧 등록할 수 있는 구역 수, 앱이 꺼졌을 때도 알림이 오는지, 반경의 최소값은 소스에 없고 실측도 하지 않았습니다.
6. **도착 이벤트를 대신할 수단으로 가장 유력합니다.** 에뮬레이터에서 내비 도착 이벤트는 재현할 수 없었지만(내비 위치 고정), 근접 알림은 GPS 이동에 맞춰 바로 왔습니다.

## 남은 확인

- 🚧 개발 프로젝트·실차에서 FusedLocation 접근이 승인되는지
- ~~에뮬레이터에서 위치를 바꿔 근접 알림이 실제로 오는지~~ → 2026-11-02 호출 확인
- 🚧 `confidence`, `heading`, `altitude`의 실차 단위·의미
- ~~사용자가 권한을 거부했을 때의 동작~~ → 호출 확인: 세 메서드 모두 호출 즉시 `SecurityException: need Permission pleos.car.permission.FUSED_LOCATION`을 던짐(콜백 `onError` 아님). `isSupported()`는 그대로 `true`
- 🚧 사용자가 개인정보 설정에서 위치 공유를 막았을 때의 동작(실측하지 않음)
- 🚧 앱이 백그라운드에 있거나 꺼졌을 때의 동작

## 출처

- [S05] Pleos 프로젝트 생성·SDK 접근 신청: https://document.pleos.ai/en/docs/pleos-only/create-my-project
- [S08] FusedLocation 소개: https://document.pleos.ai/en/docs/pleos-only/connect-sdk-pleos/FusedLocation/intro

[S05]: https://document.pleos.ai/en/docs/pleos-only/create-my-project
[S08]: https://document.pleos.ai/en/docs/pleos-only/connect-sdk-pleos/FusedLocation/intro
