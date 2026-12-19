import { useLayoutEffect, useRef } from 'react';
import { opticalSize, pixels, type Annotation, type Rect, type Size } from '@editor/shared';
import { validBox } from './interaction';

export function annotationText(annotation: Annotation, value: string, size: Size): Annotation {
  const lines = value
    .split('\n')
    .slice(0, 100)
    .map((line) => line.slice(0, 2000));
  const font = (annotation.fontSize ?? 0.025) * size.width;
  const context = document.createElement('canvas').getContext('2d');
  if (context)
    context.font = `${font}px ${getComputedStyle(document.documentElement).getPropertyValue('--annotation-font').trim()}`;
  const width = context
    ? Math.max(...lines.map((line) => context.measureText(line).width))
    : annotation.w * size.width;
  return {
    ...annotation,
    ...validBox({
      ...annotation,
      w: width / size.width,
      h: (font * 1.2 * lines.length) / size.height,
    }),
    lines,
  };
}

export function TextInput({
  annotation,
  size,
  view,
  units,
  type,
  finish,
}: {
  annotation: Annotation;
  size: Size;
  view: Rect;
  units: number;
  type: (value: string) => void;
  finish: (value: string, focus?: boolean) => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLSpanElement>(null);
  const original = annotation.lines?.join('\n') ?? '';
  const r = pixels(annotation, size);
  const font = ((annotation.fontSize ?? 0.025) * size.width) / units;
  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.setSelectionRange(original.length, original.length);
  }, [original]);
  return (
    <label
      className="image-text-input"
      style={{
        left: (r.x - view.x) / units,
        top: (r.y - view.y) / units - font * 0.19,
        fontSize: font,
        fontVariationSettings: opticalSize(font * units),
        color: annotation.color,
      }}
    >
      <span className="image-text-size" ref={mirror} aria-hidden="true">
        {original + '\u00a0'}
      </span>
      <textarea
        ref={input}
        aria-label="Annotation text"
        wrap="off"
        defaultValue={original}
        onInput={(event) => {
          if (mirror.current) mirror.current.textContent = event.currentTarget.value + '\u00a0';
          type(event.currentTarget.value);
        }}
        onBlur={(event) => {
          // Choosing a custom color moves focus, but the text is still being edited.
          if (!document.querySelector('.image-options :popover-open'))
            finish(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (
            event.key === 'Escape' ||
            ((event.ctrlKey || event.metaKey) && event.key === 'Enter')
          ) {
            event.preventDefault();
            finish(event.currentTarget.value, true);
          }
        }}
      />
    </label>
  );
}
