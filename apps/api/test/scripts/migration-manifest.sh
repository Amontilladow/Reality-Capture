#!/usr/bin/env bash
# Keeps the hard-coded migration manifests in docs/security/prod-verification/03_migration_state.sql equal to the
# real repository files. Read-only: it only reads git objects and the migrations directory and prints text.
#
#   migration-manifest.sh generate   print the two VALUES lists (applied-expected from git ref main, pending = files
#                                    in the working tree that are not on main)
#   migration-manifest.sh check      fail (exit 1) if the lists embedded in 03_migration_state.sql differ from the repository
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
DIR="apps/api/src/database/migrations"; SQLF="${MANIFEST_SQL:-docs/security/prod-verification/03_migration_state.sql}"; REF="${MANIFEST_REF:-main}"
applied() { git ls-tree --name-only "$REF" "$DIR/" | sed 's#.*/##' | grep -E '^[0-9]{3}_.*\.sql$' | LC_ALL=C sort; }
pending() { comm -13 <(applied) <(ls "$DIR" | grep -E '^[0-9]{3}_.*\.sql$' | LC_ALL=C sort); }
values() { sed "s/.*/    ('&')/" | paste -sd, - | sed 's/),/),\n/g'; }
case "${1:-}" in
  generate)
    echo "-- BEGIN APPLIED_MANIFEST (files on $REF at $(git rev-parse --short "$REF"): $(applied | wc -l) files)"; applied | values; echo "-- END APPLIED_MANIFEST"
    echo "-- BEGIN PENDING_MANIFEST (files in the working tree that are not on $REF: $(pending | wc -l) files)"; pending | values; echo "-- END PENDING_MANIFEST" ;;
  check)
    ok=0
    for kind in applied pending; do
      U=$(echo $kind | tr a-z A-Z)
      embedded=$(sed -n "/-- BEGIN ${U}_MANIFEST/,/-- END ${U}_MANIFEST/p" "$SQLF" | grep -oE "'[^']+\.sql'" | tr -d "'" | LC_ALL=C sort)
      real=$($kind)
      if [[ "$embedded" == "$real" ]]; then echo "OK    $kind manifest equals the repository ($(echo "$real" | grep -c . ) files)"
      else echo "FAIL  $kind manifest differs from the repository:"; diff <(echo "$embedded") <(echo "$real") | grep '^[<>]' | head -20; ok=1; fi
    done; exit $ok ;;
  *) echo "usage: $0 generate|check"; exit 2 ;;
esac
