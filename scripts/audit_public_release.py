#!/usr/bin/env python3
"""
Zero-Leak Public Release Auditor for clefatelier-showcase.

Verifies before public release that the repository contains zero:
- Non-commercial weights or external training priors (.onnx, .pt, guitarset_train_priors, position_moe_priors)
- Copyrighted audio/score assets (.mp3, .gp3/.gp4/.gp5, Lagrima/Bourree/Asturias/Catedral/Villa-Lobos)
- Hardcoded machine paths (C:\\Users\\...) or accidental secrets / .env files
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

IGNORED_DIRS = {
    ".git",
    "node_modules",
    ".next",
    "__pycache__",
    ".pytest_cache",
    "job_artifacts",
    "test-results",
    "out",
}

FORBIDDEN_EXTENSIONS = {
    ".onnx",
    ".pt",
    ".pth",
    ".ckpt",
    ".safetensors",
    ".mp3",
    ".flac",
    ".gp3",
    ".gp4",
    ".gp5",
}

TEXT_EXTENSIONS = {
    ".py",
    ".ts",
    ".tsx",
    ".js",
    ".mjs",
    ".json",
    ".md",
    ".yml",
    ".yaml",
    ".txt",
    ".svg",
    ".css",
}

FORBIDDEN_NAME_TOKENS = (
    "lagrima",
    "bourree",
    "asturias",
    "catedral",
    "villa-lobos",
    "villa_lobos",
    "guitarset_train_priors",
    "position_moe_priors",
    "sample_piano_demo",
)

FORBIDDEN_CONTENT_PATTERNS = [
    (re.compile(r"sample_classical_guitar_lagrima", re.I), "Copyrighted sample reference"),
    (re.compile(r"guitarset_train_priors\.json", re.I), "Non-commercial prior file reference"),
    (re.compile(r"position_moe_priors\.json", re.I), "Non-commercial MoE prior file reference"),
    (re.compile(r"C:\\Users\\", re.I), "Local machine home path leak"),
    (re.compile(r"ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}"), "Potential secret token"),
    (re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"), "Private key material"),
]

ALLOWED_CONTENT_SELF_FILE = "scripts/audit_public_release.py"


def audit_repository(root: Path) -> list[str]:
    violations: list[str] = []

    for path in sorted(root.rglob("*")):
        rel_parts = path.relative_to(root).parts
        if any(part in IGNORED_DIRS for part in rel_parts):
            continue
        if path.is_dir():
            continue

        rel_posix = path.relative_to(root).as_posix()
        ext = path.suffix.lower()
        name_low = path.name.lower()

        if path.name.startswith(".env") and path.name != ".env.example":
            violations.append(f"Forbidden env file present: {rel_posix}")
        if ext in FORBIDDEN_EXTENSIONS:
            violations.append(f"Forbidden binary/copyrighted extension ({ext}): {rel_posix}")
        if any(tok in name_low for tok in FORBIDDEN_NAME_TOKENS):
            violations.append(f"Forbidden filename token: {rel_posix}")

        if ext in TEXT_EXTENSIONS and rel_posix != ALLOWED_CONTENT_SELF_FILE:
            try:
                content = path.read_text(encoding="utf-8", errors="ignore")
            except OSError as exc:
                violations.append(f"Unreadable file {rel_posix}: {exc}")
                continue
            for pat, desc in FORBIDDEN_CONTENT_PATTERNS:
                if pat.search(content):
                    violations.append(f"{desc} in {rel_posix}")

    return violations


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    violations = audit_repository(root)
    if violations:
        print(f"[FAIL] Public release audit found {len(violations)} violation(s):", file=sys.stderr)
        for v in violations:
            print(f"  - {v}", file=sys.stderr)
        return 1
    print(f"[PASS] Public release zero-leak audit passed cleanly at {root}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
