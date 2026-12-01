#!/usr/bin/env bash
set -euo pipefail
mode=${1:?Specify archives or digests}
manifest=${2:?Specify the exact source or deployment manifest}
policy_option=${3:-}
out=trivy-results
cache="$(pwd)/.trivy-cache"
mkdir -p "$out" "$cache" "$out/input"
scanner=aquasec/trivy:0.76.2@sha256:8f6bb947dbc528902e11f2f5be52f7b519f6a39d5d148f41166f2040499768fb
parsed=$(mktemp)
trap 'rm -f "$parsed"' EXIT
# Read the manifest as YAML data. Never execute services or interpolate its contents.
ruby -ryaml -rjson -e 'puts JSON.generate(YAML.safe_load_file(ARGV[0], aliases: true))' "$manifest" > "$parsed"
case "$mode" in
    archives) node scripts/ci/runtime-images.mjs infrastructure < "$parsed" > "$out/images.txt" ;;
    digests) node scripts/ci/runtime-images.mjs < "$parsed" > "$out/images.txt" ;;
    *) exit 2 ;;
esac
trivy=(docker run --rm --user "$(id -u):$(id -g)" -e TRIVY_DISABLE_VEX_NOTICE=true
    -v "$cache:/cache" -v "$(pwd)/$out:/reports" -w /reports "$scanner")
scan() {
    local kind=$1 ref=$2 archive=$3 input
    local -a policy_options=()
    if [[ -z "$archive" ]]; then
        docker pull --platform linux/amd64 "$ref" || return 1
        archive="$out/input/$kind.tar"
        docker save -o "$archive" "$ref" || return 1
    fi
    input="$(realpath "$archive")"
    docker run --rm --user "$(id -u):$(id -g)" -e TRIVY_DISABLE_VEX_NOTICE=true \
        -v "$cache:/cache" -v "$(pwd)/$out:/reports" -v "$input:/input.tar:ro" "$scanner" image \
        --input /input.tar --cache-dir /cache --scanners vuln --pkg-types os,library --list-all-pkgs \
        --format json --output "/reports/$kind.json" --skip-version-check || return 1
    if [[ "$mode" = archives ]]; then
        "${trivy[@]}" convert --format sarif --severity CRITICAL,HIGH --output "/reports/$kind.sarif" "/reports/$kind.json" || return 1
    fi
    if [[ "$kind" = db ]]; then
        case "$mode:$policy_option" in
            archives:--defer-known-mysql|digests:--defer-mysql-v1.2.1) policy_options+=("$policy_option") ;;
        esac
    fi
    node scripts/ci/image-findings.mjs "$out/$kind.json" "$ref" "$out/$kind-policy.json" "$cache/db/metadata.json" "${policy_options[@]}"
}
failed_images=()
if [[ "$mode" = archives ]]; then
    for kind in app nginx fuji; do
        ref=$(docker image inspect --format '{{.Id}}' "ernie-$kind-security-scan:${GITHUB_SHA:?}") || exit 1
        printf '%s %s\n' "$kind" "$ref" >> "$out/images.txt"
        scan "$kind" "$ref" "ernie-$kind-security-scan.tar" || failed_images+=("$kind")
    done
fi
while read -r kind ref; do
    if [[ "$mode" = archives && "$kind" != db && "$kind" != redis ]]; then continue; fi
    scan "$kind" "$ref" '' || failed_images+=("$kind")
    rm -f "$out/input/$kind.tar"
done < "$out/images.txt"
if (( ${#failed_images[@]} )); then
    printf 'Runtime image scan failed for: %s\n' "${failed_images[*]}" >&2
    exit 1
fi
