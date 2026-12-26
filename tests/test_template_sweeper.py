"""Guards what the daily clean-up may read in template.yaml: taking an expired site offline reads its public name (slug#, tok#). Without this
permission the run failed after the site's files had moved (docs/plans/F-expiry-cleanup.md)."""
import os
import re

root = os.path.join(os.path.dirname(__file__), "..")
template = open(os.path.join(root, "template.yaml"), encoding="utf8").read().replace("\r\n", "\n")
start = template.index("\n  SweeperFunction:\n")
fn = template[start:template.index("\n  # ----------", start)]

statements = re.findall(r"\n            - Effect: Allow[^\n]*\n(?:              [^\n]*\n|                [^\n]*\n|                  [^\n]*\n)+", fn + "\n")
reads = [s for s in statements if "'slug#*'" in s]
assert len(reads) == 1, "one statement for the public name"
assert re.findall(r"Action: (.*)", reads[0]) == ["dynamodb:GetItem"], "read only"
assert "Resource: !GetAtt TokensTable.Arn\n" in reads[0]
assert re.findall(r"dynamodb:LeadingKeys: (.*)", reads[0]) == ["['slug#*', 'tok#*']"], "no other keys"
assert "ForAllValues:StringLike:" in reads[0]
print("  ok  the daily clean-up may read slug# and tok# items, and only read them")
