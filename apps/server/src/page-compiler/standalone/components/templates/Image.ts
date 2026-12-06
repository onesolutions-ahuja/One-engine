import {defineComponent} from '../define.js';

/** Une `smart_image` -> <img>, or a quiet placeholder when there is no picture. */
export const image = defineComponent({
  type: 'image',
  name: 'Image',
  props: {
    src: 'text',
    alt: 'text',
    fit: 'text',
    radius: 'text',
  },
  alias: {imageSource: 'src', label: 'alt'},
  empty: true,
  tsx: `import './Image.css';

export type ImageProps = {
  src?: string;
  alt?: string;
  fit?: 'cover' | 'contain';
  radius?: 'none' | 'sm' | 'md' | 'lg' | 'pill';
  className?: string;
};

export default function Image({src, alt = '', fit = 'cover', radius = 'md', className}: ImageProps) {
  const classes = ['image', 'image--' + fit, 'image--radius-' + radius, className].filter(Boolean).join(' ');
  if (!src) {
    return <div className={classes + ' image--empty'} role="img" aria-label={alt} />;
  }
  return <img className={classes} src={src} alt={alt} />;
}
`,
  css: `.image {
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
`,
});
