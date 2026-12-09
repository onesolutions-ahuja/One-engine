import type { ReactNode } from 'react';

/** A box that holds other components. It only clips and shows its children. */
export function SmartContainer({ className, visible = true, children }: {
  className?: string; visible?: boolean; children?: ReactNode;
}) {
  if (!visible) return null;
  return <div className={(className ?? '') + ' go-component go-container'}>{children}</div>;
}
