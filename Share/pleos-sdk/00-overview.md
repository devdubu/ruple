# Pleos SDK 전체 목록과 트랙 A 제안

Pleos가 공개 배포하는 SDK 전체와, 각 SDK를 루플레의 어느 기능에 쓸 수 있을지에 대한 트랙 A의 제안입니다.

- 작성: 2026-11-02, 트랙 A 담당자(유찬호)
- 상태: 초안. 프로젝트 책임자 확인 전. 아래의 "사용"·"검토 대상 아님"은 모두 **트랙 A 제안**이며 결정이 아닙니다
- 근거: Pleos 공개 Maven 저장소 `https://nexus-playground.pleos.ai/repository/maven-releases/`의 `ai.pleos.playground` 그룹 전체 목록(2026-11-02 조회, 35개 배포본, 세는 방법은 [검증 기록](../README.md#검증-기록)). 소스 파일(`-sources.jar`)이 있는 SDK는 소스를 직접 읽음
- 기존 조사: [데이터 대응표](../../docs/research/pleos-data-api-matrix.md)(2026-10-26, 공식 문서 기준)
- 표기: [확인 수준 표기](../README.md#확인-수준-표기)

## 요약

- 루플레에 쓸 만한 SDK는 **NaviHelper, Vehicle, FusedLocation** 세 가지입니다.
- **Pleos는 과거를 기억해 주지 않습니다.** 방문 시각·횟수, 운행 이력, 정비 기록을 주는 API가 없습니다. 루플레가 받은 시각을 붙여 직접 쌓아야 합니다.
- **요청과 응답을 짝지을 식별자가 없습니다.** 실행 결과는 관찰한 사실로만 기록할 수 있습니다.
- 공개 API에 **차량 속도·시동 상태가 없습니다.**
- 세 SDK 모두 2026-11-02 에뮬레이터에서 호출 확인했습니다([실측 기록](../raw/README.md)). 실차 확인은 아직 없습니다. 🚧

## 왜 소스를 읽었나

공식 문서만으로는 필드 타입·null 여부·단위가 빠져 있거나, 문서와 실제 코드가 다른 곳이 있었습니다(예: Vehicle 설명의 예시 메서드가 실제로 없음). Pleos는 주요 SDK의 소스 파일을 같은 저장소에 공개하므로 이를 근거로 삼았습니다. 소스는 "무엇이 선언돼 있나"까지 알려 주고, "실제로 값이 오나"는 호출 확인이 필요합니다.

## 전체 목록

모듈 이름은 [기능 모듈](../../docs/architecture/functional-modules.md)을 따릅니다. M1 근거 수집·정규화, M2 패턴 분석·루틴 제안, M3 루틴 승인·관리, M4 조건 판정·실행 조정, M5 차량 동작 실행 연계, M6 공통 상호작용·전달입니다. 트랙 구분은 [담당 경계](../../docs/governance/ownership.md)를 따라 M1·M2는 트랙 A, M3~M6은 트랙 B로 적었습니다. 🚧 기능 모듈 문서와 애플리케이션 아키텍처 문서는 작업 묶음을 A(M1·M2)·B(M3·M4)·C(M5·M6) 셋으로 나누고 있어, 두 기준이 서로 다릅니다.

| SDK | 최신 버전 | 소스 공개 | 트랙 A 제안 | 문서 |
| --- | --- | --- | --- | --- |
| NaviHelper | 3.0.5 | 있음 | 사용: 장소 후보·이동 맥락(M1), 내비 실행 후보(M5, 트랙 B 판단) | [navihelper.md](navihelper.md) |
| Vehicle | 2.3.2 | 있음 | 사용: 차량 상태 근거(M1), 차량 기능 실행 후보(M5, 트랙 B 판단) | [vehicle.md](vehicle.md) |
| FusedLocation | 1.1.3 | 있음 | 사용 후보: 위치·근접 알림으로 방문 관찰(M1). 🚧 접근 "준비 중"([S05]) | [fused-location.md](fused-location.md) |
| placesense | V1 | 없음(클래스만) | 검토 대상 아님: FusedLocation 내부 통신 부품 | [others.md](others.md) |
| LLM | 2.1.3.2 | 없음 | 제안 없음: B 담당자 조사 중 | [others.md](others.md) |
| SpeechToText, TextToSpeech | 3.3.1 | 없음 | 제안 없음: B 담당자 조사 중 | [others.md](others.md) |

그 밖에 `navi-data`, `navi-aidl`, `vehicle-data`, `vehicle-aidl`, `fused-location-data`, `fused-location-aidl`은 위 SDK가 자동으로 함께 받는 부품입니다.

2026-10-26 호출 확인에 쓴 검증 앱은 NaviHelper 3.0.5를 썼고, 가상 기기의 내비 서비스는 3.0.4였습니다. 이 기록의 결과·해석은 원문 문서에 "진민 확인 전"으로 적혀 있습니다. Vehicle·FusedLocation의 가상 기기 서비스 버전은 🚧 미확인입니다.

## 루플레가 알고 싶은 것과 출처

| 알고 싶은 것 | 출처 | 확인 수준 | 한계 |
| --- | --- | --- | --- |
| 집·회사·즐겨찾기 장소 | NaviHelper `getBookmarkInfo` | 호출 확인 | 등록 전에도 **이름·주소·식별자가 비고 좌표 0·0인 HOME·OFFICE 항목**이 옴. 걸러야 함 |
| 자주 가는 곳 후보 | NaviHelper `getRecentDestinationInfo` | 호출 확인 | **방문 시각·횟수 없음** |
| 지금 어디로 가는지 | NaviHelper `getDestinationInfo` | 호출 확인 | 내비 안내 중일 때만 의미 있음 |
| 목적지 도착 | NaviHelper `onDestinationArrived` | 소스 확인. 🚧 에뮬레이터 GPS 결함(NMEA 체크섬)으로 재현 불가 | **시각·장소 식별자·좌표 없음**, 내비 안내를 켠 경우만 |
| 특정 장소 진입·이탈 | FusedLocation `addProximityAlert` | **호출 확인**(에뮬레이터) | **알림에 시각 없음**, 경계를 지나자마자 옴, 사용자 동의가 필요한 권한, 🚧 개발 프로젝트·실차 접근 |
| 현재 위치 | FusedLocation `LocationData` / NaviHelper `CurrentLocationInfo` | 호출 확인 / 호출 확인 | 측정 시각(유닉스 밀리초)은 FusedLocation에만 있음. 에뮬레이터 내비 위치는 고정 |
| 차량이 서 있는지 | Vehicle `Gear`(숨김 API) | 호출 확인(에뮬레이터) | **차량 속도·시동 상태 공개 API 없음.** NaviHelper `NavigationStatus`는 내비 상태라서 정차 여부가 아님 |
| 배터리·연료·주행 가능 거리·누적 주행 거리 | Vehicle `EvBattery`, `Fuel`, `Odometer` | 호출 확인(연료는 에뮬레이터 미지원) | 값에 측정 시각 없음. 주행거리는 같은 값이 몇 초마다 반복해서 옴 |
| 엔진오일 양·워셔액 | Vehicle `Safety` | 소스 확인. 🚧 에뮬레이터 미지원 | 오일 "양"이지 교체 시기가 아님 |
| 실내 온도 | Vehicle `HVAC.getHvacTemperatureCurrent` | 호출 확인(에뮬레이터) | |
| 과거 운행 이력 | **없음** | | `requestTrip`은 이력이 아니라 예상 계산 |
| 정비 기록·예약 | **없음** | | Pleos SDK 범위 밖 |

## 실행에 쓸 수 있는 수단(M5, 트랙 B 판단 대상)

트랙 A가 조사 중에 함께 정리한 참고 자료입니다. 어떤 실행을 1차에 넣을지는 기존 Q03 결정 사항입니다([1차 범위](../../docs/planning/prototype-v1-scope.md)). 🚧

| 실행 | 출처 | 권한 | 확인 수준 |
| --- | --- | --- | --- |
| 목적지 안내 시작·취소 | NaviHelper `requestRoute`, `cancelRoute` | `NAVI_ROUTE_SEARCH`(일반) | 호출 확인 |
| 내비 화면 띄우기 | NaviHelper `requestNavigationScreen` | `NAVI_CUSTOM_MAP`(일반) | 호출 확인(`Foreground`만) |
| 공조·온도·좌석 열선·핸들 열선 | Vehicle `HVAC`, `Seat`, `SteeringWheel` | `CONTROL_CAR_CLIMATE`, `CONTROL_CAR_SEATS` | 소스 확인. 🚧 제어 접근 승인 |
| 창문·문 잠금·무드등 | Vehicle `Window`, `Door`, `Light` | `CONTROL_CAR_WINDOWS` 등 | 소스 확인. 🚧 제어 접근 승인 |

## 모든 SDK에 공통으로 확인된 점

1. **조회 결과가 콜백으로 따로 옵니다.** 값을 바로 돌려받지 않습니다.
2. **요청과 응답을 짝짓는 식별자가 없습니다**(NaviHelper). 실행 결과는 관찰한 사실로만 기록할 수 있습니다.
3. **값에 시각이 거의 없습니다.** 위치·장소·차량 값 가운데 측정 시각이 있는 것은 FusedLocation `LocationData.timestampMillis`뿐입니다. 교통 사건(`TrafficEventInfo`)의 시작·종료 시각 문자열 말고는 사건 시각도 없습니다.
4. **값이 null일 수 있고, 차종마다 지원이 다릅니다.** Vehicle은 지원 여부 확인(`check…Capabilities`)이 먼저입니다.
5. **방문 이력은 Pleos가 주지 않습니다.** 도착·진입 관찰과 사용자 확인으로 루플레가 직접 쌓아야 합니다.

## 계약 검토 제안

아래는 SDK 조사 결과를 [기능 모듈](../../docs/architecture/functional-modules.md)의 기존 계약 이름에 연결한 **트랙 A 제안**입니다. 트랙 B 담당자(황규희)와 초안을 함께 검토하고, 확정은 프로젝트 책임자(진민)가 합니다. 🚧

### `EvidenceContext`(M1 → M2·M4)

기준 문서는 이 계약에 "출처·관찰/수신 시각·이용 범위, 값 있음·확인된 부재·조회 실패·오래됨·미지원"을 담도록 정해 두었습니다. SDK 결과를 이렇게 연결하는 안을 제안합니다.

| SDK에서 일어난 일 | 근거 상태 |
| --- | --- |
| 값을 받음 | 값 있음. **수신 시각**을 함께 기록(SDK가 시각을 주지 않으므로) |
| 빈 목록, 빈 즐겨찾기 항목(이름 빈 칸·좌표 0·0) | 확인된 부재 |
| 연결 실패, 예외, 관찰 시간 안에 응답 없음 | 조회 실패 |
| 지원 확인에서 `AccessType.NONE`, `ERROR_NOT_SUPPORTED_*` | 미지원 |
| 마지막 수신 뒤 일정 시간이 지남 | 오래됨(기준 시간 🚧) |
| 권한이 없음, 사용자가 위치 공유를 막음(`ERROR_SECURITY_PERMISSION`, `ERROR_LOCATION_DISABLED` 등) | 위 다섯 상태가 아니라 계약의 별도 항목인 **이용 범위**에 "허용 안 됨"으로 두는 안 🚧 |

근거 출처는 즐겨찾기, 최근 목적지, 내비 도착 관찰, 근접 진입·이탈 관찰, 차량 상태, 사용자 확인, 시험 자료로 나누는 안입니다.

### `VehicleActionReport`(M5 → M4)

기준 문서는 이 계약에 "접수·진행·대기·실행 결과, 확인할 수 있는 실제 상태의 범위"를 담도록 정해 두었습니다. 또한 실행 성공을 확정하지 않는다는 원칙이 있습니다. 그래서 SDK에서 관찰할 수 있는 사실을 다음과 같이 나누는 안을 제안합니다. 이 분류는 `Share/`의 다른 문서도 함께 씁니다.

| 분류 | NaviHelper에서 관찰되는 것 | Vehicle에서 관찰되는 것 |
| --- | --- | --- |
| 요청 접수 | 메서드 호출이 예외 없이 끝남 | 같음 |
| 시작 관찰 | `onRouteStarted` | 해당 없음 |
| 진행·대기 | **해당 신호 없음** | 해당 없음 |
| 완료 관찰 | `onRoutingCompleted` 또는 사용 중단 예정인 `onRouteEnded`. **받은 이벤트 이름을 함께 기록** | 해당 없음 |
| 취소 관찰 | `onRouteCancelled` | 해당 없음 |
| 관찰된 적용 값 | 해당 없음 | 제어 결과 콜백이 돌려준 값(예: `(SeatArea, Boolean?)`) |
| 거부 | 해당 없음 | `ERROR_DRIVING_RESTRICTED`(주행 중 제한), `ERROR_NOT_SUPPORTED_*`, `ERROR_SECURITY_PERMISSION` |
| 실패 | `onError(NaviErrorCode)` | `ERROR_SERVICE_CONNECTION_FAILURE`, `ERROR_INTERNAL_SERVICE` 등 |
| 응답 없음 | 관찰 시간 안에 콜백이 오지 않음 | 같음 |

- "관찰된 적용 값"도 차량의 실제 상태가 바뀌었다는 확정이 아니라 SDK가 돌려준 값입니다.
- 기준 계약의 "진행·대기"에 해당하는 신호를 SDK가 주지 않습니다. 진행·대기는 M4·M5가 스스로 관리해야 합니다.
- 기존 실행 기록 문서는 완료 이벤트 이름을 합치지 않고 기록합니다([내비 실행 검증](../../docs/research/pleos-navigation-execution.md)). 그래서 분류만 "완료 관찰"로 묶고 이벤트 이름은 남기는 안입니다. 🚧 두 완료 신호가 함께 오면 한 번만 처리하는 방법은 아직 미정입니다.
- 🚧 SDK 응답에 요청 식별자가 없어, 관찰한 사실을 어느 실행 건에 묶을지 SDK만으로는 정할 수 없습니다(예: 한 번에 한 건만 실행하는 방식). 이 설계는 트랙 B 몫입니다.

### 차량 지원 기능 정보

차종마다 지원 기능이 다르므로, 지원하지 않는 루틴을 제안하지 않으려면 M2가 지원 여부를 알아야 합니다. 차량 근거 입력은 M1의 책임이므로, 지원 여부를 M1이 `EvidenceContext`의 "미지원" 상태로 받는 안을 제안합니다. 🚧 어느 모듈이 어떤 계약으로 지원 정보를 제공할지는 프로젝트 책임자·트랙 B와 정할 사항입니다.

## 남은 큰 확인

- 🚧 개발 프로젝트별 SDK 접근 승인 상태(특히 FusedLocation, Vehicle 제어)
- 🚧 Vehicle·FusedLocation·NaviHelper 도착 이벤트의 호출 확인
- 🚧 실차 동작

## 출처

- [S05] Pleos 프로젝트 생성·SDK 접근 신청: https://document.pleos.ai/en/docs/pleos-only/create-my-project
- 그 밖의 공식 문서 출처는 [데이터 대응표의 공식 출처](../../docs/research/pleos-data-api-matrix.md#공식-출처)를 따릅니다

[S05]: https://document.pleos.ai/en/docs/pleos-only/create-my-project
