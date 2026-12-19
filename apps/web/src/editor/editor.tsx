import { createRoot, type Root } from 'react-dom/client';
import { Fragment, Slice, type Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState, Plugin, PluginKey, NodeSelection, type Command } from 'prosemirror-state';
import { EditorView, Decoration, DecorationSet, type NodeView } from 'prosemirror-view';
import {
  baseKeymap,
  chainCommands,
  exitCode,
  setBlockType,
  toggleMark,
  wrapIn,
} from 'prosemirror-commands';
import { history, undo, redo } from 'prosemirror-history';
import {
  inputRules,
  InputRule,
  textblockTypeInputRule,
  wrappingInputRule,
  undoInputRule,
} from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import { splitListItem, liftListItem, sinkListItem, wrapInList } from 'prosemirror-schema-list';
import {
  addColumnAfter,
  addRowAfter,
  deleteColumn,
  deleteRow,
  deleteTable,
  goToNextCell,
  tableEditing,
} from 'prosemirror-tables';
import { dropCursor } from 'prosemirror-dropcursor';
import { gapCursor } from 'prosemirror-gapcursor';
import { safeLink, type Asset, type Edits } from '@editor/shared';
import { api, json, message } from '../api';
import { cacheImage } from '../persistence';
import { schema, parseMarkdown, serializeMarkdown } from './markdown';
import { Screenshot } from './Screenshot';

const placeholders = new PluginKey<DecorationSet>('uploads');
const uploadPlugin = new Plugin<DecorationSet>({
  key: placeholders,
  state: {
    init: () => DecorationSet.empty,
    apply(tr, previous) {
      let decorations = previous.map(tr.mapping, tr.doc);
      const action = tr.getMeta(placeholders);
      if (action?.add) {
        const element = document.createElement('span');
        element.className = 'upload-placeholder';
        element.textContent = 'Uploading image…';
        element.contentEditable = 'false';
        decorations = decorations.add(tr.doc, [
          Decoration.widget(action.pos, element, { id: action.add, side: -1 }),
        ]);
      }
      if (action?.remove)
        decorations = decorations.remove(
          decorations.find(undefined, undefined, (spec) => spec.id === action.remove),
        );
      return decorations;
    },
  },
  props: { decorations: (state) => placeholders.getState(state) },
});

function rules() {
  const mark = (pattern: RegExp, name: string) =>
    new InputRule(pattern, (state, match, start, end) => {
      return state.tr
        .replaceWith(
          start,
          end,
          schema.text(
            match[1],
            schema.marks[name].create().addToSet(state.selection.$from.marks()),
          ),
        )
        .removeStoredMark(schema.marks[name]);
    });
  return inputRules({
    rules: [
      textblockTypeInputRule(/^(#{1,6})\s$/, schema.nodes.heading, (match) => ({
        level: match[1].length,
      })),
      wrappingInputRule(/^\s*>\s$/, schema.nodes.blockquote),
      wrappingInputRule(/^\s*([-+*])\s$/, schema.nodes.bullet_list),
      wrappingInputRule(
        /^(\d+)\.\s$/,
        schema.nodes.ordered_list,
        (match) => ({ order: Number(match[1]) }),
        (match, node) => node.childCount + node.attrs.order === Number(match[1]),
      ),
      textblockTypeInputRule(/^```([\w+-]*)\s$/, schema.nodes.code_block, (match) => ({
        params: match[1],
      })),
      new InputRule(/^---$/, (state, _match, start, end) =>
        state.tr.replaceWith(start - 1, end, schema.nodes.horizontal_rule.create()),
      ),
      mark(/\*\*([^*]+)\*\*$/, 'strong'),
      mark(/(?<!\*)\*([^*]+)\*$/, 'em'),
      mark(/`([^`]+)`$/, 'code'),
      mark(/~~([^~]+)~~$/, 'strikethrough'),
      new InputRule(/\[([^\]]+)\]\(([^\s)]+)\)$/, (state, match, start, end) => {
        if (!safeLink(match[2])) return null;
        return state.tr.replaceWith(
          start,
          end,
          schema.text(match[1], [schema.marks.link.create({ href: match[2] })]),
        );
      }),
    ],
  });
}

