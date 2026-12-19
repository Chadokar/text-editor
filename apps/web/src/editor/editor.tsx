import { createRoot, type Root } from 'react-dom/client';
import { Fragment, NodeRange, Slice, type Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState, Plugin, NodeSelection, TextSelection, type Command } from 'prosemirror-state';
import { EditorView, Decoration, DecorationSet, type NodeView } from 'prosemirror-view';
import {
  baseKeymap,
  chainCommands,
  exitCode,
  setBlockType,
  toggleMark,
  wrapIn,
  newlineInCode,
  splitBlock,
} from 'prosemirror-commands';
import { history, undo, redo, undoDepth, redoDepth } from 'prosemirror-history';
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
import { Screenshot } from './screenshot/Screenshot';
import { notify } from '../ui/Toast';
import {
  Uploads,
  addWidgets,
  deleteTracked,
  removeWidget,
  trackReplacement,
  uploadPlugin,
  widgetPosition,
} from './uploads';

const findAncestor = (state: EditorState, names: string[]) => {
  const { $from, $to } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--)
    if (
      names.includes($from.node(depth).type.name) &&
      $to.depth >= depth &&
      $to.before(depth) === $from.before(depth)
    )
      return { node: $from.node(depth), pos: $from.before(depth) };
};

function toggleList(name: string): Command {
  return (state, dispatch, view) => {
    const list = findAncestor(state, ['bullet_list', 'ordered_list']);
    if (!list) return wrapInList(schema.nodes[name])(state, dispatch, view);
    if (list.node.type.name === name)
      return liftListItem(schema.nodes.list_item)(state, dispatch, view);
    dispatch?.(state.tr.setNodeMarkup(list.pos, schema.nodes[name]));
    return true;
  };
}
const toggleQuote: Command = (state, dispatch) => {
  const quote = findAncestor(state, ['blockquote']);
  if (!quote) return wrapIn(schema.nodes.blockquote)(state, dispatch);
  const from = state.doc.resolve(quote.pos + 1);
  const to = state.doc.resolve(quote.pos + quote.node.nodeSize - 1);
  dispatch?.(state.tr.lift(new NodeRange(from, to, from.depth), from.depth - 1));
  return true;
};
const toggleCode: Command = (state, dispatch) =>
  setBlockType(
    state.selection.$from.parent.type === schema.nodes.code_block
      ? schema.nodes.paragraph
      : schema.nodes.code_block,
  )(state, dispatch);

function documentDecorations(options: EditorOptions) {
  const decorate = (doc: ProseMirrorNode) => {
    const decorations: Decoration[] = [];
    const empty = !doc.textContent.trim();
    doc.forEach((node, pos, index) => {
      const placeholder =
        index === 0 && node.type.name === 'heading' && node.attrs.level === 1 && !node.content.size
          ? 'Untitled'
          : empty &&
              node.type.name === 'paragraph' &&
              !node.content.size &&
              (index === 0 || (index === 1 && doc.firstChild?.type.name === 'heading'))
            ? 'Write something, or type # for a heading, - for a list, ``` for code'
            : '';
      if (!options.readOnly && placeholder)
        decorations.push(
          Decoration.node(pos, pos + node.nodeSize, {
            class: 'empty-block',
            'data-placeholder': placeholder,
          }),
        );
      if (options.changedBlocks?.has(pos))
        decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: 'version-changed' }));
    });
    doc.descendants((node, pos) => {
      if (node.type.name === 'code_block' && node.attrs.params)
        decorations.push(
          Decoration.node(pos, pos + node.nodeSize, { 'data-language': node.attrs.params }),
        );
    });
    return DecorationSet.create(doc, decorations);
  };
  return new Plugin<DecorationSet>({
    state: {
      init: (_, state) => decorate(state.doc),
      apply: (tr, previous) => (tr.docChanged ? decorate(tr.doc) : previous),
    },
    props: {
      decorations(state) {
        return this.getState(state);
      },
    },
  });
}

