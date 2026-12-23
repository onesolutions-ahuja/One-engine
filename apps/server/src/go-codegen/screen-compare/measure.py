"""What the published component draws when a setting is blank, measured on the
real component: measure.py <dir from build.mjs> <out.json>. A setting is given
a marker value; where the marker shows up, the blank drawing is read back."""
import json, sys
from playwright.sync_api import sync_playwright

JS = """
async ({c, keys}) => {
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = createRoot(host);
  const colours = ['color','backgroundColor','borderTopColor','borderBottomColor','borderLeftColor','fill','stroke','outlineColor'];
  const sizes = ['fontSize','width','height','minHeight','minWidth','borderTopLeftRadius','borderTopWidth','paddingLeft','paddingTop','columnGap','rowGap','maxWidth','flexBasis','marginLeft','translate'];
  const look = async (extra) => {
    flushSync(() => root.render(React.createElement(React.Fragment, {key: Math.random()}, draw(c, {...c.properties, ...extra}))));
    await new Promise((done) => setTimeout(done, 0));
    return [...host.querySelectorAll('*')].map((node) => {
      const css = getComputedStyle(node), out = {tag: node.tagName};
      for (const name of [...colours, ...sizes, 'fontWeight','textAlign','justifyContent','whiteSpace','boxShadow','display','visibility','backgroundImage'])
        out[name] = css[name];
      out.text = node.childElementCount ? '' : node.textContent;
      for (const name of ['--smart-placeholder-color','--smart-selector-focus','--smart-ios-accent']) out[name] = css.getPropertyValue(name);
      return out;
    });
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const blank = await look({}), result = {};
  for (const {key, kind} of keys) {
    if (kind === 'flag') {
      const on = await look({[key]: true}), off = await look({[key]: false});
      if (same(on, off)) continue;
      result[key] = same(blank, on) ? true : same(blank, off) ? false : null;
      continue;
    }
    const marker = kind === 'colour' ? '#010203' : 37;
    const seen = await look({[key]: marker});
    if (seen.length !== blank.length || same(seen, blank)) continue;
    const values = new Set();
    seen.forEach((node, index) => {
      for (const name of kind === 'colour' ? colours : sizes)
        if ((kind === 'colour' ? node[name] === 'rgb(1, 2, 3)' : node[name] === '37px') && blank[index][name] !== node[name]) {
          // currentColor copies of a text colour say nothing new.
          if (name !== 'color' && node.color === node[name] && blank[index].color === blank[index][name]) continue;
          values.add(blank[index][name]);
        }
    });
    if (values.size === 1) result[key] = [...values][0];
    else if (values.size) result[key] = {several: [...values]};
  }
  root.unmount(); host.remove();
  return result;
}
"""
root, out = sys.argv[1], sys.argv[2]
plan = json.load(open(f"{root}/cases.json"))
with sync_playwright() as p:
    page = p.chromium.launch(channel="chrome").new_page(viewport={"width": 1900, "height": 1200})
    page.goto(f"file://{root}/web/index.html?p=-1")
    page.wait_for_timeout(1500)
    result = {}
    for case in plan["cases"]:
        if case["key"]:
            continue
        keys, seen = [], set()
        for other in plan["cases"]:
            key, value = other["key"], other["value"]
            if other["type"] != case["type"] or not key or key in seen or key in case["properties"]:
                continue
            kind = "flag" if isinstance(value, bool) else "colour" if value == "#c2185b" else "size" if isinstance(value, (int, float)) else None
            if kind:
                seen.add(key)
                keys.append({"key": key, "kind": kind})
        result[case["type"]] = page.evaluate(JS, {"c": case, "keys": keys})
json.dump(result, open(out, "w"), indent=1, sort_keys=True)