class ImageNode implements NodeView {
  readonly dom = document.createElement('figure');
  private root: Root;
  constructor(
    private node: ProseMirrorNode,
    private readonly view: EditorView,
    private readonly position: () => number | undefined,
    private readonly owner: RichEditor,
  ) {
    this.dom.className = 'document-image';
    this.dom.contentEditable = 'false';
    this.root = createRoot(this.dom);
    this.render();
  }
  private render() {
    this.root.render(
      <Screenshot
        assetId={this.node.attrs.assetId}
        alt={this.node.attrs.alt}
        readOnly={this.owner.options.readOnly}
        versionEdits={this.owner.options.versionEdits?.[this.node.attrs.assetId]}
        onChange={() => this.owner.options.onImageChange?.()}
        onExit={() => this.view.focus()}
        onDelete={() => {
          const pos = this.position();
          if (pos !== undefined)
            this.view.dispatch(this.view.state.tr.delete(pos, pos + this.node.nodeSize));
        }}
        onClone={(asset) => {
          const pos = this.position();
          if (pos !== undefined)
            this.view.dispatch(
              this.view.state.tr.setNodeMarkup(pos, undefined, {
                ...this.node.attrs,
                assetId: asset.id,
              }),
            );
        }}
      />,
    );
  }
  update(node: ProseMirrorNode) {
    if (node.type !== this.node.type) return false;
    if (node.attrs.assetId !== this.node.attrs.assetId || node.attrs.alt !== this.node.attrs.alt) {
      this.node = node;
      this.render();
    }
    return true;
  }
  stopEvent(event: Event) {
    return event.type !== 'dragstart';
  }
  ignoreMutation() {
    return true;
  }
  destroy() {
    const root = this.root;
    queueMicrotask(() => root.unmount());
  }
}

