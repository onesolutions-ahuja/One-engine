/** The store map: shelves drawn where they were placed, with their racks; racks can be highlighted. */
import { useRef, type PointerEvent } from 'react';
import type { Row } from '../lib/store';
import { num } from '../lib/money';
import { racksOf, shelves, stockView } from '../domain/inventory';
import { Modal } from './kit';
import { useTill } from './hooks';

export const MAP_WIDTH = 1000;
export const MAP_HEIGHT = 600;

type Props = {
  storeId: string;
  /** Rack ids to highlight (stock popup). */
  lit?: Set<string>;
  selected?: string;
  onPick?: (shelf: Row) => void;
  /** Dragging a shelf (designer only). */
  onMove?: (shelf: Row, x: number, y: number) => void;
  scale?: number;
};

export function StoreMap({ storeId, lit, selected, onPick, onMove, scale = 1 }: Props) {
  const ctx = useTill();
  const drag = useRef<{ shelf: Row; dx: number; dy: number; x: number; y: number; moved: boolean } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const point = (event: PointerEvent) => {
    const rect = box.current!.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / (rect.width / MAP_WIDTH), y: (event.clientY - rect.top) / (rect.height / MAP_HEIGHT) };
  };
  const down = (shelf: Row) => (event: PointerEvent) => {
    if (!onMove) return;
    const at = point(event);
    drag.current = { shelf, dx: at.x - num(shelf.MapX), dy: at.y - num(shelf.MapY), x: num(shelf.MapX), y: num(shelf.MapY), moved: false };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent) => {
    const current = drag.current;
    if (!current) return;
    const at = point(event);
    const width = num(current.shelf.MapWidth) || 160, height = num(current.shelf.MapHeight) || 60;
    current.x = Math.max(0, Math.min(MAP_WIDTH - width, at.x - current.dx));
    current.y = Math.max(0, Math.min(MAP_HEIGHT - height, at.y - current.dy));
    current.moved = true;
    const element = event.currentTarget as HTMLElement;
    element.style.left = current.x + 'px';
    element.style.top = current.y + 'px';
  };
  const up = () => {
    const current = drag.current;
    drag.current = null;
    if (current?.moved) onMove?.(current.shelf, current.x, current.y);
  };
  return (
    <div className="store-map-frame" style={{ width: MAP_WIDTH * scale, height: MAP_HEIGHT * scale }}>
      <div ref={box} className="store-map" style={{ width: MAP_WIDTH, height: MAP_HEIGHT, transform: `scale(${scale})` }}>
        {shelves(ctx, storeId).map(shelf => {
          const list = racksOf(ctx, shelf.Id);
          const hit = list.some(rack => lit?.has(rack.Id));
          return (
            <div key={shelf.Id} className={'map-shelf' + (selected === shelf.Id ? ' selected' : '') + (hit ? ' lit' : '')}
              style={{ left: num(shelf.MapX), top: num(shelf.MapY), width: num(shelf.MapWidth) || 160, height: num(shelf.MapHeight) || 60 }}
              onPointerDown={down(shelf)} onPointerMove={move} onPointerUp={up}
              onClick={() => { if (!drag.current) onPick?.(shelf); }}>
              <strong>{String(shelf.Name)}</strong>
              <span className="map-racks">
                {list.map(rack => <span key={rack.Id} className={lit?.has(rack.Id) ? 'map-rack lit' : 'map-rack'}>{String(rack.Code ?? '').split('-').pop()}</span>)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** "Show stock" for one product: total, Main, each rack, and the map with those racks lit. */
export function StockPopup({ product, storeId, onClose }: { product: Row; storeId: string; onClose: () => void }) {
  const ctx = useTill();
  const view = stockView(ctx, storeId, product.Id);
  const lit = new Set(view.racks.map(row => row.rack.Id));
  return (
    <Modal title={'Stock · ' + String(product.Name ?? '')} onClose={onClose}>
      <div className="stock-figures">
        <span>Total <strong>{view.total}</strong></span>
        <span>Main <strong>{view.main}</strong></span>
        <span>On shelves <strong>{view.total - view.main}</strong></span>
      </div>
      <ul className="list">
        {view.racks.map(row => <li key={row.rack.Id} className="row-buttons" style={{ justifyContent: 'space-between', margin: 0 }}>
          <span>Shelf {row.shelf} · Rack {String(row.rack.Code)}</span><strong>{row.qty}</strong>
        </li>)}
        {!view.racks.length && <li className="muted">Not on any shelf.</li>}
      </ul>
      {shelves(ctx, storeId).length > 0 && <StoreMap storeId={storeId} lit={lit} scale={0.6} />}
    </Modal>
  );
}
