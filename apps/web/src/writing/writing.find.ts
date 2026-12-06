import { findThreadSearchOccurrences } from "@t3tools/shared/threadSearch";
import { THREAD_FIND_BLOCK_TAGS } from "@t3tools/shared/threadFindText";

// The visible writing in every view: the editor in Letters and Designed, the text in Review.
export const WRITING_FIND_SCOPE = "data-whisk-find";
// Text shown inside the writing that is not the author's, such as Designed's audience line.
export const WRITING_FIND_IGNORE = "data-whisk-find-ignore";

const FIND_HIGHLIGHT = "whisk-find";
const ACTIVE_HIGHLIGHT = "whisk-find-active";
const EDITOR_HIGHLIGHT = "whisk-editor-hl";

/** Ranges of every match in the visible writing, in reading order. Matches never span blocks. */
export function collectWritingFindRanges(root: Element, query: string): Range[] {
  if (!query.trim()) return [];
  const ranges: Range[] = [];
  for (const scope of root.querySelectorAll(`[${WRITING_FIND_SCOPE}]`)) {
    if (scope.closest("[hidden]")) continue;
    let text = "";
    let nodes: { node: Node; start: number; end: number }[] = [];
    const flush = () => {
      let first = 0;
      for (const offset of findThreadSearchOccurrences(text, query)) {
        while (first < nodes.length && nodes[first]!.end <= offset) first++;
        let last = first;
        while (last < nodes.length && nodes[last]!.end < offset + query.length) last++;
        const start = nodes[first];
        const end = nodes[last];
        if (!start || !end) continue;
        const range = scope.ownerDocument.createRange();
        range.setStart(start.node, offset - start.start);
        range.setEnd(end.node, offset + query.length - end.start);
        ranges.push(range);
      }
      text = "";
      nodes = [];
    };
    const visit = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const start = text.length;
        text += node.nodeValue ?? "";
        nodes.push({ node, start, end: text.length });
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const element = node as Element;
      if (element.hasAttribute(WRITING_FIND_IGNORE) || element.hasAttribute("hidden")) return;
      const block = THREAD_FIND_BLOCK_TAGS.has(element.tagName.toLowerCase());
      if (block) flush();
      for (const child of element.childNodes) visit(child);
      if (block) flush();
    };
    visit(scope);
    flush();
  }
  return ranges;
}

function highlightsSupported() {
  return typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined";
}

/** Paints matches with CSS highlights, so searching never changes the text or its undo history. */
export function paintWritingFind(ranges: readonly Range[], active: Range | null) {
  if (!highlightsSupported()) return;
  if (!ranges.length) return clearWritingFind();
  CSS.highlights.set(FIND_HIGHLIGHT, new Highlight(...ranges.filter((range) => range !== active)));
  CSS.highlights.set(ACTIVE_HIGHLIGHT, active ? new Highlight(active) : new Highlight());
}

export function clearWritingFind() {
  if (!highlightsSupported()) return;
  CSS.highlights.delete(FIND_HIGHLIGHT);
  CSS.highlights.delete(ACTIVE_HIGHLIGHT);
}

/** Finds the exact DOM Range of `quote` inside `root` (across inline nodes and line breaks). */
export function findTextRangeInElement(root: Element, quote: string): Range | null {
  if (!quote) return null;
  let text = "";
  const segments: { node: Text | null; start: number; end: number }[] = [];
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.nodeValue ?? "";
      if (value) {
        segments.push({ node: node as Text, start: text.length, end: text.length + value.length });
        text += value;
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const element = node as Element;
    if (element.hasAttribute(WRITING_FIND_IGNORE) || element.hasAttribute("hidden")) return;
    const tag = element.tagName.toLowerCase();
    if (tag === "br") {
      segments.push({ node: null, start: text.length, end: text.length + 1 });
      text += "\n";
      return;
    }
    const block = THREAD_FIND_BLOCK_TAGS.has(tag) || element.hasAttribute("data-li-line");
    if (block && text.length > 0 && !text.endsWith("\n")) {
      segments.push({ node: null, start: text.length, end: text.length + 1 });
      text += "\n";
    }
    for (const child of element.childNodes) visit(child);
  };
  visit(root);
  const index = text.indexOf(quote);
  if (index < 0) return null;
  const endIndex = index + quote.length;
  const first = segments.find((segment) => segment.node && segment.end > index);
  const last = [...segments].reverse().find((segment) => segment.node && segment.start < endIndex);
  if (!first?.node || !last?.node) return null;
  const range = root.ownerDocument.createRange();
  range.setStart(first.node, Math.max(0, index - first.start));
  range.setEnd(last.node, Math.min(last.end - last.start, endIndex - last.start));
  return range;
}

/** Highlights a passage pointed to from Publish's Editor tab without mutating the text. */
export function paintEditorHighlight(range: Range | null) {
  if (!highlightsSupported()) return;
  if (!range) CSS.highlights.delete(EDITOR_HIGHLIGHT);
  else CSS.highlights.set(EDITOR_HIGHLIGHT, new Highlight(range));
}
