"""compare.py <dir>: every box, published app against GO. Letter edges (one pixel
of anti-aliasing) are allowed, everything else counts. Writes result.json and
one picture per component (published | GO | differences)."""
import json, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

root = sys.argv[1]
plan = json.load(open(f"{root}/cases.json"))
sheets = {}


def sheet(app, page):
    if (app, page) not in sheets:
        if len(sheets) > 6:
            sheets.clear()
        sheets[app, page] = Image.open(f"{root}/pics/{app}-{page}.png").convert("RGB")
    return sheets[app, page]


def outside(a, b):
    """Pixels of a that nothing within one pixel in b explains."""
    low = np.asarray(b.filter(ImageFilter.MinFilter(3)), np.int16) - 28
    high = np.asarray(b.filter(ImageFilter.MaxFilter(3)), np.int16) + 28
    value = np.asarray(a, np.int16)
    return ((value < low) | (value > high)).any(axis=2)


rows, pictures = [], {}
for case in plan["cases"]:
    box = (case["x"], case["y"], case["x"] + case["w"], case["y"] + case["h"])
    web, go = (sheet(app, case["page"]).crop(box) for app in ("web", "go"))
    bad = outside(web, go) | outside(go, web)
    share = float(bad.mean() * 100)
    rows.append({"type": case["type"], "key": case["key"], "value": case["value"], "id": case["id"], "off": round(share, 2)})
    pictures.setdefault(case["type"], []).append((share, case, web, go, bad))
json.dump(rows, open(f"{root}/result.json", "w"))
os.makedirs(f"{root}/diff", exist_ok=True)
for kind, items in pictures.items():
    base = [item for item in items if not item[1]["key"]]
    worst = sorted((item for item in items if item[1]["key"]), key=lambda item: -item[0])[:11]
    height = sum(item[1]["h"] + 20 for item in base + worst)
    page = Image.new("RGB", (items[0][1]["w"] * 3 + 40, height), "#dddddd")
    draw, y = ImageDraw.Draw(page), 0
    for share, case, web, go, bad in base + worst:
        w = case["w"]
        draw.text((4, y + 3), f"{case['key'] or 'BASE'} = {case['value']}  {share:.2f}% off", fill="red")
        mark = Image.fromarray((np.where(bad[..., None], (255, 0, 0), np.asarray(web) // 4 + 190)).astype("uint8"))
        for index, picture in enumerate((web, go, mark)):
            page.paste(picture, (index * (w + 12), y + 18))
        y += case["h"] + 20
    page.save(f"{root}/diff/{kind}.png")
total = len(rows)
for limit in (0.05, 0.5, 2):
    print(f"within {limit}%: {sum(row['off'] <= limit for row in rows)} of {total}")
for kind in pictures:
    own = [row for row in rows if row["type"] == kind]
    base = next(row["off"] for row in own if not row["key"])
    print(f"{kind}: base {base}%, {sum(row['off'] <= 0.5 for row in own)}/{len(own)} within 0.5%")
# Where the untouched component differs: rows and columns of 20px, in %.
for kind, items in pictures.items():
    for share, case, web, go, bad in items:
        if case["key"] or share <= 0.5:
            continue
        cells = [(round(float(bad[y:y + 20, x:x + 20].mean() * 100)), x, y)
                 for y in range(0, bad.shape[0], 20) for x in range(0, bad.shape[1], 20)]
        print(f"{kind} base spots:", " ".join(f"{x},{y}={off}" for off, x, y in sorted(cells, reverse=True)[:14] if off))
    own = sorted((row for row in rows if row["type"] == kind and row["key"]), key=lambda row: -row["off"])
    print(f"{kind} worst settings:", " ".join(f"{row['key']}={row['off']}" for row in own[:12]))

# Is a different line only a line in the wrong place? Best shift per 20px band.
def moved(web, go, bad):
    a, b = np.asarray(web.convert("L"), np.int16), np.asarray(go.convert("L"), np.int16)
    found = []
    for top in range(0, bad.shape[0] - 19, 20):
        if bad[top:top + 20].mean() < 0.01:
            continue
        def cost(dx, dy):
            y0, y1 = max(4, top), min(a.shape[0] - 4, top + 20)
            return np.abs(a[y0:y1, 4:-4] - b[y0 + dy:y1 + dy, 4 + dx:b.shape[1] - 4 + dx]).mean() if y1 > y0 else 1e9
        best = min((cost(dx, dy), abs(dx) + abs(dy), dx, dy) for dx in range(-4, 5) for dy in range(-4, 5))
        found.append(f"y{top}: go is {best[2]:+d},{best[3]:+d} ({cost(0, 0):.1f}->{best[0]:.1f})")
    return "; ".join(found)


# The colours of both pictures along one line through the worst spot.
def runs(line, start):
    out, last = [], None
    for at, colour in enumerate(line):
        if last is None or np.abs(colour.astype(int) - last.astype(int)).max() > 12:
            out.append(f"{start + at}:{colour[0]:02x}{colour[1]:02x}{colour[2]:02x}")
            last = colour
    return " ".join(out[:16])


def lines(web, go, bad):
    a, b = np.asarray(web), np.asarray(go)
    cells = [(bad[y:y + 20, x:x + 20].mean(), x, y) for y in range(0, bad.shape[0], 20) for x in range(0, bad.shape[1], 20)]
    _, x, y = max(cells)
    cell = bad[y:y + 20, x:x + 20]
    column, row = x + int(cell.sum(axis=0).argmax()), y + int(cell.sum(axis=1).argmax())
    top, left = max(0, y - 10), max(0, x - 20)
    return (f"down x={column} web {runs(a[top:y + 30, column], top)} | go {runs(b[top:y + 30, column], top)}\n"
            f"      along y={row} web {runs(a[row, left:x + 40], left)} | go {runs(b[row, left:x + 40], left)}")


for kind, items in pictures.items():
    worst = sorted((item for item in items if item[0] > 0.5), key=lambda item: -item[0])
    base = [item for item in worst if not item[1]["key"]]
    for share, case, web, go, bad in base + [item for item in worst if item[1]["key"]][:7]:
        print(f"{kind} {case['key'] or 'base'}={case['value']} {share:.2f}% moved: {moved(web, go, bad)[:260]}")
        print("     ", lines(web, go, bad))
