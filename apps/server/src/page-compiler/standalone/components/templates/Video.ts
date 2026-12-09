import {cssImport, defineComponent} from '../define.js';

/** Une `smart_video` -> a video player, or its title when there is no file. */
export const video = defineComponent({
  type: 'video',
  name: 'Video',
  props: {
    src: 'text',
    poster: 'text',
    title: 'text',
    autoPlay: 'boolean',
    loop: 'boolean',
    muted: 'boolean',
    controls: 'boolean',
  },
  alias: {videoSource: 'src', label: 'title'},
  empty: true,
  tsx: cssImport('Video') + `

export type VideoProps = {
  src?: string;
  poster?: string;
  title?: string;
  autoPlay?: boolean;
  loop?: boolean;
  muted?: boolean;
  controls?: boolean;
  className?: string;
};

export default function Video({
  src,
  poster,
  title = 'Video',
  autoPlay = false,
  loop = false,
  muted = false,
  controls = true,
  className,
}: VideoProps) {
  const classes = ['video', className].filter(Boolean).join(' ');
  if (!src) {
    return (
      <div className={classes + ' video--empty'} role="img" aria-label={title} >
        <span>{title}</span>
      </div>
    );
  }
  return (
    <video
      className={classes}
      src={src}
      poster={poster}
      controls={controls}
      autoPlay={autoPlay}
      loop={loop}
      muted={muted}
      playsInline
      aria-label={title}
    />
  );
}
`,
  css: `.video {
  display: block;
  width: 100%;
  border-radius: var(--radius-md);
  background: var(--color-text);
}

.video--empty {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 160px;
  background: var(--color-surface-muted);
  border: 1px dashed var(--color-border);
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}
`,
});
