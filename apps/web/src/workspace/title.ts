import type { Node } from 'prosemirror-model';
export const untitled = 'Untitled document';
export function headingTitle(doc: Node) {
  const first = doc.firstChild;
  return first?.type.name === 'heading' && first.attrs.level === 1
    ? first.textContent.trim().slice(0, 200)
    : '';
}
export function followHeading(title: string, previous: Node, next: Node) {
  return !title.trim() || title === untitled || title === headingTitle(previous)
    ? headingTitle(next) || untitled
    : title;
}
