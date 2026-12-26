"""Guards the portal function's write permission on the leads table (template.yaml). The client app's "Add lead" runs in the portal function and
puts lead# and person# items (leads.new_lead, leads.merge_lead); its client records are leadbiz# and leadmember# (lead_clients.py). Without all
four the save is refused by AWS; a wildcard would open the whole table."""
import os
import re

root = os.path.join(os.path.dirname(__file__), "..")
template = open(os.path.join(root, "template.yaml"), encoding="utf8").read().replace("\r\n", "\n")
start = template.index("\n  DeployFunction:\n")  # the portal API (portal.py)
fn = template[start:template.index("\n  # ----------", start)]

puts = re.findall(r"Action: dynamodb:PutItem\n\s+Resource: !GetAtt LeadsTable\.Arn\n\s+Condition:\n\s+ForAllValues:StringLike:\n\s+dynamodb:LeadingKeys: \[([^\]]*)\]", fn)
assert len(puts) == 1, "one conditional put on the leads table"
keys = sorted(re.findall(r"'([^']*)'", puts[0]))
assert keys == ["lead#*", "leadbiz#*", "leadmember#*", "person#*"], keys
print("  ok  the portal may put leads, person marks, client records and memberships")

assert all(re.fullmatch(r"[a-z]+#\*", key) for key in keys), "each key is one named kind of item, never the whole table"
# no other statement on this table lets the portal function put (or do anything it likes) without that condition
for block in re.split(r"\n            - ", fn):
    if "LeadsTable.Arn" in block and re.search(r"PutItem|BatchWriteItem|dynamodb:\*", block):
        assert "dynamodb:LeadingKeys" in block, block
assert "DynamoDBCrudPolicy" not in "".join(line for line in fn.splitlines() if "LeadsTable" in line)
print("  ok  no wildcard and no unconditioned write on the leads table")
