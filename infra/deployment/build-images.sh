#!/bin/sh
# Local:   infra/deployment/build-images.sh
# Publish: infra/deployment/build-images.sh --push <registry-prefix> <source-sha>
set -eu

platform=linux/arm64
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
reports="$root/local-artifacts/deployment"
mkdir -p "$reports"

if [ "${1:-}" = "--push" ]; then
  [ $# -eq 3 ] || { echo "Usage: $0 --push <registry-prefix> <source-sha>" >&2; exit 2; }
  prefix=$2 tag=$3 output=--push
else
  [ $# -eq 0 ] || { echo "Usage: $0 [--push <registry-prefix> <source-sha>]" >&2; exit 2; }
  prefix= tag=local output=--load
fi

reference() {
  if [ -n "$prefix" ]; then echo "$prefix/$1:$tag"; else echo "ruple-$1:$tag"; fi
}

build() {
  name=$1; shift
  docker buildx build "$output" --platform "$platform" --provenance=false \
    --file "$root/infra/deployment/Dockerfile" \
    --metadata-file "$reports/$name.metadata.json" \
    --tag "$(reference "$name")" "$@" "$root"
}

for service in context-api automation-api interaction-api; do
  build "$service" --target service --build-arg "SERVICE=$service"
done
build web --target web
