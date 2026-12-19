import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { safeLink } from '@editor/shared';
import type { RichEditor } from '../editor/editor';
import { IconButton, toolbarKeys } from '../ui/Button';
import { notify } from '../ui/Toast';
import { report } from './useDocuments';
import { useEditor } from './useEditor';

const tableActions = [
  ['row', 'Add row'],
  ['column', 'Add column'],
  ['deleteRow', 'Delete row'],
  ['deleteColumn', 'Delete column'],
  ['deleteTable', 'Delete table'],
];
const languages = [
  'bash',
  'json',
  'javascript',
  'typescript',
  'python',
  'sql',
  'yaml',
  'html',
  'css',
  'http',
];
function Language({ editor, pos, value }: { editor: RichEditor; pos: number; value: string }) {
  const list = useId();
  return (
    <>
      <label className="context-language">
        Language
        <input
          className="input"
          aria-label="Language"
          list={list}
          defaultValue={value}
          maxLength={40}
          onBlur={(event) =>
            editor.setLanguage(pos, event.currentTarget.value.trim().replace(/[^\w+.#-]/g, ''))
          }
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              editor.focus();
            }
          }}
        />
      </label>
      <datalist id={list}>
        {languages.map((language) => (
          <option key={language} value={language} />
        ))}
      </datalist>
    </>
  );
}
type Position = {
  top: number;
  left: number;
  height: number;
  target: HTMLElement;
  kind: 'table' | 'code' | 'link';
};

export function ContextBar({ editor, onLink }: { editor: RichEditor; onLink: () => void }) {
  useEditor(editor);
  const revision = editor.version();
  const wrap = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<Position>();
  const [focus, setFocus] = useState(false);
  const view = editor.view;
  useEffect(() => {
    const update = () =>
      setFocus(view.hasFocus() || !!wrap.current?.contains(document.activeElement));
    const blur = () => queueMicrotask(update);
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', blur);
    update();
    return () => {
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', blur);
    };
  }, [view]);
  useLayoutEffect(() => {
    const { $from, $to } = view.state.selection;
    if (!focus || !$from.sameParent($to) || document.activeElement?.closest('.document-image')) {
      setPosition(undefined);
      return;
    }
    const table = editor.ancestor('table');
    const code = editor.ancestor('code_block');
    const href = editor.linkInfo().href;
    const block = table ?? code;
    const kind = table ? 'table' : code ? 'code' : 'link';
    const dom = view.domAtPos($from.pos).node;
    const target = block
      ? view.nodeDOM(block.pos)
      : href && (dom instanceof Element ? dom : dom.parentElement)?.closest('a');
    if (!(target instanceof HTMLElement)) {
      setPosition(undefined);
      return;
    }
    const measure = () => {
      const rect = target.getBoundingClientRect();
      const host = view.dom.parentElement!.parentElement!.getBoundingClientRect();
      const next: Position = {
        top: (kind === 'link' ? rect.bottom + 4 : rect.top - 38) - host.top,
        left: rect.left - host.left,
        height: kind === 'link' ? 38 : rect.height + 38,
        target,
        kind,
      };
      setPosition((previous) =>
        previous?.target === target &&
        previous.top === next.top &&
        previous.left === next.left &&
        previous.height === next.height
          ? previous
          : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    observer.observe(view.dom);
    return () => observer.disconnect();
  }, [editor, view, revision, focus]);
  if (!position) return null;
  const code = editor.ancestor('code_block');
  const href = editor.linkInfo().href;
  return (
    <div
      className="context-position"
      ref={wrap}
      style={{ top: position.top, left: position.left, height: position.height }}
    >
      <div
        className="context-bar"
        role="toolbar"
        aria-label={`${position.kind === 'code' ? 'Code block' : position.kind === 'table' ? 'Table' : 'Link'} actions`}
        onKeyDown={toolbarKeys}
        onMouseDown={(event) => {
          if ((event.target as Element).closest('button')) event.preventDefault();
        }}
      >
        {position.kind === 'table' &&
          tableActions.map(([id, label]) => (
            <button className="button quiet small" key={id} onClick={() => editor.table(id)}>
              {label}
            </button>
          ))}
        {position.kind === 'code' && code && (
          <>
            <Language
              key={code.pos}
              editor={editor}
              pos={code.pos}
              value={code.node.attrs.params ?? ''}
            />
            <IconButton
              label="Copy code"
              icon="copy"
              onClick={() => {
                void navigator.clipboard
                  .writeText(code.node.textContent)
                  .then(() => notify('Code copied'))
                  .catch(report);
              }}
            />
          </>
        )}
        {position.kind === 'link' && safeLink(href) && (
          <>
            <span className="context-url" title={href}>
              {href}
            </span>
            <a className="button quiet small" href={href} target="_blank" rel="noopener noreferrer">
              Open link
            </a>
            <IconButton label="Edit link" icon="pencil" onClick={onLink} />
            <IconButton label="Remove link" icon="unlink" onClick={() => editor.link('', '')} />
          </>
        )}
      </div>
    </div>
  );
}
