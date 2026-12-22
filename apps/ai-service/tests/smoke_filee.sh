#!/bin/bash
# smoke_filee.sh <filee-cli> <repo root>: converts sample files from this repository the way routers/convert.py does
# (same environment variables), and fails if any expected output is missing. Run by .github/workflows/magical-converter.yml.
set -euo pipefail
cli=$1; repo=$2
work=$(mktemp -d)
export HOME="$work/home" LANG=C.UTF-8 DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1 DOTNET_GCHeapHardLimit=0xC000000 DOTNET_gcServer=0
"$cli" version
"$cli" formats --json > "$work/formats.json"
grep -q '"id": "dwg"' "$work/formats.json"
convert() {  # convert <source> <target>
  local out="$work/out-$(basename "$1")-$2"
  mkdir -p "$out"
  "$cli" convert "$1" --to "$2" -o "$out" --json > "$out.log" 2>&1 || { cat "$out.log"; exit 1; }
  ls "$out"/* > /dev/null || { echo "no output for $1 -> $2"; cat "$out.log"; exit 1; }
  echo "ok: $(basename "$1") -> $2 ($(du -b "$out"/* | awk '{s+=$1} END {print s}') bytes)"
}
convert "$repo/apps/adm-gis-prep/fixtures/SYNTHETIC_self_intersecting.dxf" pdf
convert "$repo/apps/adm-gis-prep/fixtures/SYNTHETIC_self_intersecting.dxf" png
convert "$repo/apps/ai-service/tests/fixtures/native_bottom_right.pdf" png
convert "$repo/apps/ai-service/tests/fixtures/native_bottom_right.pdf" docx
convert "$repo/apps/web/public/branding/logo-m4.jpg" webp
convert "$repo/apps/web/public/branding/logo-m4.jpg" pdf
printf 'id,name\n1,Slab\n2,Column\n' > "$work/data.csv"
convert "$work/data.csv" xlsx
