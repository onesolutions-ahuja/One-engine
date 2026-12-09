import {cssImport, defineComponent} from '../define.js';

/** Une `smart_qr` -> an SVG code drawn from the value, or the picture of a real code. */
export const qrCode = defineComponent({
  type: 'qr',
  name: 'QrCode',
  props: {
    value: 'text',
    src: 'text',
    size: 'number',
    label: 'text',
  },
  alias: {qrValue: 'value', imageSource: 'src', textSource: 'value', caption: 'label'},
  empty: true,
  tsx: cssImport('QrCode') + `

/** A stable block pattern for a value: the same value always draws the same code. */
function blocks(value: string, size: number): boolean[] {
  let seed = 7;
  for (let index = 0; index < value.length; index++) seed = (seed * 31 + value.charCodeAt(index)) % 1000003;
  const cells: boolean[] = [];
  for (let index = 0; index < size * size; index++) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    cells.push((seed >> 8) % 100 < 46);
  }
  return cells;
}

export type QrCodeProps = {
  /** The text the code stands for. */
  value?: string;
  /** A picture of a real code; when given it is shown instead of the drawn pattern. */
  src?: string;
  /** The grid size of the drawn pattern. */
  size?: number;
  label?: string;
  className?: string;
};

export default function QrCode({value = '', src, size = 21, label, className,}: QrCodeProps) {
  const classes = ['qr-code', className].filter(Boolean).join(' ');
  if (src) return <img className={classes} src={src} alt={label ?? 'Code'} />;
  const cells = blocks(value, size);
  return (
    <svg
      className={classes}
      viewBox={'0 0 ' + size + ' ' + size}
      role="img"
      aria-label={label ?? value}
      shapeRendering="crispEdges"
     >
      <rect width={size} height={size} fill="var(--color-surface)" />
      {cells.map((on, index) =>
        on ? (
          <rect
            key={index}
            x={index % size}
            y={Math.floor(index / size)}
            width="1"
            height="1"
            fill="var(--color-text)"
          />
        ) : null
      )}
    </svg>
  );
}
`,
  css: `.qr-code {
  width: 160px;
  height: 160px;
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}
`,
});
