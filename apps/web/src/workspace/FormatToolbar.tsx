import { useRef } from 'react';
import type { RichEditor } from '../editor/editor';
import { Icon } from '../icons';
import { IconButton, shortcut, toolbarKeys } from '../ui/Button';
import { Menu } from '../ui/Menu';
import { TablePicker } from './TablePicker';
import { useEditor } from './useEditor';

const blocks = [
  { id: 'paragraph', label: 'Normal text', key: '0' },
  ...Array.from({ length: 6 }, (_, index) => ({
    id: `h${index + 1}`,
    label: `Heading ${index + 1}`,
    key: String(index + 1),
  })),
  { id: 'code_block', label: 'Code block', key: 'C' },
];
export function FormatToolbar({ editor, onLink }: { editor: RichEditor; onLink: () => void }) {
  useEditor(editor);
  const upload = useRef<HTMLInputElement>(null);
  const block = editor.block();
  return (
    <div className="format-toolbar">
      <div
        className="format-tools"
        role="toolbar"
        aria-label="Text formatting"
        onKeyDown={toolbarKeys}
        onMouseDown={(event) => event.preventDefault()}
      >
        <Menu
          label="Text style"
          triggerClass="button quiet text-style"
          trigger={
            <>
              {blocks.find((item) => item.id === block)?.label ?? 'Normal text'}{' '}
              <Icon name="down" size={14} />
            </>
          }
          items={blocks.map(({ id, label, key }) => ({
            label,
            hint: shortcut(`Mod+Alt+${key}`),
            checked: id === block,
            className: /^h[1-3]$/.test(id) ? `style-${id}` : undefined,
            onSelect: () => editor.format(id),
          }))}
        />
        <div className="tool-group">
          <IconButton
            label="Bold"
            keys="Mod+B"
            pressed={editor.activeMark('strong')}
            onClick={() => editor.format('strong')}
          >
            <b>B</b>
          </IconButton>
          <IconButton
            label="Italic"
            keys="Mod+I"
            pressed={editor.activeMark('em')}
            onClick={() => editor.format('em')}
          >
            <i>I</i>
          </IconButton>
          <IconButton
            label="Strikethrough"
            icon="strike"
            keys="Mod+Shift+X"
            pressed={editor.activeMark('strikethrough')}
            onClick={() => editor.format('strikethrough')}
          />
          <IconButton
            label="Inline code"
            icon="code"
            keys="Mod+E"
            pressed={editor.activeMark('code')}
            onClick={() => editor.format('code')}
          />
          <IconButton
            label="Insert link"
            icon="link"
            keys="Mod+K"
            pressed={editor.activeMark('link')}
            onClick={onLink}
          />
        </div>
        <div className="tool-group">
          {[
            ['bullet_list', 'Bullet list', 'list', 'Mod+Shift+8'],
            ['ordered_list', 'Numbered list', 'ordered', 'Mod+Shift+7'],
            ['blockquote', 'Blockquote', 'quote', 'Mod+Shift+9'],
          ].map(([name, label, icon, keys]) => (
            <IconButton
              key={name}
              label={label}
              icon={icon}
              keys={keys}
              pressed={!!editor.ancestor(name)}
              onClick={() => editor.format(name)}
            />
          ))}
        </div>
        <div className="tool-group">
          <IconButton label="Insert image" icon="image" onClick={() => upload.current?.click()} />
          <TablePicker onPick={(rows, columns) => editor.insertTable(rows, columns)} />
          <IconButton label="Divider" icon="divider" onClick={() => editor.divider()} />
        </div>
        <div className="tool-group history-tools">
          <IconButton
            label="Undo document edit"
            icon="undo"
            keys="Mod+Z"
            disabled={!editor.canUndo}
            onClick={() => editor.format('undo')}
          />
          <IconButton
            label="Redo document edit"
            icon="redo"
            keys="Mod+Shift+Z"
            disabled={!editor.canRedo}
            onClick={() => editor.format('redo')}
            tooltip="end"
          />
        </div>
      </div>
      <input
        hidden
        ref={upload}
        type="file"
        multiple
        aria-label="Upload images"
        accept="image/png,image/jpeg,image/webp,image/avif,image/gif,image/tiff"
        onChange={(event) => {
          editor.insertFiles(Array.from(event.target.files ?? []));
          event.target.value = '';
        }}
      />
    </div>
  );
}
