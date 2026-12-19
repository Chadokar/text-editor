import { Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import type { Asset } from '@editor/shared';
import { api, ApiError, message } from '../api';
import { cacheImage } from '../persistence';
import { schema } from './markdown';

const key = new PluginKey<DecorationSet>('uploads');
type Widget = { id: string; element: HTMLElement };
type Range = { from: number; to: number };
type WidgetAction = {
  add?: (Widget & { pos: number })[];
  replace?: Range & { id: string };
  remove?: string[];
};
export const uploadPlugin = new Plugin<DecorationSet>({
  key,
  state: {
    init: () => DecorationSet.empty,
    apply(tr, previous) {
      const action = tr.getMeta(key) as WidgetAction | undefined;
      let mapped = previous.map(tr.mapping, tr.doc);
      if (action?.remove)
        mapped = mapped.remove(
          mapped.find(undefined, undefined, (spec) => action.remove!.includes(spec.id)),
        );
      if (action?.add)
        mapped = mapped.add(
          tr.doc,
          action.add.map(({ id, element, pos }) =>
            Decoration.widget(pos, element, { id, side: 1, stopEvent: () => true }),
          ),
        );
      if (action?.replace) {
        const { id, from, to } = action.replace;
        mapped = mapped.add(tr.doc, [Decoration.inline(from, to, {}, { id })]);
      }
      return mapped;
    },
  },
  props: { decorations: (state) => key.getState(state) },
});
export function addWidgets(view: EditorView, pos: number, elements: HTMLElement[]) {
  const widgets = elements.map((element) => ({ id: crypto.randomUUID(), element }));
  view.dispatch(
    view.state.tr.setMeta(key, {
      add: widgets.map((widget) => ({ ...widget, pos })),
    } satisfies WidgetAction),
  );
  return widgets;
}
const tracked = (view: EditorView, id: string): Range | undefined =>
  key.getState(view.state)?.find(undefined, undefined, (spec) => spec.id === id)[0];
export const widgetPosition = (view: EditorView, id: string) => tracked(view, id)?.from;
/** Follows a selection through later edits until pasted content is ready to replace it. */
export function trackReplacement(view: EditorView, { from, to }: Range) {
  const id = crypto.randomUUID();
  view.dispatch(view.state.tr.setMeta(key, { replace: { id, from, to } } satisfies WidgetAction));
  return id;
}
/** Deletes a tracked selection, if any of it is left. */
export function deleteTracked(view: EditorView, tr: Transaction, id?: string) {
  const range = id && tracked(view, id);
  if (range) tr.delete(range.from, range.to);
}
export const removeWidget = (view: EditorView, ...ids: (string | undefined)[]) =>
  view.state.tr.setMeta(key, {
    remove: ids.filter((id) => id !== undefined),
  } satisfies WidgetAction);

let config: Promise<{ uploadLimit: number }> | undefined;
const uploadLimit = () =>
  (config ??= api<{ uploadLimit: number }>('/api/config').catch((error) => {
    config = undefined;
    throw error;
  }));

export async function validateImage(file: File) {
  if (
    !(file.type
      ? /^image\/(png|jpeg|webp|avif|gif|tiff)$/i.test(file.type)
      : /\.(png|jpe?g|webp|avif|gif|tiff?)$/i.test(file.name))
  )
    throw new Error(`"${file.name}" isn't supported. Use PNG, JPEG, WebP, AVIF, GIF, or TIFF.`);
  const { uploadLimit: limit } = await uploadLimit();
  if (file.size > limit)
    throw new Error(
      `"${file.name}" is ${Math.ceil(file.size / 1048576)} MB. Images can be up to ${Math.round(limit / 1048576)} MB.`,
    );
}

type Task = Widget & {
  file: File;
  batch: Widget[];
  index: number;
  replaces?: string;
  cancelled?: boolean;
  request?: XMLHttpRequest;
};
export class Uploads {
  private tasks: Task[] = [];
  private running = false;
  private request?: XMLHttpRequest;
  constructor(private readonly view: EditorView) {}
  /** `replace` is the selection the first finished image takes the place of. */
  insert(files: File[], position: number, replace?: Range) {
    const replaces = replace && trackReplacement(this.view, replace);
    const widgets = addWidgets(
      this.view,
      position,
      files.map(() => {
        const card = document.createElement('span');
        card.className = 'upload-card';
        card.contentEditable = 'false';
        return card;
      }),
    );
    const tasks = widgets.map((widget, index) => ({
      ...widget,
      file: files[index],
      batch: widgets,
      index,
      replaces,
    }));
    this.tasks.push(...tasks);
    tasks.forEach((task) => this.render(task, 'Waiting…'));
    void this.run();
  }
  private remove(task: Task) {
    task.cancelled = true;
    task.request?.abort();
    if (!this.view.isDestroyed) this.view.dispatch(removeWidget(this.view, task.id));
  }
  destroy() {
    this.tasks.length = 0;
    this.request?.abort();
  }
  private render(task: Task, status: string, failed = false) {
    const title = document.createElement('strong');
    title.textContent = task.file.name;
    const label = document.createElement('span');
    label.textContent = status;
    const button = (text: string, action: () => void) => {
      const element = document.createElement('button');
      element.type = 'button';
      element.className = 'text-button';
      element.textContent = text;
      element.onclick = action;
      return element;
    };
    task.element.replaceChildren(title, label);
    if (!failed) {
      const bar = document.createElement('progress');
      bar.setAttribute('aria-label', `Upload progress for ${task.file.name}`);
      task.element.append(
        bar,
        button('Cancel', () => this.remove(task)),
      );
      return (percent: number, status: string) => {
        if (task.cancelled) return;
        label.textContent = status;
        bar.value = percent / 100;
      };
    } else
      task.element.append(
        button('Try again', () => {
          this.tasks.push(task);
          this.render(task, 'Waiting…');
          void this.run();
        }),
        button('Dismiss', () => this.remove(task)),
      );
  }
  private insertAsset(task: Task, asset: Asset, pos: number) {
    const image = schema.nodes.image.create({
      assetId: asset.id,
      alt: task.file.name.replace(/\.[^.]+$/, '').replace(/[-_]/g, ' '),
    });
    const tr = this.view.state.tr;
    deleteTracked(this.view, tr, task.replaces);
    const at = tr.mapping.map(pos);
    tr.replaceRangeWith(at, at, image);
    let inserted: number | undefined;
    tr.doc.descendants((node, at) => {
      if (node.type === schema.nodes.image && node.attrs.assetId === asset.id) inserted = at;
      return inserted === undefined;
    });
    if (inserted === undefined)
      throw new Error('Move the cursor to a place where an image can be inserted.');
    // Adjacent cards need to stay on their original side of an inserted image, even after a retry.
    const siblings = task.batch.flatMap((widget, index) =>
      index !== task.index && widgetPosition(this.view, widget.id) === pos
        ? [{ ...widget, pos: inserted! + (index < task.index ? 0 : image.nodeSize) }]
        : [],
    );
    cacheImage(asset);
    this.view.dispatch(
      tr.setMeta(key, {
        remove: [
          task.id,
          ...siblings.map((item) => item.id),
          ...(task.replaces ? [task.replaces] : []),
        ],
        add: siblings,
      } satisfies WidgetAction),
    );
  }
  private async run() {
    if (this.running) return;
    this.running = true;
    while (this.tasks.length && !this.view.isDestroyed) {
      const task = this.tasks.shift()!;
      if (task.cancelled) continue;
      try {
        await validateImage(task.file);
        if (task.cancelled || this.view.isDestroyed) continue;
        const asset = await new Promise<Asset>((resolve, reject) => {
          const request = (task.request = this.request = new XMLHttpRequest());
          const update = this.render(task, 'Uploading 0%')!;
          request.open('POST', '/api/assets');
          request.setRequestHeader('Content-Type', 'application/octet-stream');
          request.responseType = 'json';
          request.upload.onprogress = (event) => {
            if (event.lengthComputable) {
              const percent = Math.round((event.loaded / event.total) * 100);
              update(percent, percent === 100 ? 'Processing…' : `Uploading ${percent}%`);
            }
          };
          request.upload.onload = () => update(100, 'Processing…');
          request.onload = () =>
            request.status >= 200 && request.status < 300 && request.response
              ? resolve(request.response as Asset)
              : reject(
                  new ApiError(
                    request.response?.error ?? 'The image could not be uploaded.',
                    request.status,
                  ),
                );
          request.onerror = () => reject(new Error("The server can't be reached."));
          request.onabort = () => reject(new Error('Upload cancelled.'));
          request.send(task.file);
        });
        if (task.cancelled || this.view.isDestroyed) continue;
        const pos = widgetPosition(this.view, task.id);
        if (pos !== undefined) this.insertAsset(task, asset, pos);
      } catch (error) {
        if (!task.cancelled && !this.view.isDestroyed) this.render(task, message(error), true);
      } finally {
        task.request = undefined;
        this.request = undefined;
      }
    }
    this.running = false;
  }
}
