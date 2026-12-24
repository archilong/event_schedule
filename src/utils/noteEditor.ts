export const CHECKLIST_CLASS = "note-checklist";
export const CHECK_ITEM_CLASS = "note-checklist-item";

export type EditorFormatState = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikeThrough: boolean;
  blockType: string;
  listType: "ul" | "ol" | "check" | null;
  blockquote: boolean;
  align: string;
};

const BLOCK_SELECTOR = "li, p, div, h1, h2, h3, blockquote, pre";

export function isEmptyBlockText(value: string | null | undefined): boolean {
  return (value ?? "").replace(/\u00a0/g, " ").trim().length === 0;
}

export function matchMarkdownTrigger(prefix: string):
  | { kind: "ol"; start: number; rest: string }
  | { kind: "ul"; rest: string }
  | { kind: "check"; rest: string }
  | { kind: "h2"; rest: string }
  | { kind: "h3"; rest: string }
  | null {
  if (!prefix) return null;
  const spaceTerminated = /\s$/.test(prefix);
  const trimmed = prefix.trimEnd();

  const checklistMatch = /^(?:\[\s?\]|【\s?】)$/.exec(trimmed);
  if (checklistMatch && spaceTerminated) {
    return { kind: "check", rest: "" };
  }
  const bulletMatch = /^(?:[-*•·])$/.exec(trimmed);
  if (bulletMatch && spaceTerminated) {
    return { kind: "ul", rest: "" };
  }
  const orderedSpaceMatch = /^(\d{1,9})[.、．)）]$/.exec(trimmed);
  if (orderedSpaceMatch && spaceTerminated) {
    return { kind: "ol", start: Number(orderedSpaceMatch[1]), rest: "" };
  }
  const hashMatch = /^(#{1,2})$/.exec(trimmed);
  if (hashMatch && spaceTerminated) {
    return { kind: hashMatch[1] === "#" ? "h2" : "h3", rest: "" };
  }
  return null;
}

export function matchEnterListTrigger(text: string):
  | { kind: "ol"; start: number; rest: string }
  | { kind: "ul"; rest: string }
  | { kind: "check"; rest: string }
  | null {
  const normalized = text.replace(/\u00a0/g, " ").trim();
  if (!normalized) return null;

  const checklist = /^(?:\[\s?\]|【\s?】)(?:\s+(.*))?$/.exec(normalized);
  if (checklist) return { kind: "check", rest: checklist[1] ?? "" };

  const bareOrdered = /^(\d{1,9})[.、．)）]?$/.exec(normalized);
  if (bareOrdered) return { kind: "ol", start: Number(bareOrdered[1]), rest: "" };

  const inlineOrdered = /^(\d{1,9})[.、．)）]\s+(.+)$/.exec(normalized);
  if (inlineOrdered) {
    return { kind: "ol", start: Number(inlineOrdered[1]), rest: inlineOrdered[2] };
  }
  const compactOrdered = /^(\d{1,9})[.、．)）](\D\S*)$/.exec(normalized);
  if (compactOrdered) {
    return { kind: "ol", start: Number(compactOrdered[1]), rest: compactOrdered[2] };
  }

  const inlineBullet = /^([-+*•·])\s+(.+)$/.exec(normalized);
  if (inlineBullet) return { kind: "ul", rest: inlineBullet[2] };
  const compactBullet = /^([-+*•·])(\D\S*)$/.exec(normalized);
  if (compactBullet) return { kind: "ul", rest: compactBullet[2] };

  return null;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function closestElement(node: Node | null, selector: string, root: HTMLElement): HTMLElement | null {
  let current: Node | null = node;
  while (current && current !== root) {
    if (current instanceof HTMLElement && current.matches(selector)) return current;
    current = current.parentNode;
  }
  return current === root ? root : null;
}

export function getCurrentBlock(editor: HTMLElement): HTMLElement | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return null;
  return closestElement(selection.anchorNode, BLOCK_SELECTOR, editor);
}

