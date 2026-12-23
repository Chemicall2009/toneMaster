#!/usr/bin/env bash
# toneMaster merge-update v2 (analyzer-impl.ts из нового analyzer.ts)
set -euo pipefail
set +H

ZIP="/home/rog/toneMaster-rs/тонмастер.zip"
WORK="${HOME}/toneMaster-tauri"
NEW="${WORK}/.new_src"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
AUDIT="${WORK}/audit-update-${STAMP}.log"
BUMP="${1:-patch}"

mkdir -p "$WORK"
: > "$AUDIT"
log() { echo "$@" | tee -a "$AUDIT"; }

log "════════════════════════════════════════════════════════════"
log "toneMaster merge-update #2"
log "Date : $STAMP"
log "Zip  : $ZIP"
log "Bump : $BUMP"
log "════════════════════════════════════════════════════════════"
[[ -f "$ZIP" ]] || { log "ERROR: zip not found"; exit 1; }
[[ -d "$WORK/src" ]] || { log "ERROR: project not found"; exit 1; }

# ─── 1. Extract ──────────────────────────────────────────────
log "[1/8] Extract"
rm -rf "$NEW"; mkdir -p "$NEW"
unzip -oq "$ZIP" -d "$NEW"
shopt -s nullglob
TOP=("$NEW"/*)
if [[ ${#TOP[@]} -eq 1 && -d "${TOP[0]}" ]]; then
  mv "${TOP[0]}"/* "$NEW/" 2>/dev/null || true
  rmdir "${TOP[0]}" 2>/dev/null || true
fi
shopt -u nullglob

# ─── 2. Diff ─────────────────────────────────────────────────
log "[2/8] Diff"
ADDED=(); MODIFIED=(); DELETED=()
while IFS= read -r -d '' f; do
  rel="${f#${NEW}/}"
  case "$rel" in
    node_modules/*|dist/*|.git/*|src-tauri/*) continue ;;
    *.lock|bun.lock|package-lock.json) continue ;;
    package.json) continue ;;
    "src/audio/analyzer.ts") continue ;;  # adapter - спец. обработка
  esac
  if [[ -f "$WORK/$rel" ]]; then
    if ! cmp -s "$f" "$WORK/$rel"; then MODIFIED+=("$rel"); fi
  else
    ADDED+=("$rel")
  fi
done < <(find "$NEW" -type f -print0)

while IFS= read -r -d '' f; do
  rel="${f#${WORK}/}"
  case "$rel" in
    node_modules/*|dist/*|.git/*|src-tauri/*|.new_src/*) continue ;;
    *.lock|bun.lock|package-lock.json) continue ;;
    audit-*.log|update-history.json|package.json) continue ;;
    "src/audio/analyzer.ts"|"src/audio/analyzer-impl.ts") continue ;;
    package.json.new|src/audio/analyzer.ts.new) continue ;;
  esac
  if [[ ! -f "$NEW/$rel" ]]; then
    case "$rel" in src/*) DELETED+=("$rel") ;; esac
  fi
done < <(find "$WORK" -type f -print0)

log "  Added: ${#ADDED[@]}"
for f in "${ADDED[@]}"; do log "    + $f"; done
log "  Modified: ${#MODIFIED[@]}"
for f in "${MODIFIED[@]}"; do log "    ~ $f"; done
log "  Deleted: ${#DELETED[@]}"
for f in "${DELETED[@]}"; do log "    - $f"; done

# ─── 3. Apply ────────────────────────────────────────────────
log "[3/8] Apply"
for f in "${ADDED[@]}"; do
  mkdir -p "$(dirname "$WORK/$f")"; cp "$NEW/$f" "$WORK/$f"
done
for f in "${MODIFIED[@]}"; do
  mkdir -p "$(dirname "$WORK/$f")"; cp "$NEW/$f" "$WORK/$f"
done
for f in "${DELETED[@]}"; do rm -f "$WORK/$f"; done

# ─── 4. Update analyzer-impl.ts из нового analyzer.ts ────────
log "[4/8] Update analyzer-impl.ts"
if [[ -f "$NEW/src/audio/analyzer.ts" ]]; then
  cp "$NEW/src/audio/analyzer.ts" "$WORK/src/audio/analyzer-impl.ts"
  log "  analyzer-impl.ts ← new analyzer.ts"
  log "  exports в новом analyzer.ts:"
  grep -E '^export (function|const|let|var|class)' "$NEW/src/audio/analyzer.ts" 2>/dev/null | tee -a "$AUDIT" || true
else
  log "  analyzer.ts не найден в новом zip — пропуск"
fi

# ─── 5. Проверка импортов из analyzer ────────────────────────
log "[5/8] Проверка импортов из ./audio/analyzer"
grep -rhE "import \{[^}]+\} from ['\"].*audio/analyzer['\"]" "$WORK/src" 2>/dev/null \
  | sort -u | tee -a "$AUDIT" | head -10 || true

# ─── 6. Merge package.json ───────────────────────────────────
log "[6/8] Merge package.json"
python3 - "$NEW/package.json" "$WORK/package.json" <<'PY'
import sys, json
from pathlib import Path
new_p, cur_p = Path(sys.argv[1]), Path(sys.argv[2])
if not new_p.exists():
    print("  no package.json in new zip"); sys.exit(0)
new, cur = json.loads(new_p.read_text()), json.loads(cur_p.read_text())
merged = dict(new)
merged.setdefault("dependencies", {})
for k, v in cur.get("dependencies", {}).items():
    if k.startswith("@tauri-apps/") or k not in merged["dependencies"]:
        merged["dependencies"][k] = v
merged.setdefault("devDependencies", {})
for k, v in cur.get("devDependencies", {}).items():
    if k.startswith("@tauri-apps/") or k not in merged["devDependencies"]:
        merged["devDependencies"][k] = v
merged.setdefault("scripts", {})
for k, v in cur.get("scripts", {}).items():
    if k in ("tauri", "tauri:dev", "tauri:build"):
        merged["scripts"][k] = v
merged["scripts"]["dev"] = "vite --port=4000 --host=127.0.0.1"
if "version" in cur: merged["version"] = cur["version"]
cur_p.write_text(json.dumps(merged, indent=2, ensure_ascii=False) + "\n")
print(f"  package.json merged: deps={len(merged['dependencies'])} dev={len(merged['devDependencies'])}")
PY

# ─── 7. Version bump ─────────────────────────────────────────
log "[7/8] Version bump ($BUMP)"
python3 - "$WORK" "$BUMP" <<'PY'
import sys, json, re
from pathlib import Path
from datetime import datetime, timezone
work = Path(sys.argv[1]); bump = sys.argv[2]
pkg_p, cargo_p, tauri_p, hist_p = (
    work / "package.json",
    work / "src-tauri" / "Cargo.toml",
    work / "src-tauri" / "tauri.conf.json",
    work / "update-history.json",
)
pkg = json.loads(pkg_p.read_text())
cur = pkg.get("version", "0.1.0")
m = re.match(r"^(\d+)\.(\d+)\.(\d+)", cur)
major, minor, patch = (int(m.group(1)), int(m.group(2)), int(m.group(3))) if m else (0, 1, 0)
old_v = f"{major}.{minor}.{patch}"
if bump == "major": major += 1; minor = 0; patch = 0
elif bump == "minor": minor += 1; patch = 0
else: patch += 1
new_v = f"{major}.{minor}.{patch}"
pkg["version"] = new_v
pkg_p.write_text(json.dumps(pkg, indent=2, ensure_ascii=False) + "\n")
if cargo_p.exists():
    s = cargo_p.read_text()
    cargo_p.write_text(re.sub(r'(^\s*version\s*=\s*)"[^"]+"', rf'\1"{new_v}"', s, count=1, flags=re.M))
if tauri_p.exists():
    t = json.loads(tauri_p.read_text()); t["version"] = new_v
    tauri_p.write_text(json.dumps(t, indent=2, ensure_ascii=False) + "\n")
hist = []
if hist_p.exists():
    try: hist = json.loads(hist_p.read_text())
    except Exception: hist = []
hist.insert(0, {"timestamp": datetime.now(timezone.utc).isoformat(), "from": old_v, "to": new_v, "bump": bump})
hist_p.write_text(json.dumps(hist[:50], indent=2, ensure_ascii=False) + "\n")
print(f"  version: {old_v} → {new_v}")
PY

# ─── 8. Cleanup + Rust rebuild ───────────────────────────────
log "[8/8] Cleanup + rebuild"
rm -f "$WORK/package.json.new" "$WORK/src/audio/analyzer.ts.new" 2>/dev/null || true
log "  removed *.new leftovers"

cd "$WORK/src-tauri"
if cargo build 2>&1 | tail -15 | tee -a "$AUDIT"; then
    log "  cargo build OK"; CARGO_OK=1
else
    log "  cargo build FAILED"; CARGO_OK=0
fi

rm -rf "$NEW"

log ""
log "════════════════════════════════════════════════════════════"
log "Update complete"
log "  Audit  : $AUDIT"
log "  History: $WORK/update-history.json"
log "  cargo  : $([ "$CARGO_OK" = "1" ] && echo OK || echo FAILED)"
log "════════════════════════════════════════════════════════════"
log ""
log "Next:"
log "  cd $WORK"
log "  npm install --legacy-peer-deps   # если добавились новые deps"
log "  npm run tauri dev"
