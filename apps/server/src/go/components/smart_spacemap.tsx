/**
 * Tables or seats placed on a floor plan, positioned by their own x/y fields. A record can also
 * give its own width, height and rotation, and a second label under the name.
 */
export function SmartSpaceMap({ className, visible = true, records = [], labelField = 'Name',
  xField = 'x', yField = 'y', mapBackground, onSelect, widthField, heightField, rotationField,
  subLabelField, mapMode }: {
  className?: string; visible?: boolean;
  records?: Array<Record<string, any>>; labelField?: string; xField?: string; yField?: string;
  mapBackground?: string; onSelect?: (row: Record<string, any>) => void;
  widthField?: string; heightField?: string; rotationField?: string; subLabelField?: string;
  mapMode?: string;
}) {
  if (!visible) return null;
  const editable = String(mapMode ?? '').toLowerCase() === 'edit';
  return (
    <div className={(className ?? '') + ' go-component go-spacemap'}
      style={mapBackground ? { ['--go-map' as string]: mapBackground } : undefined}>
      {records.map((row, index) => {
        const x = Number(row[xField]);
        const y = Number(row[yField]);
        const width = widthField ? Number(row[widthField]) : 0;
        const height = heightField ? Number(row[heightField]) : 0;
        const rotation = rotationField ? Number(row[rotationField]) : 0;
        const subLabel = subLabelField ? String(row[subLabelField] ?? '') : '';
        const style: Record<string, string | number> = {
          left: (Number.isFinite(x) ? Math.max(0, Math.min(100, x)) : 10 + index * 8) + '%',
          top: (Number.isFinite(y) ? Math.max(0, Math.min(100, y)) : 50) + '%',
          width: width > 0 ? width : 44,
          height: height > 0 ? height : 44,
          borderRadius: width > 0 || height > 0 ? 10 : 999,
          flexDirection: 'column'
        };
        if (Number.isFinite(rotation) && rotation !== 0) style.transform = 'translate(-50%, -50%) rotate(' + rotation + 'deg)';
        const label = (
          <>
            <span>{String(row[labelField] ?? '')}</span>
            {subLabel ? <span style={{ fontSize: 10, opacity: .8 }}>{subLabel}</span> : null}
          </>
        );
        return editable ? (
          <button key={String(row.Id ?? index)} type="button" className="go-spacemap-dot"
            style={style} onClick={() => onSelect?.(row)}>{label}</button>
        ) : (
          <span key={String(row.Id ?? index)} className="go-spacemap-dot" style={style}>{label}</span>
        );
      })}
    </div>
  );
}