export function placeCaretAtEnd(element: HTMLElement) {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

export function placeCaretInsideEmptyBlock(element: HTMLElement) {
  const selection = window.getSelection();
  if (!selection) return;
  if (!element.firstChild) element.appendChild(document.createElement("br"));
  const range = document.createRange();
  const first = element.firstChild;
  if (first?.nodeName === "BR") {
    range.setStartBefore(first);
  } else {
    range.selectNodeContents(element);
    range.collapse(false);
  }
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function normalizeListStructure(root: ParentNode) {
  root.querySelectorAll<HTMLLIElement>("li").forEach((li) => {
    const directInputs = Array.from(li.children).filter(
      (child): child is HTMLInputElement => child instanceof HTMLInputElement && child.type === "checkbox",
    );
    if (!directInputs.length) return;
    for (const extra of directInputs.slice(1)) {
      if (extra.checked && !directInputs[0].checked) {
        directInputs[0].checked = true;
      }
      extra.remove();
    }
    // If browser converted the checklist to <ol>, convert the whole list back to <ul>.
    const parentList = li.parentElement;
    if (parentList && parentList.tagName === "OL" && parentList.parentNode) {
      const ul = document.createElement("ul");
      for (const child of Array.from(parentList.children)) ul.appendChild(child);
      parentList.replaceWith(ul);
    }
  });

  // Orphan checkboxes outside any <li> (left behind by native execCommand toggling) get wrapped in a checklist.
  root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((input) => {
    if (input.closest("li")) return;
    const list = document.createElement("ul");
    list.className = CHECKLIST_CLASS;
    const li = document.createElement("li");
    list.appendChild(li);
    input.replaceWith(list);
    li.appendChild(input);
    while (list.nextSibling && list.nextSibling.nodeType === Node.TEXT_NODE && list.nextSibling.textContent?.trim()) {
      li.appendChild(list.nextSibling);
      const br = document.createElement("br");
      li.appendChild(br);
      break;
    }
  });

  root.querySelectorAll<HTMLLIElement>("li").forEach((li) => {
    const input = li.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (!input) return;
    const list = li.parentElement;
    if (!list || (list.tagName !== "UL" && list.tagName !== "OL")) return;
    if (list.tagName === "OL" && list.parentNode) {
      const ul = document.createElement("ul");
      for (const child of Array.from(list.children)) ul.appendChild(child);
      list.replaceWith(ul);
    }
    const ul = li.parentElement as HTMLUListElement;
    ul.classList.add(CHECKLIST_CLASS);
    li.classList.add(CHECK_ITEM_CLASS);
    // Move checkbox to be the first element inside the li if it sits deeper (e.g. inside a div).
    if (li.firstChild !== input) {
      li.insertBefore(input, li.firstChild);
    }
    if (input.checked) {
      input.setAttribute("checked", "");
      li.classList.add("is-checked");
    } else {
      input.removeAttribute("checked");
      li.classList.remove("is-checked");
    }
  });

  // Strip checklist classes from items without checkboxes if their list is a mixed list.
  root.querySelectorAll<HTMLLIElement>("li").forEach((li) => {
    if (li.querySelector('input[type="checkbox"]')) return;
    li.classList.remove(CHECK_ITEM_CLASS, "is-checked");
    const list = li.parentElement;
    if (list && list.tagName === "UL" && !list.querySelector('input[type="checkbox"]')) {
      list.classList.remove(CHECKLIST_CLASS);
    }
  });
}

export function syncCheckboxStates(root: ParentNode) {
  root.querySelectorAll<HTMLInputElement>("input[type='checkbox']").forEach((input) => {
    if (input.checked) input.setAttribute("checked", "");
    else input.removeAttribute("checked");
  });
  normalizeListStructure(root);
}

export function serializeEditorHtml(editor: HTMLElement): string {
  syncCheckboxStates(editor);
  // Clean empty <br> artifacts at the end of checklist items without touching the live selection if unchanged.
  const working = editor.cloneNode(true) as HTMLElement;
  working.querySelectorAll("[data-note-editor-ui]").forEach((node) => node.remove());
  working.querySelectorAll(".note-img-selected").forEach((node) => node.classList.remove("note-img-selected"));
  working.querySelectorAll("*").forEach((node) => {
    node.removeAttribute("contenteditable");
    if (node.getAttribute("style") === "") node.removeAttribute("style");
  });
  syncCheckboxStates(working);
  working.querySelectorAll<HTMLLIElement>(`li.${CHECK_ITEM_CLASS}`).forEach((li) => {
    const input = li.querySelector(":scope > input[type='checkbox']");
    if (input && input.nextSibling && input.nextSibling.nodeName === "BR" && input.nextSibling.nextSibling) {
      input.nextSibling.remove();
    }
  });
  working.querySelectorAll<HTMLUListElement>("ul").forEach((list) => {
    if (!list.querySelector("li")) list.remove();
  });
  return working.innerHTML;
}

export function prepareEditorDisplayHtml(html: string): string {
  const template = document.createElement("template");
  template.innerHTML = html;
  template.content.querySelectorAll("input").forEach((node) => {
    if (node.getAttribute("type") !== "checkbox") node.remove();
  });
  // Recover lists that were already saved in broken form: e.g. <ol><li><input type="checkbox">...
  template.content.querySelectorAll<HTMLLIElement>("li").forEach((li) => {
    const input = li.querySelector('input[type="checkbox"]');
    if (input) return;
    const text = (li.textContent ?? "").trimStart();
    const match = /^(?:\[[ xX]\]\s*|[☐☑]\s*)/.exec(text);
    if (!match) return;
    const checked = match[0].includes("x") || match[0].includes("X") || match[0].includes("☑");
    li.className = `note-checklist-item${checked ? " is-checked" : ""}`;
    const restHtml = li.innerHTML.replace(/^\s*(?:\[[ xX]\]|☐|☑)\s*/, "");
    li.innerHTML = `<input type="checkbox"${checked ? " checked" : ""}>${restHtml || "<br>"}`;
  });
  template.content.querySelectorAll("li").forEach((li) => {
    if (li.querySelector('input[type="checkbox"]')) return;
    const match = /^\[([ xX])\]\s+/.exec(li.textContent ?? "");
    if (!match) return;
    const text = (li.innerHTML || li.textContent || "").replace(/^\[([ xX])\]\s*/, "");
    const checked = match[1].toLowerCase() === "x";
    li.className = `note-checklist-item${checked ? " is-checked" : ""}`;
    li.innerHTML = `<input type="checkbox"${checked ? " checked" : ""}>${text}`;
    li.parentElement?.classList.add(CHECKLIST_CLASS);
  });
  syncCheckboxStates(template.content);
  return template.innerHTML;
}

export function getEditorFormatState(editor: HTMLElement): EditorFormatState {
  const block = getCurrentBlock(editor);
  const list = block?.closest("ul, ol") as HTMLElement | null;
  let listType: EditorFormatState["listType"] = null;
  if (list?.tagName === "OL") listType = "ol";
  else if (list?.classList.contains(CHECKLIST_CLASS)) listType = "check";
  else if (list) listType = "ul";
  return {
    bold: document.queryCommandState("bold"),
    italic: document.queryCommandState("italic"),
    underline: document.queryCommandState("underline"),
    strikeThrough: document.queryCommandState("strikeThrough"),
    blockType: block && ["H1", "H2", "H3", "PRE"].includes(block.tagName) ? block.tagName.toLowerCase() : "p",
    listType,
    blockquote: Boolean(block?.closest("blockquote")),
    align: document.queryCommandState("justifyCenter")
      ? "center"
      : document.queryCommandState("justifyRight")
        ? "right"
        : document.queryCommandState("justifyFull")
          ? "justify"
          : "left",
  };
}

function createCheckItem(htmlContent: string): HTMLLIElement {
  const li = document.createElement("li");
  li.className = CHECK_ITEM_CLASS;
  li.innerHTML = `<input type="checkbox">${htmlContent || "<br>"}`;
  return li;
}

function placeCaretAfterCheckbox(li: HTMLElement) {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  const input = li.querySelector("input");
  if (input && input.nextSibling) {
    range.setStartBefore(input.nextSibling);
    range.collapse(true);
    if (input.nextSibling.nodeName !== "BR" && input.nextSibling.nodeType !== Node.TEXT_NODE) {
      range.setStartAfter(input);
    }
  } else {
    range.selectNodeContents(li);
    range.collapse(false);
  }
  selection.removeAllRanges();
  selection.addRange(range);
}

function replaceBlockWithList(
  editor: HTMLElement,
  block: HTMLElement | null,
  listTag: "ul" | "ol",
  innerHtml: string,
  start?: number,
): HTMLElement {
  const list = document.createElement(listTag);
  if (listTag === "ol" && start && start > 1) list.setAttribute("start", String(start));
  const li = document.createElement("li");
  li.innerHTML = innerHtml || "<br>";
  list.appendChild(li);
  if (block && block !== editor) {
    if (block.parentElement && block.parentElement !== editor && block.parentElement.tagName === "LI") {
      block.parentElement.replaceWith(list);
    } else {
      block.replaceWith(list);
    }
  } else {
    editor.appendChild(list);
  }
  return li;
}

function convertToChecklistFromBlock(editor: HTMLElement, block: HTMLElement | null, innerHtml: string) {
  const list = document.createElement("ul");
  list.className = CHECKLIST_CLASS;
  const li = createCheckItem(innerHtml);
  list.appendChild(li);
  if (block && block !== editor) block.replaceWith(list);
  else editor.appendChild(list);
  placeCaretAfterCheckbox(li);
}

export function applyMarkdownShortcutOnSpace(editor: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return false;
  const block = getCurrentBlock(editor);
  if (!block || block === editor || block.closest("pre")) return false;
  const tag = block.tagName;
  if (tag === "LI" || tag === "UL" || tag === "OL") return false;

  const before = document.createRange();
  before.selectNodeContents(block);
  before.setEnd(selection.getRangeAt(0).startContainer, selection.getRangeAt(0).startOffset);
  const prefix = before.toString();
  const trigger = matchMarkdownTrigger(prefix);
  if (!trigger) return false;

  const after = document.createRange();
  after.selectNodeContents(block);
  after.setStart(selection.getRangeAt(0).endContainer, selection.getRangeAt(0).endOffset);
  const restHtml = `${after.cloneContents() ? fragmentToHtml(after.cloneContents()) : ""}` || trigger.rest;

  if (trigger.kind === "ul") {
    const li = replaceBlockWithList(editor, block, "ul", restHtml);
    placeCaretAtEnd(li);
  } else if (trigger.kind === "ol") {
    const li = replaceBlockWithList(editor, block, "ol", restHtml, trigger.start);
    placeCaretAtEnd(li);
  } else if (trigger.kind === "check") {
    convertToChecklistFromBlock(editor, block, restHtml);
    return true;
  } else {
    const heading = document.createElement(trigger.kind);
    heading.innerHTML = restHtml || "<br>";
    block.replaceWith(heading);
    placeCaretAtEnd(heading);
    return true;
  }
  return true;
}

function fragmentToHtml(fragment: DocumentFragment): string {
  const wrapper = document.createElement("div");
  wrapper.appendChild(fragment);
  return wrapper.innerHTML;
}

function handleEnterInListItem(editor: HTMLElement, li: HTMLLIElement): boolean {
  const isChecklist = li.classList.contains(CHECK_ITEM_CLASS) || Boolean(li.parentElement?.classList.contains(CHECKLIST_CLASS));
  const text = li.textContent ?? "";
  if (isEmptyBlockText(text) && !li.querySelector("img")) {
    const list = li.parentElement;
    if (!list) return false;
    const paragraph = document.createElement("p");
    paragraph.innerHTML = "<br>";
    const allChildren = Array.from(list.children) as HTMLElement[];
    const liIndex = allChildren.indexOf(li);
    const followingSiblings = liIndex >= 0 ? allChildren.slice(liIndex + 1) : [];
    if (list.children.length <= 1) {
      list.replaceWith(paragraph);
    } else {
      li.remove();
      list.after(paragraph);
      if (followingSiblings.length) {
        const nextList = list.cloneNode(false) as HTMLElement;
        nextList.removeAttribute("start");
        followingSiblings.forEach((sibling) => nextList.appendChild(sibling));
        paragraph.after(nextList);
      }
    }
    placeCaretInsideEmptyBlock(paragraph);
    return true;
  }

  if (!isChecklist) {
    return false;
  }

  const selection = window.getSelection();
  let beforeHtml = "";
  let afterHtml = "";
  if (selection?.rangeCount) {
    const range = selection.getRangeAt(0).cloneRange();
    const startIsInsideLi = li.contains(range.startContainer);
    const beforeRange = document.createRange();
    beforeRange.selectNodeContents(li);
    if (startIsInsideLi) beforeRange.setEnd(range.startContainer, range.startOffset);
    else beforeRange.collapse(true);

    const afterRange = document.createRange();
    afterRange.selectNodeContents(li);
    if (startIsInsideLi) afterRange.setStart(range.endContainer, range.endOffset);
    else afterRange.collapse(false);

    const cleanFragment = (fragment: DocumentFragment) => {
      const wrapper = document.createElement("div");
      wrapper.appendChild(fragment);
      wrapper.querySelectorAll("input").forEach((input) => input.remove());
      return wrapper.innerHTML;
    };
    beforeHtml = cleanFragment(beforeRange.cloneContents());
    afterHtml = cleanFragment(afterRange.cloneContents());
  } else {
    beforeHtml = li.textContent ?? "";
  }
  const wasChecked = Boolean(li.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked);
  li.innerHTML = `<input type="checkbox"${wasChecked ? " checked" : ""}>${beforeHtml.trim() ? beforeHtml : "<br>"}`;

  const nextItem = createCheckItem("");
  nextItem.innerHTML = `<input type="checkbox">${afterHtml.trim() ? afterHtml : "<br>"}`;
  li.after(nextItem);
  placeCaretAfterCheckbox(nextItem);
  return true;
}

export function handleEditorEnter(editor: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !editor.contains(selection.anchorNode)) return false;
  const block = getCurrentBlock(editor);
  if (block?.closest("pre")) return false;

  if (!selection.isCollapsed) {
    selection.getRangeAt(0).deleteContents();
  }

  if (block?.tagName === "LI") {
    return handleEnterInListItem(editor, block as HTMLLIElement);
  }

  if (block && block !== editor && block.tagName !== "H1" && block.tagName !== "H2" && block.tagName !== "H3") {
    const before = document.createRange();
    before.selectNodeContents(block);
    before.setEnd(selection.getRangeAt(0).startContainer, selection.getRangeAt(0).startOffset);
    const prefix = before.toString();
    const fullText = block.textContent ?? "";
    const trigger = matchEnterListTrigger(fullText);
    if (trigger && isEmptyBlockText(prefix.replace(fullText.trim(), "")) && prefix.trim() === fullText.trim()) {
      const after = document.createRange();
      after.selectNodeContents(block);
      after.setStart(selection.getRangeAt(0).endContainer, selection.getRangeAt(0).endOffset);
      const trailingText = after.toString().trim();
      const restHtml = trigger.rest || (trailingText ? escapeHtml(trailingText) : "");
      if (trigger.kind === "check") {
        convertToChecklistFromBlock(editor, block, restHtml ? escapeHtml(restHtml) : "");
      } else if (trigger.kind === "ol") {
        const firstLi = replaceBlockWithList(editor, block, "ol", restHtml ? escapeHtml(restHtml) : "", trigger.start);
        if (restHtml) {
          const nextLi = document.createElement("li");
          nextLi.innerHTML = "<br>";
          firstLi.after(nextLi);
          placeCaretInsideEmptyBlock(nextLi);
        } else {
          placeCaretInsideEmptyBlock(firstLi);
        }
      } else {
        const firstLi = replaceBlockWithList(editor, block, "ul", restHtml ? escapeHtml(restHtml) : "");
        if (restHtml) {
          const nextLi = document.createElement("li");
          nextLi.innerHTML = "<br>";
          firstLi.after(nextLi);
          placeCaretInsideEmptyBlock(nextLi);
        } else {
          placeCaretInsideEmptyBlock(firstLi);
        }
      }
      return true;
    }
  }
  return false;
}

function cleanListItemInnerHtml(li: HTMLElement): string {
  const clone = li.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('input[type="checkbox"]').forEach((input) => input.remove());
  clone.classList.remove(CHECK_ITEM_CLASS, "is-checked");
  return clone.innerHTML.trim() || "<br>";
}

function getTopLevelListBlocks(editor: HTMLElement): HTMLElement[] {
  const selection = window.getSelection();
  const anchorBlock = getCurrentBlock(editor);
  if (!selection?.rangeCount || selection.isCollapsed) {
    if (anchorBlock === editor) return [];
    if (anchorBlock?.closest("ul, ol")) {
      const li = anchorBlock.tagName === "LI" ? anchorBlock : anchorBlock.closest("li");
      return li ? [li] : [];
    }
    return anchorBlock && anchorBlock !== editor ? [anchorBlock] : [];
  }
  const range = selection.getRangeAt(0).cloneRange();
  const blocks: HTMLElement[] = [];
  const allBlocks = Array.from(editor.querySelectorAll<HTMLElement>("li, p, div, h1, h2, h3, blockquote"));
  for (const candidate of allBlocks) {
    if (!editor.contains(candidate)) continue;
    if (candidate.tagName === "LI" && candidate.parentElement?.closest("li")) continue;
    if (!range.intersectsNode(candidate)) continue;
    if (candidate.tagName === "LI") {
      blocks.push(candidate);
    } else if (candidate.matches("p, h1, h2, h3") || (candidate.tagName === "DIV" && candidate.parentElement === editor)) {
      if (!candidate.querySelector("li")) blocks.push(candidate);
    }
  }
  if (!blocks.length && anchorBlock && anchorBlock !== editor) blocks.push(anchorBlock);
  return blocks;
}

export function toggleEditorListType(editor: HTMLElement, kind: "ul" | "ol" | "check"): void {
  normalizeListStructure(editor);
  const anchorBlock = getCurrentBlock(editor);
  const anchorItem = anchorBlock
    ? (anchorBlock.tagName === "LI" ? anchorBlock : anchorBlock.closest("li"))
    : null;
  const selection = window.getSelection();
  const hasNonCollapsedSelection = Boolean(selection?.rangeCount && !selection.isCollapsed);
  const anchorTopBlock = anchorItem
    ? anchorItem
    : !hasNonCollapsedSelection && anchorBlock && anchorBlock !== editor
      ? anchorBlock
      : null;
  const currentList = anchorItem?.parentElement as HTMLElement | null;
  const currentKind = !currentList
    ? null
    : currentList.tagName === "OL"
      ? "ol"
      : currentList.classList.contains(CHECKLIST_CLASS)
        ? "check"
        : "ul";

  const makeItem = (source: HTMLElement): HTMLLIElement => {
    const li = document.createElement("li");
    if (kind === "check") {
      li.className = CHECK_ITEM_CLASS;
      li.innerHTML = `<input type="checkbox">${cleanListItemInnerHtml(source)}`;
    } else {
      li.innerHTML = cleanListItemInnerHtml(source);
    }
    return li;
  };

  // Clicking the already-active list button exits that list back to normal paragraphs.
  if (currentList && currentKind === kind) {
    const selected = new Set(getTopLevelListBlocks(editor));
    const toUnwrap = Array.from(currentList.children).filter(
      (child): child is HTMLLIElement => child.tagName === "LI" && selected.has(child as HTMLElement),
    );
    if (!toUnwrap.length && anchorItem && anchorItem.parentElement === currentList) {
      toUnwrap.push(anchorItem as HTMLLIElement);
    }
    if (!toUnwrap.length) return;
    const paragraphs = toUnwrap.map((item) => {
      const p = document.createElement("p");
      p.innerHTML = kind === "check" ? cleanListItemInnerHtml(item) : (item.innerHTML || "<br>");
      item.replaceWith(p);
      return p;
    });
    const lastPara = paragraphs[paragraphs.length - 1];
    if (!currentList.children.length) currentList.remove();
    if (lastPara) placeCaretAtEnd(lastPara);
    normalizeListStructure(editor);
    return;
  }

  const selected = new Set(getTopLevelListBlocks(editor));
  const candidates: HTMLElement[] = [];
  if (selected.size) {
    for (const block of selected) if (!candidates.includes(block)) candidates.push(block);
  } else if (anchorTopBlock) {
    candidates.push(anchorTopBlock);
  }
  if (!candidates.length) {
    const fallbackP = document.createElement("p");
    fallbackP.innerHTML = "<br>";
    editor.appendChild(fallbackP);
    candidates.push(fallbackP);
  }

  const convertedLists = new Set<HTMLElement>();
  let targetCaretItem: HTMLLIElement | null = null;
  let index = 0;

  while (index < candidates.length) {
    const firstBlock = candidates[index];
    const firstUnit = firstBlock.tagName === "LI" && firstBlock.parentElement ? firstBlock.parentElement : firstBlock;
    if (convertedLists.has(firstUnit)) {
      index += 1;
      continue;
    }
    convertedLists.add(firstUnit);

    const newList = document.createElement(kind === "ol" ? "ol" : "ul");
    if (kind === "check") newList.classList.add(CHECKLIST_CLASS);
    let caretInGroup: HTMLLIElement | null = null;

    if (firstUnit.tagName === "UL" || firstUnit.tagName === "OL") {
      for (const item of Array.from(firstUnit.children)) {
        if (item.tagName !== "LI") continue;
        const li = makeItem(item as HTMLElement);
        if (item === anchorItem && !caretInGroup) caretInGroup = li;
        newList.appendChild(li);
      }
      firstUnit.replaceWith(newList);
      index += 1;
    } else {
      // Merge consecutive non-list sibling blocks into this list.
      const group: HTMLElement[] = [];
      let scan = index;
      let prevBlock: HTMLElement | null = null;
      while (scan < candidates.length) {
        const next = candidates[scan];
        if (next.tagName === "LI" || next.parentElement !== firstBlock.parentElement) break;
        if (prevBlock && prevBlock.nextSibling !== next) break;
        group.push(next);
        prevBlock = next;
        scan += 1;
      }
      firstBlock.replaceWith(newList);
      for (const itemBlock of group) {
        const li = makeItem(itemBlock);
        if (itemBlock === firstBlock) caretInGroup = li;
        newList.appendChild(li);
        itemBlock.remove();
      }
      index = Math.max(index + 1, scan);
    }

    if (!targetCaretItem) targetCaretItem = caretInGroup ?? (newList.firstElementChild as HTMLLIElement | null);
  }

  if (targetCaretItem) placeCaretAtEnd(targetCaretItem);
  normalizeListStructure(editor);
}

export function toggleChecklistInEditor(editor: HTMLElement) {
  toggleEditorListType(editor, "check");
}

export function applyImagePresentation(image: HTMLImageElement, widthPercent: number, align: "left" | "center" | "right") {
  const clamped = Math.max(25, Math.min(100, Math.round(widthPercent)));
  image.style.width = `${clamped}%`;
  image.style.maxWidth = "100%";
  image.setAttribute("data-align", align);
  image.style.marginLeft = align === "right" ? "auto" : align === "center" ? "auto" : "0";
  image.style.marginRight = align === "left" ? "0" : "auto";
}
