#!/usr/bin/env bash
# 트랙 A와 트랙 B를 실제로 연결해 한 PC에서 함께 띄웁니다. 상대 서비스의 모의 응답을 쓰지 않습니다.
# 설명과 확인 순서는 Share/track-a-server-setup.md의 "받아서 함께 돌리기"에 있습니다.
#
# 먼저 한 번(Docker가 켜진 상태에서, 저장소 최상위):
#   pnpm install --frozen-lockfile && pnpm db:up a && pnpm db:up b
# 실행:
#   bash Share/track-a-run-together.sh          # 빌드, 시연 사용자 넣기, 서버 4개와 화면 2개 실행
#   bash Share/track-a-run-together.sh check    # 띄우지 않고 준비 상태만 확인
# 끝낼 때는 Ctrl-C를 누릅니다. 이 스크립트는 아무것도 지우지 않습니다.
#
# 바꿀 수 있는 값(환경 변수):
#   RUPLE_USER=showcase-user-01   로그인 대신 쓰는 개발용 사용자. A와 B가 같은 값을 써야 이어집니다
#   RUPLE_LOAD_SHOWCASE=0         시연 사용자 자료를 넣지 않음(에뮬레이터 수집기 사용자로 볼 때)
#   TMAP_APP_KEY=...              없으면 출근 미리보기의 교통 값만 "연결되지 않음"으로 나옵니다
#   CONTEXT_COMMUTE_LEAVING=on    "집에서 나설 때" 출근 추천. 트랙 B가 조건을 받기 전이라 기본은 꺼짐
set -euo pipefail
cd "$(dirname "$0")/.."

SUBJECT="${RUPLE_USER:-showcase-user-01}"
LOGS=local-artifacts/run-together
BIN=node_modules/.bin

fail() { echo "✗ $1" >&2; exit 1; }
url_of() {
  node -e 'const s=require(process.argv[1]).services[process.argv[2]]; if(!s) process.exit(1); console.log(s.runtimeUrl)' \
    "./local-artifacts/development/$1/state.json" "$2" 2>/dev/null
}

[ -x "$BIN/nx" ] || fail "의존성이 없습니다. pnpm install --frozen-lockfile 을 먼저 실행하세요."
CONTEXT_URL=$(url_of a context) || fail "트랙 A 로컬 DB가 준비되지 않았습니다. pnpm db:up a 를 먼저 실행하세요."
AUTOMATION_URL=$(url_of b automation) || fail "트랙 B 로컬 DB가 준비되지 않았습니다. pnpm db:up b 를 먼저 실행하세요."
INTERACTION_URL=$(url_of b interaction) || fail "트랙 B 로컬 DB가 준비되지 않았습니다. pnpm db:up b 를 먼저 실행하세요."
for app in automation-api automation-worker interaction-api; do
  [ -f "apps/$app/src/main.ts" ] || fail "apps/$app 가 없습니다. 트랙 B 코드가 합쳐진 브랜치에서 실행하세요."
done
grep -q VITE_DATA_SOURCE apps/web/src/main.tsx \
  || fail "웹에 트랙 B 화면 연결(VITE_DATA_SOURCE)이 없습니다. 트랙 B 화면 브랜치가 합쳐진 뒤 실행하세요."
for port in 3001 3002 3003 3004 5173 5174; do
  if nc -z 127.0.0.1 "$port" 2>/dev/null; then fail "포트 $port 를 다른 프로그램이 쓰고 있습니다. 먼저 끄세요."; fi
done
echo "✓ 준비 확인: 의존성, A·B 로컬 DB, 트랙 B 코드, 포트"
[ "${1:-start}" = check ] && exit 0

mkdir -p "$LOGS"
echo "· 빌드 (처음에는 1~2분)"
if ! NX_TUI=false "$BIN/nx" run-many -t build -p context-api,automation-api,automation-worker,interaction-api \
    --output-style=stream >"$LOGS/build.log" 2>&1; then
  tail -20 "$LOGS/build.log" >&2
  fail "빌드에 실패했습니다. 전체 내용은 $LOGS/build.log 에 있습니다."