export type EditorOptions = {
  markdown: string;
  readOnly?: boolean;
  versionEdits?: Record<string, Edits>;
  onChange: () => void;
  onSelection?: () => void;
  onImageChange?: () => void;
  onError: (message: string) => void;
  onLink?: () => void;
};
export class RichEditor {
  readonly view: EditorView;
  private destroyed = false;
  constructor(
    element: HTMLElement,
    readonly options: EditorOptions,
  ) {
    const keys: Record<string, Command> = {
      'Mod-b': toggleMark(schema.marks.strong),
      'Mod-i': toggleMark(schema.marks.em),
      'Mod-`': toggleMark(schema.marks.code),
      'Mod-k': () => {
        options.onLink?.();
        return true;
      },
      'Mod-z': undo,
      'Mod-Shift-z': redo,
      'Mod-y': redo,
      'Mod-Enter': exitCode,
      Backspace: undoInputRule,
      Enter: chainCommands((state, dispatch) => {
        const { $from, empty } = state.selection;
        const match =
          empty &&
          $from.parent.type === schema.nodes.paragraph &&
          $from.parent.textContent.match(/^```([\w+-]*)$/);
        if (!match) return false;
        if (dispatch)
          dispatch(
            state.tr
              .delete($from.start(), $from.end())
              .setBlockType($from.before(), $from.before(), schema.nodes.code_block, {
                params: match[1],
              }),
          );
        return true;
      }, splitListItem(schema.nodes.list_item)),
      Tab: chainCommands(goToNextCell(1), sinkListItem(schema.nodes.list_item)),
      'Shift-Tab': chainCommands(goToNextCell(-1), liftListItem(schema.nodes.list_item)),
    };
    let initial = parseMarkdown(options.markdown);
    if (!options.readOnly && initial.lastChild && !initial.lastChild.isTextblock)
      initial = initial.copy(
        initial.content.append(Fragment.from(schema.nodes.paragraph.create())),
      );
    this.view = new EditorView(element, {
      state: EditorState.create({
        doc: initial,
        plugins: [
          uploadPlugin,
          rules(),
          keymap(keys),
          keymap(baseKeymap),
          history(),
          dropCursor(),
          gapCursor(),
          tableEditing(),
          new Plugin({
            appendTransaction: (transactions, _old, state) =>
              !options.readOnly &&
              transactions.some((tr) => tr.docChanged) &&
              state.doc.lastChild &&
              !state.doc.lastChild.isTextblock
                ? state.tr
                    .insert(state.doc.content.size, schema.nodes.paragraph.create())
                    .setMeta('addToHistory', false)
                : null,
          }),
        ],
      }),
      editable: () => !options.readOnly,
      attributes: {
        class: 'document-content',
        role: 'textbox',
        'aria-label': options.readOnly ? 'Version preview' : 'Document content',
        'aria-multiline': 'true',
        'data-placeholder': 'Start writing, or type # for a heading…',
        spellcheck: 'true',
      },
      nodeViews: { image: (node, view, getPos) => new ImageNode(node, view, getPos, this) },
      dispatchTransaction: (transaction) => {
        this.view.updateState(this.view.state.apply(transaction));
        if (transaction.docChanged) options.onChange();
        if (transaction.selectionSet || transaction.docChanged) options.onSelection?.();
      },
      handleDOMEvents: {
        paste: (_view, event) => {
          const files = Array.from(event.clipboardData?.files ?? []);
          if (!files.length) return false;
          event.preventDefault();
          void this.insertFiles(files);
          return true;
        },
      },
      handlePaste: (_view, _event, slice) => {
        if (!this.containsImages(slice)) return false;
        void this.insertClonedSlice(slice);
        return true;
      },
      handleDrop: (view, event, slice, moved) => {
        const files = Array.from(event.dataTransfer?.files ?? []),
          position = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
        if (files.length) {
          event.preventDefault();
          void this.insertFiles(files, position);
          return true;
        }
        if (!moved && this.containsImages(slice)) {
          event.preventDefault();
          void this.insertClonedSlice(slice, position);
          return true;
        }
        return false;
      },
    });
  }
  markdown() {
    return serializeMarkdown(this.view.state.doc);
  }
  focus() {
    this.view.focus();
  }
  run(command: Command) {
    if (!this.options.readOnly) command(this.view.state, this.view.dispatch, this.view);
    this.focus();
  }
  format(name: string) {
    if (['strong', 'em', 'code', 'strikethrough'].includes(name))
      this.run(toggleMark(schema.marks[name]));
    else if (/^h[1-6]$/.test(name))
      this.run(setBlockType(schema.nodes.heading, { level: Number(name[1]) }));
    else if (name === 'paragraph') this.run(setBlockType(schema.nodes.paragraph));
    else if (name === 'bullet_list' || name === 'ordered_list')
      this.run(wrapInList(schema.nodes[name]));
    else if (name === 'blockquote') this.run(wrapIn(schema.nodes.blockquote));
    else if (name === 'code_block') this.run(setBlockType(schema.nodes.code_block));
    else if (name === 'undo') this.run(undo);
    else if (name === 'redo') this.run(redo);
  }
  activeMark(name: string) {
    const { from, to, empty } = this.view.state.selection;
    return empty
      ? !!schema.marks[name].isInSet(
          this.view.state.storedMarks ?? this.view.state.selection.$from.marks(),
        )
      : this.view.state.doc.rangeHasMark(from, to, schema.marks[name]);
  }
  block() {
    const parent = this.view.state.selection.$from.parent;
    return parent.type.name === 'heading' ? `h${parent.attrs.level}` : parent.type.name;
  }
  linkInfo() {
    const { $from, empty } = this.view.state.selection;
    let { from, to } = this.view.state.selection;
    const mark = schema.marks.link.isInSet($from.marks());
    if (empty && mark) {
      const parent = $from.parent;
      let left = Math.min($from.index(), parent.childCount - 1);
      if (left >= 0 && !mark.isInSet(parent.child(left).marks)) left--;
      if (left >= 0) {
        let right = left;
        while (left > 0 && mark.isInSet(parent.child(left - 1).marks)) left--;
        while (right + 1 < parent.childCount && mark.isInSet(parent.child(right + 1).marks))
          right++;
        from = $from.start();
        for (let i = 0; i < left; i++) from += parent.child(i).nodeSize;
        to = from;
        for (let i = left; i <= right; i++) to += parent.child(i).nodeSize;
      }
    }
    return {
      from,
      to,
      href: mark?.attrs.href ?? '',
      text: this.view.state.doc.textBetween(from, to, ' '),
    };
  }
  link(href: string, label: string): boolean {
    const { from, to, text } = this.linkInfo(),
      tr = this.view.state.tr;
    if (!href) {
      this.view.dispatch(tr.removeMark(from, to, schema.marks.link));
      this.focus();
      return true;
    }
    if (!safeLink(href)) {
      this.options.onError('Use an https://, http://, mailto:, or relative link.');
      return false;
    }
    const mark = schema.marks.link.create({ href });
    if (from === to || label !== text)
      this.view.dispatch(tr.replaceWith(from, to, schema.text(label || href, [mark])));
    else this.view.dispatch(tr.addMark(from, to, mark));
    this.focus();
    return true;
  }
  table(action = 'insert') {
    const commands: Record<string, Command> = {
      row: addRowAfter,
      column: addColumnAfter,
      deleteRow,
      deleteColumn,
      deleteTable,
    };
    if (action !== 'insert') {
      this.run(commands[action]);
      return;
    }
    const rows = [0, 1, 2].map((row) =>
      schema.nodes.table_row.create(
        null,
        [0, 1, 2].map((col) =>
          (row === 0 ? schema.nodes.table_header : schema.nodes.table_cell).create(
            null,
            row === 0 ? schema.text(`Column ${col + 1}`) : undefined,
          ),
        ),
      ),
    );
    this.view.dispatch(
      this.view.state.tr
        .replaceSelectionWith(schema.nodes.table.create(null, rows))
        .scrollIntoView(),
    );
    this.focus();
  }
  private placeholder(position = this.view.state.selection.from) {
    const id = crypto.randomUUID();
    this.view.dispatch(this.view.state.tr.setMeta(placeholders, { add: id, pos: position }));
    return id;
  }
  private findPlaceholder(id: string) {
    return placeholders
      .getState(this.view.state)
      ?.find(undefined, undefined, (spec) => spec.id === id)[0]?.from;
  }
  async insertFiles(files: File[], position?: number) {
    for (const file of files) {
      const id = this.placeholder(position);
      try {
        if (file.type === 'image/svg+xml' || (file.type && !file.type.startsWith('image/')))
          throw new Error('Choose a static raster image, such as PNG or JPEG.');
        const { uploadLimit } = await api<{ uploadLimit: number }>('/api/config');
        if (file.size > uploadLimit)
          throw new Error(
            `Images must be smaller than ${Math.round(uploadLimit / 1024 / 1024)} MB.`,
          );
        const asset = await api<Asset>('/api/assets', {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: file,
        });
        cacheImage(asset);
        if (this.destroyed) return;
        const pos = this.findPlaceholder(id);
        if (pos !== undefined) {
          const tr = this.view.state.tr
            .insert(
              pos,
              schema.nodes.image.create({
                assetId: asset.id,
                alt: file.name.replace(/\.[^.]+$/, '').replace(/[-_]/g, ' '),
              }),
            )
            .setMeta(placeholders, { remove: id });
          this.view.dispatch(tr);
          position = tr.mapping.map(pos, 1);
        }
      } catch (error) {
        this.options.onError(message(error));
      } finally {
        if (!this.destroyed)
          this.view.dispatch(this.view.state.tr.setMeta(placeholders, { remove: id }));
      }
    }
  }
  private containsImages(slice: Slice) {
    let found = false;
    slice.content.descendants((node) => {
      if (node.type.name === 'image') found = true;
    });
    return found;
  }
  private async insertClonedSlice(slice: Slice, position?: number) {
    const id = this.placeholder(position);
    try {
      const clone = async (node: ProseMirrorNode): Promise<ProseMirrorNode> => {
        if (node.type.name === 'image' && node.attrs.assetId) {
          const asset = await api<Asset>(`/api/assets/${node.attrs.assetId}/clone`, json('POST'));
          cacheImage(asset);
          return node.type.create({ ...node.attrs, assetId: asset.id });
        }
        if (!node.content.size) return node;
        return node.copy(
          Fragment.from(
            await Promise.all(
              Array.from({ length: node.childCount }, (_, i) => clone(node.child(i))),
            ),
          ),
        );
      };
      const content = await Promise.all(
        Array.from({ length: slice.content.childCount }, (_, i) => clone(slice.content.child(i))),
      );
      if (this.destroyed) return;
      const pos = this.findPlaceholder(id);
      if (pos !== undefined)
        this.view.dispatch(
          this.view.state.tr
            .replaceRange(
              pos,
              pos,
              new Slice(Fragment.from(content), slice.openStart, slice.openEnd),
            )
            .setMeta(placeholders, { remove: id }),
        );
    } catch (error) {
      this.options.onError(message(error));
    } finally {
      if (!this.destroyed)
        this.view.dispatch(this.view.state.tr.setMeta(placeholders, { remove: id }));
    }
  }
  selectImage(position: number) {
    this.view.dispatch(
      this.view.state.tr.setSelection(NodeSelection.create(this.view.state.doc, position)),
    );
  }
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.view.destroy();
  }
}
