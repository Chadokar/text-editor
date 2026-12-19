import { useSyncExternalStore } from 'react';
import type { RichEditor } from '../editor/editor';
export function useEditor(editor: RichEditor) {
  useSyncExternalStore(editor.subscribe, editor.version);
}
