#!/bin/sh
# Downloads or refreshes the data for following paths: ./get-paths.sh E20_N40 E25_N40
set -eu
[ $# -gt 0 ] || { echo "Name the squares you need, for example: $0 E20_N40 E25_N40" >&2; exit 1; }
cd "$(dirname "$0")"
mkdir -p path-data
for square in "$@"; do
  echo "$square"
  curl --fail --show-error --silent --output "path-data/$square.part" "https://brouter.de/brouter/segments4/$square.rd5"
  chmod 644 "path-data/$square.part"
  mv "path-data/$square.part" "path-data/$square.rd5"
done
