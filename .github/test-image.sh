#!/usr/bin/env bash
# Startet ein Image und ruft die Seite und jeden Ton einmal ab: .github/test-image.sh <image> [port]
set -euo pipefail
image=$1
base="http://127.0.0.1:${2:-8095}"

container=$(docker run -d -p "127.0.0.1:${2:-8095}:8095" "$image")
trap 'docker logs "$container"; docker rm -f "$container" > /dev/null' EXIT

curl -fsS --retry 20 --retry-delay 1 --retry-all-errors -o /dev/null "$base/"
urls=$(curl -fsS "$base/api/sounds" | jq -r '.[].sounds[].urls[]')
test -n "$urls"
while read -r url; do
  curl -fsS -o /dev/null "$base$url"
done <<< "$urls"
echo "$(wc -l <<< "$urls") Töne abgerufen, $(docker exec "$container" uname -m)"

docker stop -t 5 "$container" > /dev/null
code=$(docker inspect -f '{{.State.ExitCode}}' "$container")
test "$code" = 0 || { echo "Nicht sauber beendet: $code"; exit 1; }
