#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="${ROOT_DIR}/backend"
DIST_DIR="${BACKEND_DIR}/dist"
OUT_ZIP="${DIST_DIR}/backend.zip"
VENV_PYTHON="${BACKEND_DIR}/.venv/bin/python"

mkdir -p "${DIST_DIR}"

if [[ -x "${VENV_PYTHON}" ]]; then
  PYTHON_BIN="${VENV_PYTHON}"
else
  PYTHON_BIN="python3"
fi

"${PYTHON_BIN}" - "${BACKEND_DIR}" "${OUT_ZIP}" <<'PY'
import importlib.metadata as md
import os
import re
import sys
import tomllib
import zipfile
from collections import deque
from pathlib import Path

backend_dir = Path(sys.argv[1]).resolve()
out_zip = Path(sys.argv[2]).resolve()

include_dirs = ["handlers", "services", "shared"]
fixed_time = (2025, 1, 1, 0, 0, 0)
req_name_re = re.compile(r"^\s*([A-Za-z0-9_.-]+)")


def normalize_dist_name(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name).lower()


def collect_runtime_dependency_files(pyproject_path: Path) -> list[tuple[Path, str]]:
    if not pyproject_path.is_file():
        return []
    data = tomllib.loads(pyproject_path.read_text(encoding="utf-8"))
    root_deps = data.get("project", {}).get("dependencies", []) or []
    if not root_deps:
        return []

    queue: deque[str] = deque()
    for dep in root_deps:
        m = req_name_re.match(dep)
        if m:
            queue.append(normalize_dist_name(m.group(1)))

    visited: set[str] = set()
    files_by_arcname: dict[str, Path] = {}

    while queue:
        dist_key = queue.popleft()
        if dist_key in visited:
            continue
        visited.add(dist_key)
        try:
            dist = md.distribution(dist_key)
        except md.PackageNotFoundError:
            continue

        for req in dist.requires or []:
            # Skip optional extra-only dependencies (e.g., '; extra == "..."')
            if "extra ==" in req or "extra==" in req:
                continue
            m = req_name_re.match(req)
            if m:
                dep_key = normalize_dist_name(m.group(1))
                if dep_key not in visited:
                    queue.append(dep_key)

        for rel_file in dist.files or []:
            rel_posix = rel_file.as_posix()
            if rel_posix.startswith("..") or "__pycache__" in rel_file.parts:
                continue
            if rel_file.suffix in {".pyc", ".pyo"}:
                continue
            src = Path(dist.locate_file(rel_file))
            if src.is_file():
                files_by_arcname.setdefault(rel_posix, src)

    return sorted(((src, arc) for arc, src in files_by_arcname.items()), key=lambda pair: pair[1])


files_to_pack: list[tuple[Path, str]] = []
seen_arcnames: set[str] = set()

for sub in include_dirs:
    sub_path = backend_dir / sub
    if not sub_path.is_dir():
        continue
    for path in sorted(sub_path.rglob("*")):
        if path.is_dir():
            continue
        if "__pycache__" in path.parts or path.suffix in {".pyc", ".pyo"}:
            continue
        rel = path.relative_to(backend_dir).as_posix()
        files_to_pack.append((path, rel))
        seen_arcnames.add(rel)

dep_files = collect_runtime_dependency_files(backend_dir / "pyproject.toml")
for src, arcname in dep_files:
    if arcname not in seen_arcnames:
        files_to_pack.append((src, arcname))
        seen_arcnames.add(arcname)

tmp_zip = out_zip.with_suffix(".zip.tmp")
with zipfile.ZipFile(tmp_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    for src, arcname in files_to_pack:
        info = zipfile.ZipInfo(arcname, date_time=fixed_time)
        info.compress_type = zipfile.ZIP_DEFLATED
        mode = 0o755 if os.access(src, os.X_OK) else 0o644
        info.external_attr = mode << 16
        zf.writestr(info, src.read_bytes())

os.replace(tmp_zip, out_zip)
size_mb = out_zip.stat().st_size / (1024 * 1024)
print(f"Packaged {len(files_to_pack)} files ({size_mb:.2f} MiB) into {out_zip}")
PY
