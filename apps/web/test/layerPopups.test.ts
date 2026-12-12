import test from 'node:test';
import assert from 'node:assert/strict';
import {arrangeLayerPopups, isLayerPopup, layerPopupInDesign, layerPopupsOf, newLayerPopup, nextLayerPopupName} from '../src/core/builders/PageBuilder/layerPopups.ts';

const box = (id: string, parent: string | null, x: number, y: number, width: number, height: number, extra: Record<string, unknown> = {}) =>
  ({id, type: 'Custom:smart_container', label: id, visible: true,
    properties: {navigatorName: id, ...(parent ? {layoutParentId: parent} : {}), ...extra}, position: {x, y, width, height}}) as any;
const tabs = [box('Pages', null, 0, 0, 1920, 1080, {}), box('Till', 'Pages', 0, 0, 1920, 1080), box('Refund', 'Pages', 0, 0, 1920, 1080)];
tabs[0].type = 'Custom:smart_multipage';
const ids = (list: any[]) => list.map(item => item.id).join(',');

test('New popup is a white box in the middle of its tab, hidden until shown', () => {
  const popup = newLayerPopup(tabs[1], 'Popup1', 'p1');
  assert.equal(isLayerPopup(popup), true);
  assert.equal(popup.properties.layoutParentId, 'Till');
  assert.equal(popup.properties.visibleFormula, '=FALSE');
  assert.deepEqual(popup.position, {x: 720, y: 360, width: 480, height: 360});
});

test('Popup names are Popup1, Popup2… never used twice on the page', () => {
  const page = [...tabs, newLayerPopup(tabs[1], 'Popup1', 'p1')];
  assert.equal(nextLayerPopupName(page), 'Popup2');
  assert.equal(nextLayerPopupName(tabs, ['popup1', 'Popup2']), 'Popup3');
});

test('Each tab lists only its own popups; the popup being designed follows the selection', () => {
  const page = [...tabs, newLayerPopup(tabs[1], 'Popup1', 'p1'), box('Btn', 'p1', 10, 10, 100, 40),
    newLayerPopup(tabs[2], 'Popup2', 'p2'), box('Grid', 'Till', 0, 0, 800, 600)];
  assert.equal(ids(layerPopupsOf(page, 'Till')), 'p1');
  assert.equal(ids(layerPopupsOf(page, 'Refund')), 'p2');
  assert.equal(layerPopupInDesign(page, 'Btn')?.id, 'p1');
  assert.equal(layerPopupInDesign(page, 'p2')?.id, 'p2');
  assert.equal(layerPopupInDesign(page, 'Grid'), undefined);
});

test('A resized popup stays in the middle of its tab', () => {
  const popup = {...newLayerPopup(tabs[1], 'Popup1', 'p1'), position: {x: 0, y: 0, width: 640, height: 624}};
  const [, , , centred] = arrangeLayerPopups([...tabs, popup]);
  assert.deepEqual(centred.position, {x: 640, y: 228, width: 640, height: 624});
});

test('A popup stays above components added to its tab later', () => {
  const page = [...tabs, newLayerPopup(tabs[1], 'Popup1', 'p1'), box('Later', 'Till', 0, 0, 100, 100), box('Other', 'Refund', 0, 0, 10, 10)];
  assert.equal(ids(arrangeLayerPopups(page)), 'Pages,Till,Refund,Later,p1,Other');
  const settled = arrangeLayerPopups(page);
  assert.equal(arrangeLayerPopups(settled), settled, 'nothing to change returns the same list');
});
