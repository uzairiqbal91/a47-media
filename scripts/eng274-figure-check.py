"""
ENG-274 — mechanical figure check: does every number in the body appear in its sources?

NOT a verdict. A number missing from the excerpts can be (a) fabricated, (b) arithmetic the writer
did from source figures, (c) formatted differently, or (d) uncontroversial background. This only
narrows where a human has to look, which is the whole point of building it.
"""
import re
import sys

SHEET = 'scripts/evidence/2026-08-09-eng274-labelling-sheet.md'
text = open(SHEET).read()

# split into pieces
parts = re.split(r'\n## (P\d\d)\n', text)
pieces = {}
for i in range(1, len(parts), 2):
    pieces[parts[i]] = parts[i + 1]

# numbers worth checking: money, percents, and multi-digit integers with a decimal or comma.
NUM = re.compile(r'(?<![\w.])(\d[\d,]*\.\d+|\d[\d,]{2,})(?![\w])')

for label in sorted(pieces):
    blob = pieces[label]
    body, _, sources = blob.partition('### Sources')
    body = body.split('### Body', 1)[-1]

    # strip image URLs — the supabase hero paths carry uuids full of digits
    body_clean = re.sub(r'!\[\]\([^)]*\)', ' ', body)

    nums = []
    seen = set()
    for m in NUM.finditer(body_clean):
        v = m.group(1)
        if v in seen:
            continue
        seen.add(v)
        nums.append(v)

    missing = []
    for v in nums:
        bare = v.replace(',', '')
        if v in sources or bare in sources:
            continue
        # try the comma-formatted variant too
        try:
            alt = f'{int(bare):,}' if '.' not in bare else None
        except ValueError:
            alt = None
        if alt and alt in sources:
            continue
        missing.append(v)

    print(f'{label}: {len(nums)} distinct figures, {len(missing)} not found in its sources')
    if missing:
        for v in missing:
            # one line of context from the body
            j = body_clean.find(v)
            ctx = ' '.join(body_clean[max(0, j - 90):j + 90].split())
            print(f'    {v:>12}   …{ctx}…')
    print()
