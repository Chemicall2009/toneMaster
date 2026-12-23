#!/usr/bin/env bash
set -euo pipefail
set +H
TAURI_DIR="${HOME}/toneMaster-tauri"
cd "$TAURI_DIR"

python3 - <<'PY'
import json
from pathlib import Path
p = Path("package.json")
data = json.loads(p.read_text())
data.setdefault("scripts", {})["dev"] = "vite --port=4000 --host=127.0.0.1"
p.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
print("  dev: vite --port=4000 --host=127.0.0.1")
PY

python3 - <<'PY'
import json
from pathlib import Path
p = Path("src-tauri/tauri.conf.json")
data = json.loads(p.read_text())
data["build"]["devUrl"] = "http://127.0.0.1:4000"
p.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
print("  devUrl: http://127.0.0.1:4000")
PY
