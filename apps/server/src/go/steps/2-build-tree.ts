import type { GoIssue, GoNode, GoPage } from '../types.js';
import { issue } from '../types.js';

/**
 * Step 2: the flat component list becomes a tree.
 * A component belongs to the component named by properties.layoutParentId; no parent (or a
 * parent that is not on this page) means it sits on the canvas itself.
 */
export function buildTree(page: GoPage, issues: GoIssue[] = []): GoNode[] {
  const nodes = new Map<string, GoNode>();
  for (const component of page.components)
    nodes.set(component.id, { ...component, children: [] });
  const roots: GoNode[] = [];
  for (const component of page.components) {
    const node = nodes.get(component.id)!;
    const parentId = typeof component.properties.layoutParentId === 'string'
      ? component.properties.layoutParentId.trim() : '';
    if (!parentId) { roots.push(node); continue; }
    if (parentId === component.id) {
      issues.push(issue('tree.self-parent', page.key, component.id + ' is its own parent: placed on the canvas.'));
      roots.push(node);
      continue;
    }
    const parent = nodes.get(parentId);
    if (!parent) {
      issues.push(issue('tree.parent', page.key,
        component.label + ' (' + component.id + ') points at a parent that is not on this page: placed on the canvas.'));
      roots.push(node);
      continue;
    }
    parent.children.push(node);
  }
  // A page can never be its own container: a cycle would render forever.
  const safe: GoNode[] = [];
  const walking = new Set<GoNode>();
  const visit = (node: GoNode): void => {
    if (walking.has(node)) return;
    walking.add(node);
    node.children = node.children.filter(child => !walking.has(child));
    safe.push(node);
    node.children.forEach(visit);
  };
  roots.forEach(visit);
  return roots;
}

/** Every component of the page, tree or not, in design order. */
export function flatten(nodes: readonly GoNode[]): GoNode[] {
  const out: GoNode[] = [];
  const visit = (node: GoNode): void => { out.push(node); node.children.forEach(visit); };
  nodes.forEach(visit);
  return out;
}

/** A tree node's depth first of its siblings (used for readable TSX). */
export function sortByPosition(nodes: GoNode[]): GoNode[] {
  return [...nodes].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
}
