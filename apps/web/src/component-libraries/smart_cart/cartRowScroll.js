/**
 * Where the cart rows should scroll so the selected row shows in full and the
 * top row is never cut in half.
 *
 * rows: [{top,height}] in the rows box's own scroll coordinates, in order.
 * Returns the new scrollTop, or null when the selected row is already in view.
 * Works for rows of any height (notes, discounts, the taller selected row).
 */
export function cartRowScrollTarget({rows,selected,scrollTop,viewHeight}){
 const row=rows?.[selected];
 if(!row)return null;
 const bottom=row.top+row.height;
 if(bottom>scrollTop+viewHeight){
  // Lowest scroll that shows the whole selected row...
  const lowest=bottom-viewHeight;
  // ...moved on to the next row start, so the top row shows whole.
  const start=rows.find(r=>r.top>=lowest-0.5);
  // A selected row taller than the box shows from its own top.
  return start?Math.min(start.top,row.top):row.top;
 }
 if(row.top<scrollTop)return row.top;
 return null;
}
