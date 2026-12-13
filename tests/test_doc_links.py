"""Every relative link in a tracked Markdown file points at a file that exists, and every plan keeps its status header.

The documents are kept in zones (docs/README.md section 2.0) and plans move to docs/archive/ when they are built or dropped
(docs/DOC_MAINTENANCE.md). A move must update every link in the same change; this test fails, naming the file and the link, when one
was missed. Links that leave the repository (to a sibling checkout such as ../studio) are not checked. Code blocks and inline code are skipped."""
import os
import re
import subprocess

root = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
tracked = subprocess.run(["git", "ls-files", "-z"], cwd=root, capture_output=True, text=True, check=True).stdout.split("\0")
LINK = re.compile(r"\]\(([^)\s]+)\)")
broken, checked = [], 0
for rel in tracked:
    if not rel.endswith(".md") or not os.path.isfile(os.path.join(root, rel)):
        continue
    text = open(os.path.join(root, rel), encoding="utf8", errors="ignore").read()
    text = re.sub(r"```.*?```", "", text, flags=re.S)
    text = re.sub(r"`[^`\n]*`", "", text)  # inline code is an example, not a link
    for match in LINK.finditer(text):
        target = match.group(1).split("#", 1)[0]
        if not target or re.match(r"^[a-z][a-z0-9+.-]*:", target) or target.startswith("<"):
            continue
        path = os.path.normpath(os.path.join(root, os.path.dirname(rel), target))
        if not path.startswith(root + os.sep):
            continue  # outside the repository
        checked += 1
        if not os.path.exists(path):
            broken.append(f"{rel}: ({match.group(1)})")
assert not broken, "broken links (update them where the file moved; see docs/DOC_MAINTENANCE.md):\n" + "\n".join(broken)

# every plan under docs/future/ starts with a one-line status header, or is a Moved pointer to the archive
STATUS = re.compile(r"^\*\*Status:\*\* (Planned|Building|Built|Dropped) ")
plans = [r for r in tracked if r.startswith("docs/future/") and r.endswith(".md") and r != "docs/future/README.md" and os.path.isfile(os.path.join(root, r))]
for rel in plans:
    lines = open(os.path.join(root, rel), encoding="utf8").read().split("\n")
    if lines[0].startswith("# Moved:"):
        assert "archive/" in "\n".join(lines[:4]), f"{rel}: a Moved pointer must link to its archived file"
        continue
    assert len(lines) > 2 and STATUS.match(lines[2]), f"{rel}: line 3 must be the status header (**Status:** Planned, Building, Built or Dropped); see docs/future/README.md"
# every archived file carries its banner
for rel in [r for r in tracked if r.startswith("docs/archive/") and r.endswith(".md") and not r.endswith("README.md") and os.path.isfile(os.path.join(root, r))]:
    head = "\n".join(open(os.path.join(root, rel), encoding="utf8").read().split("\n")[:4])
    assert "**Archived " in head, f"{rel}: an archived file needs the one-line banner near the top saying why (docs/DOC_MAINTENANCE.md step 2)"
print(f"test_doc_links.py: {checked} links in {sum(1 for r in tracked if r.endswith('.md'))} Markdown files resolve; {len(plans)} plan headers checked")
