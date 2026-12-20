// Page assembly: converted ui.json tree -> flat placed instances, using the
// runtime's own placement rules (One-engine pageComponentLayout.ts):
//  - root: saved x/y on the canvas
//  - child of a container: x/y counted from the container's top-left
//    (nestedCanvasStyle), so absolute = parent absolute + saved x/y, any depth
//  - MultiPage panel (child with pageIndex): fills the MultiPage box
//    (left/top 0, 100% x 100%); only the active panel shows
//  - layerPopup: hidden until opened; opened popup draws last (on top)
//  - visible=false: not drawn (subtree too)
// Order is tree order = z-order. No coordinate guessing, no canvas-size
// heuristics: same rule for every app/page/component/count.
export const unwrap = (v) => (v && typeof v === 'object' && v.kind === 'binding' ? v.source : v);
export const isPopup = (node) => unwrap(node.properties?.layerPopup) === true
  || unwrap(node.properties?.layerPopup) === 'true';
export const panelIndex = (node) => {
  const v = node.builder?.pageIndex ?? unwrap(node.properties?.pageIndex);
  return v !== undefined && v !== '' && Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : null;
};
export const isPanel = (parent, node) => parent?.type === 'smart_multipage' && panelIndex(node) !== null;

function activePanel(multipage, selection) {
  const panels = (multipage.children ?? []).filter((c) => isPanel(multipage, c));
  if (!panels.length) return null;
  const wanted = selection?.[multipage.id];
  if (wanted !== undefined) {
    const hit = panels.find((c) => panelIndex(c) === wanted);
    if (hit) return hit;
  }
  const saved = unwrap(multipage.properties?.multiPageActive);
  if (saved !== undefined && saved !== '') {
    const hit = panels.find((c) => panelIndex(c) === Number(saved)
      || unwrap(c.properties?.pageKey) === saved || c.label === saved);
    if (hit) return hit;
  }
  return [...panels].sort((a, b) => panelIndex(a) - panelIndex(b))[0];
}

// selection: { [multipageId]: pageIndex } ; openPopups: Set/array of popup ids
// (or 'all'). Returns placed instances in draw order:
// { node, x, y, w, h, depth, popup }
export function flattenPage(page, { selection = {}, openPopups = [] } = {}) {
  const open = openPopups === 'all' ? null : new Set(openPopups);
  const out = [];
  const walk = (nodes, ox, oy, depth, parent) => {
    for (const node of nodes ?? []) {
      if (node.visible === false) continue;
      const popup = isPopup(node);
      if (popup && open && !open.has(node.id)) continue;
      const pos = node.position ?? {};
      let x; let y; let w; let h;
      if (isPanel(parent, node)) {
        x = ox; y = oy; w = parent.position?.width ?? pos.width ?? 0; h = parent.position?.height ?? pos.height ?? 0;
      } else {
        x = ox + (pos.x ?? 0); y = oy + (pos.y ?? 0); w = pos.width ?? 0; h = pos.height ?? 0;
      }
      out.push({ node, x, y, w, h, depth, popup });
      let kids = node.children ?? [];
      if (node.type === 'smart_multipage') {
        const active = activePanel(node, selection);
        kids = kids.filter((c) => !isPanel(node, c) || c === active);
      }
      walk(kids, x, y, depth + 1, node);
    }
  };
  walk(page.components, 0, 0, 0, null);
  // Open popups (and their subtrees, already contiguous) draw on top.
  const popupIds = new Set(out.filter((i) => i.popup).map((i) => i.node.id));
  if (popupIds.size) {
    const isInPopup = (inst) => {
      let cur = inst.node;
      const byId = new Map(out.map((i) => [i.node.id, i.node]));
      while (cur) { if (popupIds.has(cur.id)) return true; cur = byId.get(cur.parentId); }
      return false;
    };
    const base = out.filter((i) => !isInPopup(i));
    const top = out.filter((i) => isInPopup(i));
    return [...base, ...top];
  }
  return out;
}

// Every state worth rendering for a page: base, one per MultiPage panel,
// one per popup opened. Generic: derived from the tree, any count.
export function pageStates(page) {
  const states = [{ name: 'base', selection: {}, openPopups: [] }];
  // Selection carries ancestry: a nested MultiPage panel state must also
  // select every ancestor panel, or the outer panel hides it.
  const walk = (nodes, selection) => {
    for (const node of nodes ?? []) {
      if (node.type === 'smart_multipage') {
        for (const panel of node.children ?? []) {
          if (isPanel(node, panel)) {
            const sel = { ...selection, [node.id]: panelIndex(panel) };
            states.push({
              name: `panel-${unwrap(panel.properties?.pageKey) ?? panel.label ?? panelIndex(panel)}`,
              selection: sel, openPopups: [],
            });
            walk([panel], sel);
          }
        }
        walk((node.children ?? []).filter((c) => !isPanel(node, c)), selection);
        continue;
      }
      if (isPopup(node)) {
        states.push({ name: `popup-${node.label ?? node.id}`, selection, openPopups: [node.id] });
      }
      walk(node.children, selection);
    }
  };
  walk(page.components, {});
  return states;
}

// Assembly audit facts for a placed page (generic, no rendering).
export function assemblyAudit(page, placed) {
  const W = page.layout?.canvasWidth ?? 0; const H = page.layout?.canvasHeight ?? 0;
  return {
    placed: placed.length,
    outOfCanvas: placed.filter((i) => i.x < 0 || i.y < 0 || i.x + i.w > W + 2 || i.y + i.h > H + 2)
      .map((i) => `${i.node.type}:${i.node.label ?? i.node.id}`),
    zeroSize: placed.filter((i) => i.w <= 0 || i.h <= 0).map((i) => `${i.node.type}:${i.node.label ?? i.node.id}`),
  };
}