fi

if [ "${RUPLE_LOAD_SHOWCASE:-1}" = 1 ]; then
  echo "· 시연 사용자(showcase-user-01) 자료 넣기. 이미 있으면 건너뜁니다"
  CONTEXT_DATABASE_URL="$CONTEXT_URL" node packages/context/server/dist/synthetic/load-showcase.js
fi

PIDS=()
stop() {
  trap - EXIT INT TERM
  echo; echo "· 서버를 끕니다"
  for pid in "${PIDS[@]:-}"; do [ -n "$pid" ] && kill "$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
}
trap stop EXIT INT TERM

# 로그인 대신 개발용 신원을 씁니다. 내 PC(127.0.0.1)에서만 열리고 운영 환경에서는 서버가 이 설정을 거부합니다.
export APP_ENV=development NODE_ENV=development AUTH_MODE=development HOST=127.0.0.1
export DEV_USER_ID="$SUBJECT" DEV_VEHICLE_ID="$SUBJECT-vehicle"

run() { # 이름, 나머지는 "값=..." 과 실행 명령
  local name=$1; shift
  env "$@" >"$LOGS/$name.log" 2>&1 &
  PIDS+=($!)
}
run context-api PORT=3001 DEV_DEVICE_ID=phone-1 CONTEXT_DATABASE_URL="$CONTEXT_URL" \
  CONTEXT_AUTOMATION_URL=http://127.0.0.1:3002 CONTEXT_JUDGMENT_INTERVAL_SECONDS=30 node apps/context-api/dist/main.js
run automation-api PORT=3002 DEV_DEVICE_ID=phone-1 AUTOMATION_DATABASE_URL="$AUTOMATION_URL" node apps/automation-api/dist/main.js
run interaction-api PORT=3003 DEV_DEVICE_ID=phone-1 INTERACTION_DATABASE_URL="$INTERACTION_URL" \
  AUTOMATION_API_URL=http://127.0.0.1:3002 node apps/interaction-api/dist/main.js
run automation-worker PORT=3004 AUTOMATION_DATABASE_URL="$AUTOMATION_URL" \
  INTERACTION_API_URL=http://127.0.0.1:3003 CONTEXT_API_URL=http://127.0.0.1:3001 node apps/automation-worker/dist/main.js
run web-phone VITE_DEV_TRACK=all VITE_DATA_SOURCE=api VITE_DEVICE_PROFILE=phone "$BIN/vite" --config apps/web/vite.config.ts --port 5173
run web-car VITE_DEV_TRACK=all VITE_DATA_SOURCE=api VITE_DEVICE_PROFILE=car "$BIN/vite" --config apps/web/vite.config.ts --port 5174

wait_for() { # 이름, 주소
  for _ in $(seq 1 60); do
    if curl -fsS -m 2 -o /dev/null "$2" 2>/dev/null; then echo "✓ $1"; return 0; fi
    sleep 1
  done
  echo "✗ $1 이(가) 응답하지 않습니다. $LOGS/$1.log 를 확인하세요." >&2; return 1
}
wait_for context-api http://127.0.0.1:3001/health
wait_for automation-api http://127.0.0.1:3002/health
wait_for interaction-api http://127.0.0.1:3003/health
wait_for automation-worker http://127.0.0.1:3004/health
wait_for web-phone http://127.0.0.1:5173/
wait_for web-car http://127.0.0.1:5174/

cat <<EOF

사용자 $SUBJECT 로 실행 중입니다.
  폰 화면    http://127.0.0.1:5173
  차량 화면  http://127.0.0.1:5174   (창을 가로 1080×600 정도로 줄이면 차량 화면 크기입니다)
  로그       $LOGS/
TMAP 키: $([ -n "${TMAP_APP_KEY:-}" ] && echo "있음" || echo "없음(출근 미리보기의 교통 값만 비어 나옵니다)")
끝내려면 Ctrl-C.
EOF
wait
