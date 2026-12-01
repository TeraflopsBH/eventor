#!/usr/bin/env python3
"""Read-only archive integrity checks and topic navigation; no network or dependencies."""

import argparse
import hashlib
from pathlib import Path
import re
import sys
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
ARCHIVE = ROOT / "docs/blueprint/v1.3/Eventor_Technical_Blueprint_v1.3.md"
APPROVED_SHA256 = "e8ab359ce26203e3c86e11403086433172ec114420c00b33a520126bf850a2d8"
APPROVED_BYTES = 2841192
# A private source drawing deliberately kept outside Git; retain its historical reference.
PRIVATE_SOURCE = (
    "docs/implementation-design/v0.2/Event_Operations_Implementation_Design_v0.2.md",
    "assets/GHB_mosque_reference_workbook_render.png",
)


def manifest(raw):
    match = re.search(
        rb"<!-- BEGIN PINNED REPOSITORY MANIFEST TSV -->\n```text\n(.*?)\n```",
        raw, re.S,
    )
    if not match:
        raise ValueError("Pinned source manifest missing")
    return [line.split("|") for line in match[1].decode().splitlines()]


def check(raw, rows):
    if len(raw) != APPROVED_BYTES or hashlib.sha256(raw).hexdigest() != APPROVED_SHA256:
        raise ValueError("Approved blueprint bytes changed; preserve the archive and use a companion")
    sources = {}
    counts = {"PINNED": 0, "REVIEW": 0}
    pattern = rb"<!-- BEGIN EXACT (PINNED|REVIEW) SOURCE ([\w-]+) bytes=(\d+) sha256=([a-f0-9]{64}) -->\n"
    for match in re.finditer(pattern, raw):
        kind, identifier, size, digest = match.groups()
        size = int(size)
        payload = raw[match.end():match.end() + size]
        end = b"<!-- END EXACT " + kind + b" SOURCE " + identifier + b" -->"
        if not raw[match.end() + size:].lstrip(b"\n").startswith(end):
            raise ValueError(f"Incorrect source boundary: {identifier.decode()}")
        if hashlib.sha256(payload).hexdigest().encode() != digest:
            raise ValueError(f"Incorrect source digest: {identifier.decode()}")
        key = (kind.decode(), identifier.decode())
        if key in sources:
            raise ValueError(f"Duplicate source: {key}")
        sources[key] = payload
        counts[kind.decode()] += 1
    if counts != {"PINNED": 61, "REVIEW": 12} or len(rows) != 61:
        raise ValueError(f"Incomplete archive: {counts}, manifest rows={len(rows)}")
    for identifier, path, size, blob, lines, _ in rows:
        payload = sources[("PINNED", identifier)]
        actual_blob = hashlib.sha1(b"blob " + str(len(payload)).encode() + b"\0" + payload).hexdigest()
        if len(payload) != int(size) or actual_blob != blob or len(payload.split(b"\n")) != int(lines):
            raise ValueError(f"Pinned manifest mismatch: {identifier} ({path})")
    print("PASS exact approved blueprint; 61 pinned sources and 12 original annexes")

    # Check current Markdown file destinations, not historical relative links embedded
    # in the archive. This deliberately does not claim fragment or external URL validation.
    failures = []
    paths = [ROOT / "AGENTS.md", ROOT / "README.md", *sorted((ROOT / "docs").rglob("*.md"))]
    for path in paths:
        if path == ARCHIVE:
            continue
        fence = None
        for number, line in enumerate(path.read_text().splitlines(), 1):
            marker = re.match(r"^\s*(`{3,}|~{3,})", line)
            if marker:
                if fence is None:
                    fence = marker[1][0]
                elif fence == marker[1][0]:
                    fence = None
                continue
            if fence:
                continue
            for destination in re.findall(r"\[[^\]]*\]\(([^)]+)\)", line):
                destination = destination.strip("<>").split("#", 1)[0]
                if not destination or ":" in destination or destination.startswith("/"):
                    continue
                if (str(path.relative_to(ROOT)), destination) == PRIVATE_SOURCE:
                    continue
                if not (path.parent / unquote(destination)).exists():
                    failures.append(f"{path.relative_to(ROOT)}:{number}: {destination}")
    if failures:
        raise ValueError("Missing Markdown file destinations:\n" + "\n".join(failures))
    print("PASS Markdown file destinations (archive excluded; fragments/external URLs unchecked)")
    print("Excluded historical private GHB drawing reference; source asset intentionally outside Git.")
    print("Integrity/navigation evidence only; not semantic equivalence, implementation or release acceptance.")


def topic_index(rows, topic):
    topics = sorted({topic for row in rows for topic in row[5].split(",")})
    if topic not in topics:
        raise ValueError("Unknown topic. Choose: " + ", ".join(topics))
    print("Read current authority first: docs/DOCUMENTATION_AUTHORITY.md")
    print("Consolidated requirements: docs/blueprint/v1.3/README.md (bounded line map)")
    print(f"Current source paths for '{topic}' (archive manifest is historical, not a runtime status):")
    for identifier, path, _, _, _, topics in rows:
        if topic in topics.split(","):
            print(f"  {identifier}: {path}")
    if topic in {"governance", "security", "decisions", "content", "communications"}:
        print("Successor authority: docs/decisions/README.md; docs/blueprint/v1.3/TDS_PAC_CLAUSE_DISPOSITIONS_v1.0.md")
        print("Current TDS/PAC: docs/implementation-design/v0.3/{TEMPLATE_DESIGN_STUDIO,PLATFORM_ADMINISTRATION_CENTER}_DESIGN_v1.1.md")
    print("Use current state/ADRs/contracts and exact relevant clauses; do not reread duplicated archive annexes.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["check", "topic"])
    parser.add_argument("topic", nargs="?")
    args = parser.parse_args()
    if (args.action == "topic") != bool(args.topic):
        parser.error("Use 'check' or 'topic TOPIC'")
    try:
        raw = ARCHIVE.read_bytes()
        rows = manifest(raw)
        if args.action == "check":
            check(raw, rows)
        else:
            topic_index(rows, args.topic)
    except (OSError, ValueError, KeyError) as failure:
        print(f"FAIL {failure}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