/** Starts a new line in the same paragraph. Markdown headings hold one line, so those split. */
const lineBreak = chainCommands(newlineInCode, (state, dispatch) => {
  const { $from, $to } = state.selection;
  if ($from.parent.type === schema.nodes.heading) return splitBlock(state, dispatch);
  if ($from.parent.type !== schema.nodes.paragraph || !$from.sameParent($to)) return false;
  dispatch?.(state.tr.replaceSelectionWith(schema.nodes.hard_break.create()).scrollIntoView());
  return true;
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
  private entrySelection?: EditorState['selection'];
  constructor(
    private node: ProseMirrorNode,
    private readonly view: EditorView,
    private readonly position: () => number | undefined,
    private readonly owner: RichEditor,
  ) {
    this.dom.className = 'document-image';
    if (owner.options.changedImages?.has(node.attrs.assetId))
      this.dom.classList.add('version-image-changed');
    this.dom.contentEditable = 'false';
    const rememberSelection = (event: Event) => {
      if ((event.target as Element).closest('.screenshot-render[role="button"]'))
        this.entrySelection = this.view.state.selection;
    };
    this.dom.addEventListener('mousedown', rememberSelection);
    this.dom.addEventListener('keydown', rememberSelection);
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
        changed={
          this.owner.options.changedImages?.has(this.node.attrs.assetId)
            ? 'Image edits differ'
            : undefined
        }
        onExit={() => {
          const selection = this.entrySelection;
          if (
            selection &&
            selection.to <= this.view.state.doc.content.size &&
            !selection.eq(this.view.state.selection)
          )
            this.view.dispatch(
              this.view.state.tr.setSelection(selection.getBookmark().resolve(this.view.state.doc)),
            );
          this.entrySelection = undefined;
          this.owner.focus();
        }}
        onAlt={(alt) => {
          const pos = this.position();
          if (pos !== undefined)
            this.view.dispatch(
              this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, alt }),
            );
        }}
        onDelete={() => {
          const pos = this.position();
          if (pos === undefined) return;
          this.view.dispatch(this.view.state.tr.delete(pos, pos + this.node.nodeSize));
          notify('Image removed', {
            action: { label: 'Undo', onSelect: () => this.owner.undoRemoval() },
          });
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
  changedBlocks?: ReadonlySet<number>;
  changedImages?: ReadonlySet<string>;
  onChange: (previous: ProseMirrorNode, next: ProseMirrorNode) => void;
  onImport?: (files: File[]) => void;
  onError: (message: string) => void;
  onLink?: () => void;
};
export class RichEditor {
  readonly view: EditorView;
  private destroyed = false;
  private readonly uploads: Uploads;
  private readonly listeners = new Set<() => void>();
  private revision = 0;
  version = () => this.revision;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private emit = () => {
    this.revision++;
    this.listeners.forEach((listener) => listener());
  };
  assetIds() {
    const ids = new Set<string>();
    this.view.state.doc.descendants((node) => {
      if (node.type === schema.nodes.image && node.attrs.assetId) ids.add(node.attrs.assetId);
    });
    return ids;
  }
  ancestor(...names: string[]) {
    return findAncestor(this.view.state, names);
  }
  get canUndo() {
    return undoDepth(this.view.state) > 0;
  }
  get canRedo() {
    return redoDepth(this.view.state) > 0;
  }
  undoRemoval() {
    if (!this.destroyed) this.run(undo);
  }
  setLanguage(pos: number, params: string) {
    if (pos >= this.view.state.doc.content.size) return;
    const block = this.view.state.doc.nodeAt(pos);
    if (block?.type === schema.nodes.code_block && block.attrs.params !== params)
      this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { params }));
  }
  /** Adds a block below the current one, or in place of an empty paragraph. */
  private insertBlock(node: ProseMirrorNode, select: (position: number) => [number, number]) {
    const { $to } = this.view.state.selection;
    const tr = this.view.state.tr;
    const table = this.ancestor('table');
    let depth = table ? this.view.state.doc.resolve(table.pos).depth + 1 : $to.depth;
    const fits = (from: number, to: number) =>
      $to.node(depth - 1).canReplaceWith(from, to, node.type);
    const empty =
      !table &&
      depth > 0 &&
      $to.parent.type === schema.nodes.paragraph &&
      !$to.parent.content.size &&
      fits($to.index(depth - 1), $to.index(depth - 1) + 1);
    while (depth > 0 && !fits($to.indexAfter(depth - 1), $to.indexAfter(depth - 1))) depth--;
    const from = empty ? $to.before(depth) : depth ? $to.after(depth) : $to.pos;
    tr.replaceWith(from, empty ? $to.after(depth) : from, node);
    const end = from + node.nodeSize;
    // Leave somewhere to keep writing when the block ends its container.
    if (!tr.doc.resolve(end).nodeAfter) tr.insert(end, schema.nodes.paragraph.create());
    const [anchor, head] = select(from);
    tr.setSelection(TextSelection.between(tr.doc.resolve(anchor), tr.doc.resolve(head)));
    this.view.dispatch(tr.scrollIntoView());
    this.focus();
  }
  divider() {
    this.insertBlock(schema.nodes.horizontal_rule.create(), (position) => [
      position + 1,
      position + 1,
    ]);
  }
  constructor(
    element: HTMLElement,
    readonly options: EditorOptions,
  ) {
    const keys: Record<string, Command> = {
      'Mod-Alt-0': setBlockType(schema.nodes.paragraph),
      'Mod-Alt-c': toggleCode,
      'Mod-Shift-8': toggleList('bullet_list'),
      'Mod-Shift-7': toggleList('ordered_list'),
      'Mod-Shift-9': toggleQuote,
      'Mod-Shift-x': toggleMark(schema.marks.strikethrough),
      'Mod-e': toggleMark(schema.marks.code),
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
      'Shift-Enter': lineBreak,
      Tab: chainCommands(goToNextCell(1), sinkListItem(schema.nodes.list_item)),
      'Shift-Tab': chainCommands(goToNextCell(-1), liftListItem(schema.nodes.list_item)),
    };
    for (let level = 1; level <= 6; level++)
      keys[`Mod-Alt-${level}`] = setBlockType(schema.nodes.heading, { level });
    let initial = parseMarkdown(options.markdown);
    if (!options.readOnly && /^#\s*$/.test(options.markdown))
      initial = schema.nodes.doc.create(null, [
        schema.nodes.heading.create({ level: 1 }),
        schema.nodes.paragraph.create(),
      ]);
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
          dropCursor({ class: 'document-drop-cursor', color: false, width: 3 }),
          documentDecorations(options),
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
        spellcheck: 'true',
      },
      nodeViews: { image: (node, view, getPos) => new ImageNode(node, view, getPos, this) },
      dispatchTransaction: (transaction) => {
        const previous = this.view.state.doc;
        this.view.updateState(this.view.state.apply(transaction));
        const next = this.view.state.doc;
        if (previous !== next) options.onChange(previous, next);
        this.emit();
      },
      handleDOMEvents: {
        focus: () => {
          this.emit();
          return false;
        },
        blur: () => {
          queueMicrotask(this.emit);
          return false;
        },
        click: (_view, event) => {
          if (!options.readOnly && (event.target as Element).closest('a')) event.preventDefault();
          return false;
        },
        paste: (_view, event) => {
          const files = Array.from(event.clipboardData?.files ?? []);
          if (!files.length) return false;
          event.preventDefault();
          this.insertFiles(files, undefined, true);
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
          if (files.some((file) => /\.md$/i.test(file.name))) options.onImport?.(files);
          else this.insertFiles(files, position);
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
    this.uploads = new Uploads(this.view);
  }
  markdown(doc = this.view.state.doc) {
    return serializeMarkdown(doc);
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
    else if (name === 'bullet_list' || name === 'ordered_list') this.run(toggleList(name));
    else if (name === 'blockquote') this.run(toggleQuote);
    else if (name === 'code_block') this.run(toggleCode);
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
  table(action: string) {
    const commands: Record<string, Command> = {
      row: addRowAfter,
      column: addColumnAfter,
      deleteRow,
      deleteColumn,
      deleteTable,
    };
    this.run(commands[action]);
  }
  insertTable(rows: number, columns: number) {
    const content = Array.from({ length: rows }, (_, row) =>
      schema.nodes.table_row.create(
        null,
        Array.from({ length: columns }, (_, column) =>
          row
            ? schema.nodes.table_cell.create()
            : schema.nodes.table_header.create(null, schema.text(`Column ${column + 1}`)),
        ),
      ),
    );
    // Select the first heading so typing replaces it.
    this.insertBlock(schema.nodes.table.create(null, content), (position) => [
      position + 3,
      position + 3 + 'Column 1'.length,
    ]);
  }
  insertFiles(files: File[], position?: number, replace = false) {
    if (this.options.readOnly || !files.length) return;
    const target = this.imageTarget(position);
    this.uploads.insert(files, target.position, replace ? target.selection : undefined);
  }
  /** Images go in at the cursor, or below a table or code block because those cannot hold one. */
  private imageTarget(position?: number) {
    const { doc, selection } = this.view.state;
    const { from, to, empty } = selection;
    const outside = (pos: number) => {
      const $pos = doc.resolve(pos);
      for (let depth = 1; depth <= $pos.depth; depth++)
        if (['table', 'code_block'].includes($pos.node(depth).type.name)) return $pos.after(depth);
      return pos;
    };
    const replaceable =
      position === undefined && !empty && outside(from) === from && outside(to) === to;
    return {
      position: outside(position ?? to),
      selection: replaceable ? { from, to } : undefined,
    };
  }
  private containsImages(slice: Slice) {
    let found = false;
    slice.content.descendants((node) => {
      if (node.type.name === 'image') found = true;
    });
    return found;
  }
  private async insertClonedSlice(slice: Slice, position?: number) {
    const card = document.createElement('span');
    card.className = 'upload-card';
    card.textContent = 'Copying image…';
    card.contentEditable = 'false';
    const target = this.imageTarget(position);
    const replaces = target.selection && trackReplacement(this.view, target.selection);
    const [{ id }] = addWidgets(this.view, target.position, [card]);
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
      const pos = widgetPosition(this.view, id);
      if (pos !== undefined) {
        const tr = removeWidget(this.view, id, replaces);
        deleteTracked(this.view, tr, replaces);
        const at = tr.mapping.map(pos);
        this.view.dispatch(
          tr.replaceRange(
            at,
            at,
            new Slice(Fragment.from(content), slice.openStart, slice.openEnd),
          ),
        );
      }
    } catch (error) {
      this.options.onError(message(error));
    } finally {
      if (!this.destroyed) this.view.dispatch(removeWidget(this.view, id, replaces));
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
    this.uploads.destroy();
    this.view.destroy();
  }
}
