import { useEffect, useState } from 'react';
import type { RichEditor } from '../editor/editor';

type Heading = { pos: number; text: string; level: number };
function data(editor: RichEditor) {
  const doc = editor.view.state.doc;
  const text = doc.textBetween(0, doc.content.size, ' ').trim();
  const headings: Heading[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'heading' && node.attrs.level <= 3)
      headings.push({ pos, text: node.textContent || 'Untitled section', level: node.attrs.level });
  });
  return { headings, words: text ? text.split(/\s+/).length : 0 };
}
export function Outline({ editor }: { editor: RichEditor }) {
  const [stats, setStats] = useState(() => data(editor));
  const [current, setCurrent] = useState<number>();
  useEffect(() => {
    let doc = editor.view.state.doc;
    setStats(data(editor));
    let timer: ReturnType<typeof setTimeout>;
    const unsubscribe = editor.subscribe(() => {
      if (doc === editor.view.state.doc) return;
      doc = editor.view.state.doc;
      clearTimeout(timer);
      timer = setTimeout(() => setStats(data(editor)), 200);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [editor]);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const edge = document.querySelector('.format-toolbar')?.getBoundingClientRect().bottom ?? 0;
      let current = stats.headings[0]?.pos;
      for (const heading of stats.headings) {
        const element = editor.view.nodeDOM(heading.pos);
        if (!(element instanceof HTMLElement)) continue;
        if (element.getBoundingClientRect().top > edge + 28) break;
        current = heading.pos;
      }
      setCurrent(current);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    schedule();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [editor, stats]);
  if (!stats.headings.length) return null;
  return (
    <aside className="outline" aria-label="Document outline">
      <h2>On this page</h2>
      {stats.headings.map((heading) => (
        <button
          key={heading.pos}
          type="button"
          aria-current={current === heading.pos ? 'location' : undefined}
          style={{
            paddingInlineStart: `calc(var(--space-3) * ${heading.level - 1} + var(--space-2))`,
          }}
          onClick={() => {
            const element = editor.view.nodeDOM(heading.pos);
            if (element instanceof HTMLElement)
              element.scrollIntoView({
                block: 'start',
                behavior: matchMedia('(prefers-reduced-motion: reduce)').matches
                  ? 'instant'
                  : 'smooth',
              });
          }}
        >
          {heading.text}
        </button>
      ))}
      <p className="muted">
        {stats.words.toLocaleString()} words · {Math.max(1, Math.ceil(stats.words / 220))} min read
      </p>
    </aside>
  );
}
