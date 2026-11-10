# 그 밖의 Pleos SDK: placesense, LLM, 음성

공개 Maven 저장소에 있지만 앱이 직접 쓰는 SDK가 아니거나, 트랙 A의 조사 대상이 아닌 것들입니다.

- 작성: 2026-11-02, 트랙 A 담당자(유찬호). 2026-11-03 LLM·음성 부분 수정
- 상태: 초안. 프로젝트 책임자 확인 전
- 근거: Pleos 공개 Maven 저장소의 배포 파일 목록과 클래스 이름. 아래 SDK는 소스 파일이 공개돼 있지 않아 데이터 모양까지는 확인하지 않았습니다
- 표기: [확인 수준 표기](../README.md#확인-수준-표기)

## placesense `V1`

- 배포 파일이 `.aar`이 아니라 `.jar`이고, 클래스 10개가 모두 `ai.pleos.playground.internal.placesense` 패키지에 있습니다.
- 내용은 위치 서비스와의 AIDL 통신 정의입니다: `IPlacesenseService`(`subscribeFusedLocation`, `unsubscribeFusedLocation`), `IFusedLocationCallback`(`onFusedLocationChanged`), `FusedLocation`(위도·경도·고도·방향·신뢰도 값과 각각의 유무 표시).
- 패키지 이름이 `internal`이고 공식 문서에도 없으므로 **앱이 직접 쓰는 SDK가 아니라 FusedLocation 서비스 내부 부품**으로 판단합니다. 위치는 [FusedLocation SDK](fused-location.md)로 받습니다.
- 이름과 달리 "장소 의미 파악" 기능은 이 파일에서 확인되지 않습니다.

## LLM

- 버전: `2.1.2`, `2.1.3.1`, `2.1.3.2`. 소스 미공개
- 프로젝트 책임자(진민)의 요청으로 B 담당자가 조사하고 있습니다.

## SpeechToText, TextToSpeech

- 음성 인식 최신 `3.3.1`, 음성 합성 최신 `3.3.1`(그 밖에 `2.1.x`·`3.3.0` 여러 버전). 소스 미공개
- 프로젝트 책임자(진민)의 요청으로 B 담당자가 조사하고 있습니다.

## 데이터·통신 부품

앱이 직접 쓰지 않고 위 SDK가 자동으로 함께 받는 부품입니다.

| 부품 | 버전 | 쓰는 SDK |
| --- | --- | --- |
| `navi-data` | `3.0.4` | NaviHelper의 데이터 클래스 |
| `navi-aidl` | `3.0.1` | NaviHelper와 내비 앱 사이 통신 정의 |
| `vehicle-data` | `1.1.11` | Vehicle의 속성 ID·상수 |
| `vehicle-aidl` | `1.1.1` | Vehicle과 차량 서비스 사이 통신 정의 |
| `fused-location-data` | `0.0.3` | FusedLocation의 권한·오류 코드 |
| `fused-location-aidl` | `0.0.5` | FusedLocation과 위치 서비스 사이 통신 정의 |
