"""compare-pages.py <dir>: whole pages, published app against GO, at every screen size."""
import json, os, sys
import numpy as np
from PIL import Image, ImageFilter

root = sys.argv[1]
plan = json.load(open(f"{root}/cases.json"))


def outside(a, b):
    low = np.asarray(b.filter(ImageFilter.MinFilter(3)), np.int16) - 28
    high = np.asarray(b.filter(ImageFilter.MaxFilter(3)), np.int16) + 28
    value = np.asarray(a, np.int16)
    return ((value < low) | (value > high)).any(axis=2)


def runs(line):
    out, last = [], None
    for at, colour in enumerate(line):
        if last is None or np.abs(colour.astype(int) - last.astype(int)).max() > 12:
            out.append(f"{at}:{colour[0]:02x}{colour[1]:02x}{colour[2]:02x}")
            last = colour
    return " ".join(out[:22])


def shift(a, b, box):
    """How far a spot of the GO picture has moved."""
    x, y, size = box
    if y < 24 or x < 24 or y + size + 24 > a.shape[0] or x + size + 24 > a.shape[1]:
        return "?"
    def cost(dx, dy):
        return np.abs(a[y:y + size, x:x + size] - b[y + dy:y + dy + size, x + dx:x + dx + size]).mean()
    best = min((round(cost(dx, dy), 1), abs(dx) + abs(dy), dx, dy) for dx in range(-24, 25, 1) for dy in range(-24, 25, 1))
    return f"{best[2]:+d},{best[3]:+d} {cost(0, 0):.0f}->{best[0]:.0f}"


os.makedirs(f"{root}/diff", exist_ok=True)
good = total = 0
for name in plan["names"]:
    for width, _ in plan["screens"]:
        web, go = (Image.open(f"{root}/pics/{app}-{name}-{width}.png").convert("RGB") for app in ("web", "go"))
        bad = outside(web, go) | outside(go, web)
        share = bad.mean() * 100
        total += 1
        good += share <= 0.5
        print(f"{name} {width}: {share:.2f}% off")
        if share <= 0.5:
            continue
        a, b = np.asarray(web), np.asarray(go)
        grey = (np.asarray(web.convert("L"), np.int16), np.asarray(go.convert("L"), np.int16))
        cells = sorted(((bad[y:y + 40, x:x + 40].mean(), x, y) for y in range(0, bad.shape[0] - 39, 40)
                        for x in range(0, bad.shape[1] - 39, 40)), reverse=True)
        for off, x, y in cells[:60:12]:
            if off:
                print(f"    {x},{y} {off * 100:.0f}% moved {shift(*grey, (x, y, 40))}")
        _, x, y = cells[0]
        print(f"    down x={x + 20} web {runs(a[:, x + 20])}\n                go {runs(b[:, x + 20])}")
        print(f"    along y={y + 20} web {runs(a[y + 20])}\n                go {runs(b[y + 20])}")
        both = Image.new("RGB", (web.width * 2 + 10, web.height))
        both.paste(web, (0, 0)); both.paste(go, (web.width + 10, 0))
        both.save(f"{root}/diff/{name}-{width}.png")
print(f"pages within 0.5%: {good} of {total}")
