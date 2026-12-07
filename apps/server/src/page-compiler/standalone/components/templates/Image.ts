import {cssImport, defineComponent, siblingImport} from '../define.js';

/**
 * Une `smart_image` -> one picture, or a grid of pictures from a collection.
 *
 * The saved image carries a header, a supporting line, a badge, a footer and
 * an optional upload button; a collection shows a grid instead of one picture.
 * The picture itself takes its fill, border, radius, shadow and size from
 * saved looks are CSS for this instance.
 */
export const image = defineComponent({
  type: 'image',
  name: 'Image',
  props: {
    src: 'text',
    alt: 'text',
    images: 'options',
    selectedIndex: 'number',
    fit: 'text',
    radius: 'text',
    title: 'text',
    supporting: 'text',
    badge: 'text',
    footer: 'text',
    empty: 'text',
    uploadLabel: 'text',
    onSelect: 'handler',
    onUpload: 'handler',
    className: 'text',
  },
  alias: {imageSource: 'src', label: 'alt'},
  empty: true,
  tsx: cssImport('Image') + siblingImport('AssetImage') + `

export type ImageItem = {src: string; alt?: string};

export type ImageProps = {
  src?: string;
  alt?: string;
  /** The pictures of a collection; when present they are drawn as a grid. */
  images?: readonly ImageItem[];
  selectedIndex?: number;
  fit?: 'cover' | 'contain';
  radius?: 'none' | 'sm' | 'md' | 'lg' | 'pill';
  title?: string;
  supporting?: string;
  badge?: string;
  footer?: string;
  empty?: string;
  /** The word on the upload button; the button only draws when it is given. */
  uploadLabel?: string;
  onSelect?: (index: number) => void;
  onUpload?: () => void;
  className?: string;
};

export default function Image({
  src,
  alt = '',
  images = [],
  selectedIndex,
  fit = 'cover',
  radius = 'md',
  title,
  supporting,
  badge,
  footer,
  empty = 'No image',
  uploadLabel,
  onSelect,
  onUpload,
  className,
}: ImageProps) {
  const classes = ['image', 'image--' + fit, 'image--radius-' + radius, className].filter(Boolean).join(' ');
  const picture = (source: string, label: string, index?: number) => (
    <AssetImage
      key={index ?? source}
      className={index === undefined ? classes : 'image image--' + fit + ' image--radius-' + radius + (selectedIndex === index ? ' is-selected' : '')}
      src={source}
      alt={label}
      onClick={index === undefined || !onSelect ? undefined : () => onSelect(index)}
    />
  );
  return (
    <section className={['image-block', className].filter(Boolean).join(' ')} >
      {title ? <header className="image-block__header" >
        <span>{title}</span>
        {badge ? <span className="image-block__badge" >{badge}</span> : null}
      </header> : null}
      {supporting ? <p className="image-block__supporting" >{supporting}</p> : null}
      {images.length > 0 ? (
        <div className="image-block__grid">
          {images.map((item, index) => picture(item.src, item.alt ?? '', index))}
        </div>
      ) : src ? (
        picture(src, alt)
      ) : (
        <div className={classes + ' image--empty'} role="img" aria-label={alt || empty} />
      )}
      {uploadLabel ? (
        <button type="button" className="image-block__upload"  onClick={onUpload}>
          {uploadLabel}
        </button>
      ) : null}
      {footer ? <footer className="image-block__footer" >{footer}</footer> : null}
    </section>
  );
}
`,
  css: `.image-block {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
}

.image-block__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-bold);
}

.image-block__badge {
  padding: 2px var(--space-2);
  border-radius: var(--radius-pill);
  background: var(--color-brand-soft);
  color: var(--color-brand);
  font-size: var(--font-size-xs);
}

.image-block__supporting {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.image-block__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
}

.image-block__upload {
  align-self: flex-start;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  padding: var(--space-1) var(--space-3);
  color: var(--color-text);
  font-size: var(--font-size-sm);
  cursor: pointer;
}

.image-block__footer {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
}

.image {
  display: block;
  max-width: 100%;
  height: auto;
  object-fit: cover;
  background: var(--color-surface-muted);
}

.image--cover {
  object-fit: cover;
}

.image--contain {
  object-fit: contain;
}

.image--empty {
  min-height: 64px;
  background: var(--color-surface-muted);
  border: 1px dashed var(--color-border);
}

.image--radius-none {
  border-radius: 0;
}

.image--radius-sm {
  border-radius: var(--radius-sm);
}

.image--radius-md {
  border-radius: var(--radius-md);
}

.image--radius-lg {
  border-radius: var(--radius-lg);
}

.image--radius-pill {
  border-radius: var(--radius-pill);
}

.image.is-selected {
  outline: 2px solid var(--color-brand);
  outline-offset: 2px;
}
`,
});
