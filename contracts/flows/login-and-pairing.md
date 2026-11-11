# 로그인·차량 연결 흐름

- 상태: 🚧 진민 확인 전. 카탈로그에 등록하지 않았습니다.
- 근거: [로그인·기기 연결 설계안](../../docs/planning/login-design-2026-11-03.md). D1~D7은 2026-11-03 진민이 확정했습니다.
- 계약: 미등록 초안 [`identity-auth`](../drafts/identity-auth/README.md)와 `platform-http` 2.0.0 변경안(초안 문서 10장)
- 경계: [기능 모듈](../../docs/architecture/functional-modules.md)의 사용자·기기·동의 경계 중 로그인과 기기 연결만 다룹니다. 동의·이용 범위는 범위 밖입니다.

## 흐름 1. 폰 가입·로그인·세션 복원·로그아웃

폰 사용자는 초대 코드로 가입하거나 이메일·비밀번호로 로그인합니다. 접근 토큰은 메모리에, 갱신 토큰은 HttpOnly 쿠키에 둡니다. 새로고침하면 갱신으로 세션을 복원하고, 로그아웃하면 그 기기의 갱신 계열을 폐기합니다.

| 순서 | 주체 | 입력 | 출력 | 호출 |
|---|---|---|---|---|
| 1 | 폰 PWA → identity-api | 초대 코드, 이메일, 새 비밀번호, 표시 이름 | 폰 세션, 갱신 쿠키, 기기 쿠키 | `POST /accounts` |
| 2 | 폰 PWA → identity-api | 이메일, 비밀번호 | 폰 세션, 갱신 쿠키, 기기 쿠키 | `POST /sessions` |
| 3 | 폰 PWA → 업무 API | 업무 요청과 접근 토큰 | 업무 응답. 서명만 확인 | 각 업무 계약 |
| 4 | 폰 PWA → identity-api | 갱신 쿠키 | 새 폰 세션, 교체된 갱신 쿠키 | `POST /sessions/refresh` |
| 5 | 폰 PWA → identity-api | 갱신 쿠키 | 종료 결과, 쿠키 삭제 | `POST /sessions/current/end` |

## 흐름 2. 차량 연결

차량은 키보드 입력 없이 폰의 승인을 받아 연결합니다. 폰은 비밀번호를 다시 입력해 승인하고, 차량은 폰에 표시된 대조 번호를 골라 확정합니다.

| 순서 | 주체 | 입력 | 출력 | 호출 |
|---|---|---|---|---|
| 1 | 차량 → identity-api | 차량 표시 이름, 설치 공개 키(호스트 구축 후) | 연결 번호, 조회 비밀값, 8자 코드, 승인 주소, 만료, 조회 간격 | `POST /pairings` |
| 2 | 폰 → identity-api | 코드 | 미확인 차량 이름, 요청 시각, 상태, 본인 결정 여부 | `POST /pairings/lookup` |
| 3 | 폰 → identity-api | 코드, 승인·거절·승인 철회, 승인이면 비밀번호 | 승인이면 대조 번호와 확정 기한 | `POST /pairings/decision` |
| 4 | 차량 → identity-api | 조회 비밀값 | 상태. 확정 필요면 후보 번호 9개와 일회용 값 | `POST /pairings/{pairingId}/status` |
| 5 | 차량 → identity-api | 조회 비밀값, 고른 번호, 설치 키 서명 | 차량 세션과 계정 힌트. 틀리면 요청 폐기 | `POST /pairings/{pairingId}/confirm` |
| 6 | 차량 → identity-api | 조회 비밀값 | 취소 결과 | `POST /pairings/{pairingId}/cancel` |
| 7 | 차량 → identity-api | 본문 갱신 토큰 | 새 차량 세션 | `POST /sessions/refresh` |

## 흐름 3. 기기 관리와 비밀번호

| 순서 | 주체 | 입력 | 출력 | 호출 |
|---|---|---|---|---|
| 1 | 폰·차량 → identity-api | 접근 토큰 | 표시 이름, 현재 기기 요약 | `GET /me` |
| 2 | 폰 → identity-api | 접근 토큰 | 활성 기기 목록 | `GET /devices` |
| 3 | 폰 → identity-api | 접근 토큰, 기기 번호 | 해제 결과 | `POST /devices/{deviceId}/revoke` |
| 4 | 차량 → identity-api | 갱신 토큰 | 종료 결과 | `POST /sessions/current/end` |
| 5 | 폰 → identity-api | 접근 토큰, 갱신 쿠키, 현재·새 비밀번호 | 새 폰 세션. 다른 기기 모두 로그아웃 | `POST /accounts/me/password` |
| 6 | 폰 → identity-api | 이메일, 관리자 발급 재설정 코드, 새 비밀번호 | 재설정 결과. 모든 기기 로그아웃 | `POST /password-resets` |

## 상태 흐름

연결 요청의 상태 전이입니다. 상태를 바꾸는 주체는 identity-api 하나입니다.

```mermaid
stateDiagram-v2
    [*] --> pending: 차량이 연결 요청 생성
    pending --> confirm_required: 폰 승인과 비밀번호 확인
    pending --> denied: 폰 거절
    pending --> cancelled: 차량 취소
    pending --> expired: 생성 후 10분
    confirm_required --> confirmed: 맞는 번호와 유효한 서명
    confirm_required --> failed: 확정 시도 실패 또는 승인 무효화
    confirm_required --> denied: 승인한 사용자의 철회
    confirm_required --> cancelled: 차량 취소
    confirm_required --> expired: 승인 후 2분 또는 생성 후 10분
    confirmed --> [*]
    denied --> [*]
    cancelled --> [*]
    expired --> [*]
    failed --> [*]
```

- `slow_down`은 상태가 아니라 조회 간격 경고입니다. 요청의 상태를 바꾸지 않습니다.
- **확정 시도 실패:** 틀린 번호, 서명 누락·무효, 확정 시점의 활성 차량 상한 초과입니다.
- **승인 무효화:** 두 시점에 일어납니다.
  - 사용자의 비밀번호 변경·재설정이나 승인한 폰의 해제·로그아웃이 일어나면, 그 사용자의 미확정 승인을 그 자리에서 `failed`로 바꿉니다.
  - 확정 시점에 승인한 폰의 계열이 폐기됐거나 승인 시각이 `tokens_valid_after`보다 이르면 `failed`로 바꿉니다. 앞의 처리가 누락된 경우를 막는 이중 확인입니다.
- 실패 사유는 승인한 사용자의 조회에만 보입니다. 사유 목록은 계약 초안 5장에 있습니다.

## 구현 전 확정할 사항

- 🚧 진민의 흐름 확인. 확인 후 카탈로그 `flows`에 등록합니다.
- 대조 번호 방식은 2026-11-04 진민이 현행 유지로 정했습니다. 후보 9개 중 하나를 고르며, 추측으로 맞힐 확률은 1/9입니다(계약 초안 5장·14장).
- 🚧 설치 키 서명 방식(Ed25519 또는 P-256). 차량 호스트에서 확인합니다.
- 🚧 서버 배포 선행 조건 세 가지. 클라이언트 주소 경로, n150과 Pi 사이 TLS, 서명 키와 DB 비밀번호 주입 경로입니다.
- 🚧 심사 계정으로 차량을 연결하는 방법
