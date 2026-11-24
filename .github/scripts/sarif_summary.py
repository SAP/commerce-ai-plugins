#!/usr/bin/env python3
"""Render a SARIF report as a GitHub Actions job summary (Markdown table).

Usage: sarif_summary.py <sarif-file> <title>

Appends a human-readable findings table to $GITHUB_STEP_SUMMARY so developers
see security-gate findings directly on the workflow run page — no need to open
Code Scanning alerts or dig through raw logs. Runs on always(): if the scan
errored before writing SARIF, it says so instead of failing silently.
"""
import json
import os
import pathlib
import sys

SEVERITY_ICON = {"error": "🔴", "warning": "🟡", "note": "🔵", "none": "⚪"}


def esc(text):
    """Keep a value on one line so it can't break the Markdown table."""
    return (text or "").replace("|", "\\|").replace("\n", " ").strip()


def rule_lookup(run):
    """Map both rule index and rule id to {id, name, level} for the run."""
    rules = {}
    driver = run.get("tool", {}).get("driver", {})
    for idx, rule in enumerate(driver.get("rules", [])):
        name = (
            rule.get("name")
            or (rule.get("shortDescription") or {}).get("text")
            or rule.get("id")
        )
        level = (rule.get("defaultConfiguration") or {}).get("level")
        entry = {"id": rule.get("id"), "name": name, "level": level}
        rules[idx] = entry
        if rule.get("id") is not None:
            rules[rule["id"]] = entry
    return rules


def collect_findings(data):
    findings = []
    for run in data.get("runs", []):
        rules = rule_lookup(run)
        for res in run.get("results", []):
            rid = res.get("ruleId")
            rule = rules.get(rid) or rules.get(res.get("ruleIndex")) or {}
            name = rule.get("name") or rid
            level = res.get("level") or rule.get("level") or "warning"
            msg = (res.get("message") or {}).get("text", "")
            loc = ""
            locs = res.get("locations") or []
            if locs:
                phys = locs[0].get("physicalLocation", {})
                uri = phys.get("artifactLocation", {}).get("uri", "")
                line = phys.get("region", {}).get("startLine")
                loc = f"{uri}:{line}" if line else uri
            findings.append(
                {"level": level, "name": name, "id": rid, "loc": loc, "msg": msg}
            )
    return findings


def write(lines):
    out = "\n".join(lines) + "\n"
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write(out)
    else:
        sys.stdout.write(out)


def main():
    sarif_path = pathlib.Path(sys.argv[1])
    title = sys.argv[2] if len(sys.argv) > 2 else sarif_path.name

    lines = [f"## {title}", ""]

    if not sarif_path.exists():
        lines += [
            "> ⚠️ **The scan did not produce a report.** It likely errored before "
            "writing SARIF — check the scan step logs above.",
            "",
        ]
        write(lines)
        return

    findings = collect_findings(json.loads(sarif_path.read_text()))

    if not findings:
        lines += ["✅ **No findings.** The scan passed cleanly.", ""]
        write(lines)
        return

    lines += [
        f"**{len(findings)} finding(s).** Review the findings below; CI checks are currently informational.",
        "",
        "| Severity | Rule | Location | Details |",
        "| --- | --- | --- | --- |",
    ]
    for f in findings:
        icon = SEVERITY_ICON.get(f["level"], "⚪")
        rule_cell = esc(f["name"])
        if f["id"] and f["id"] != f["name"]:
            rule_cell += f" (`{f['id']}`)"
        lines.append(
            f"| {icon} {f['level']} | {rule_cell} | `{esc(f['loc'])}` | {esc(f['msg'])} |"
        )
    lines += [
        "",
        "> Full context: **Security → Code scanning alerts** for this PR "
        "(filter by tool), or download the SARIF from this run.",
    ]
    write(lines)


if __name__ == "__main__":
    main()
