#!/usr/bin/env python3
"""Validate dataset (50 expressions), SDK pin (0.0.16), and scan for hardcoded API keys."""

from __future__ import annotations

import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATASET_PATH = ROOT / "data" / "smalltalk-expressions.json"
PACKAGE_JSON_PATH = ROOT / "package.json"

EXPECTED_COUNT = 50
EXPECTED_SDK_VERSION = "0.0.16"
EXPECTED_CATEGORIES = {
    "monday-checkin",
    "lunch-coffee",
    "weekend-hobby",
    "compliments-reactions",
    "wrapping-up",
}
REQUIRED_FIELDS = {
    "id",
    "category",
    "categoryLabelKo",
    "stiffExpression",
    "naturalExpression",
    "koreanNuance",
    "situation",
    "followUp",
    "level",
}
MAX_NATURAL_CHARS = 52
SECRET_PATTERNS = [
    re.compile(r"sk-[A-Za-z0-9]{20,}"),
    re.compile(r"AIza[0-9A-Za-z\-_]{20,}"),
    re.compile(r"ghp_[A-Za-z0-9]{20,}"),
    re.compile(r"github_pat_[A-Za-z0-9_]{20,}"),
    re.compile(r"xox[baprs]-[A-Za-z0-9\-]{10,}"),
    re.compile(r"AKIA[0-9A-Z]{16}"),
    re.compile(r"(?i)(api[_-]?key|secret|token)\s*[:=]\s*['\"][A-Za-z0-9_\-]{16,}['\"]"),
]


def validate_package_pin() -> list[str]:
    pkg = json.loads(PACKAGE_JSON_PATH.read_text(encoding="utf-8"))
    version = pkg.get("dependencies", {}).get("@evenrealities/even_hub_sdk")
    if version != EXPECTED_SDK_VERSION:
        return [
            f"@evenrealities/even_hub_sdk must be pinned to '{EXPECTED_SDK_VERSION}', got '{version}'."
        ]
    return []


def validate_dataset() -> list[str]:
    errors: list[str] = []
    data = json.loads(DATASET_PATH.read_text(encoding="utf-8"))

    expressions = data.get("expressions")
    if not isinstance(expressions, list):
        return ["'expressions' must be a list."]

    if len(expressions) != EXPECTED_COUNT:
        errors.append(f"Expected exactly {EXPECTED_COUNT} expressions, got {len(expressions)}.")

    categories = {c["id"] for c in data.get("categories", [])}
    if categories != EXPECTED_CATEGORIES:
        errors.append(f"Category mismatch: expected {sorted(EXPECTED_CATEGORIES)}, got {sorted(categories)}.")

    seen_ids: set[str] = set()
    category_counts: Counter[str] = Counter()

    for idx, item in enumerate(expressions, start=1):
        missing = REQUIRED_FIELDS - set(item.keys())
        if missing:
            errors.append(f"Item #{idx} missing fields: {sorted(missing)}")
            continue

        item_id = item["id"]
        if item_id in seen_ids:
            errors.append(f"Duplicate id: {item_id}")
        seen_ids.add(item_id)

        if item["category"] not in EXPECTED_CATEGORIES:
            errors.append(f"{item_id}: invalid category '{item['category']}'")
        category_counts[item["category"]] += 1

        if item["level"] not in {"B1", "B2"}:
            errors.append(f"{item_id}: invalid level '{item['level']}'")

        natural = item["naturalExpression"].strip()
        if not natural or len(natural) > MAX_NATURAL_CHARS:
            errors.append(
                f"{item_id}: naturalExpression length {len(natural)} exceeds G2 limit ({MAX_NATURAL_CHARS})."
            )

        for field in REQUIRED_FIELDS:
            if not str(item[field]).strip():
                errors.append(f"{item_id}: empty field '{field}'")

    for cat in sorted(EXPECTED_CATEGORIES):
        if category_counts[cat] != 10:
            errors.append(f"Category '{cat}' has {category_counts[cat]} items (expected 10).")

    return errors


def scan_secrets() -> list[str]:
    findings: list[str] = []
    skip_dirs = {".git", "node_modules", "dist"}
    for path in ROOT.rglob("*"):
        if not path.is_file():
            continue
        if any(part in skip_dirs for part in path.parts):
            continue
        if path.name == "validate-dataset.py":
            continue
        try:
            content = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        for pattern in SECRET_PATTERNS:
            if pattern.search(content):
                findings.append(f"Potential secret pattern matched in {path.relative_to(ROOT)}")
    return findings


def main() -> int:
    pkg_errors = validate_package_pin()
    errors = validate_dataset()
    secret_hits = scan_secrets()

    if pkg_errors:
        print("SDK PIN CHECK FAILED:")
        for err in pkg_errors:
            print(f"  - {err}")
    else:
        print(f"SDK PIN CHECK PASSED: @evenrealities/even_hub_sdk == {EXPECTED_SDK_VERSION}")

    if errors:
        print("DATASET VALIDATION FAILED:")
        for err in errors:
            print(f"  - {err}")
    else:
        print("DATASET VALIDATION PASSED: 50 valid expressions (10 per category).")

    if secret_hits:
        print("SECRET SCAN FAILED:")
        for hit in secret_hits:
            print(f"  - {hit}")
    else:
        print("SECRET SCAN PASSED: zero hardcoded API keys or tokens detected.")

    return 1 if (pkg_errors or errors or secret_hits) else 0


if __name__ == "__main__":
    sys.exit(main())
