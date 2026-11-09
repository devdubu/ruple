#!/bin/sh
# Writes the rendered dev manifests into a parasix-repair checkout, where Argo CD reads them.
# Usage: infra/deployment/render-for-repair.sh <repair-checkout>
set -eu

[ $# -eq 1 ] || { echo "Usage: $0 <repair-checkout>" >&2; exit 2; }
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
target=$1/infra/k8s/ruple/ruple-dev.yaml
[ -d "$1/infra/k8s" ] || { echo "Not a repair checkout: $1" >&2; exit 1; }
[ -z "$(git -C "$root" status --porcelain -- infra/k8s infra/deployment)" ] \
  || { echo 'Commit infra/k8s and infra/deployment first, so the header names what was rendered' >&2; exit 1; }

mkdir -p "$(dirname "$target")"
rendered=$(kubectl kustomize "$root/infra/k8s/overlays/dev")
{
  echo "# 생성 출처 = Ruple infra/k8s/overlays/dev @ $(git -C "$root" rev-parse --short=12 HEAD)"
  echo '# 생성물 — 손으로 고치지 않는다. 다시 만들기 = Ruple infra/deployment/render-for-repair.sh'
  printf '%s\n' "$rendered"
} > "$target"
echo "Rendered: $target"
