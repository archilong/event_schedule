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

export function syncCheckboxStates(root: ParentNode) {
  root.querySelectorAll<HTMLInputElement>("input[type='checkbox']").forEach((input) => {
    if (input.checked) {
      input.setAttribute("checked", "");
      input.closest("li")?.classList.add("is-checked");
    } else {
      input.removeAttribute("checked");
      input.closest("li")?.classList.remove("is-checked");
    }
    const parentList = input.closest("ul");
    if (parentList) parentList.classList.add(CHECKLIST_CLASS);
    input.closest("li")?.classList.add(CHECK_ITEM_CLASS);
  });
}

export function serializeEditorHtml(editor: HTMLElement): string {
  const working = editor.cloneNode(true) as HTMLElement;
  working.querySelectorAll("[data-note-editor-ui]").forEach((node) => node.remove());
  working.querySelectorAll(".note-img-selected").forEach((node) => node.classList.remove("note-img-selected"));
  working.querySelectorAll("*").forEach((node) => {
    node.removeAttribute("contenteditable");
    if (node.getAttribute("style") === "") node.removeAttribute("style");
  });
  syncCheckboxStates(working);
  working.querySelectorAll<HTMLUListElement>(`ul.${CHECKLIST_CLASS}`).forEach((list) => {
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
  li.innerHTML = `<input type="checkbox">${beforeHtml.trim() ? beforeHtml : "<br>"}`;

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

export function toggleChecklistInEditor(editor: HTMLElement) {
  const list = getCurrentBlock(editor)?.closest("ul") as HTMLElement | null;
  if (list?.classList.contains(CHECKLIST_CLASS)) {
    document.execCommand("insertUnorderedList");
    const afterList = getCurrentBlock(editor)?.closest("ul") as HTMLElement | null;
    if (!afterList || afterList !== list) {
      const newList = afterList ?? list;
      if (newList) {
        newList.classList.remove(CHECKLIST_CLASS);
        newList.querySelectorAll("input[type='checkbox']").forEach((input) => input.remove());
        newList.querySelectorAll("li").forEach((li) => li.classList.remove(CHECK_ITEM_CLASS, "is-checked"));
      }
    }
    return;
  }

  const currentLi = getCurrentBlock(editor);
  const existingList = currentLi?.closest("ul, ol") as HTMLElement | null;
  if (existingList && existingList.parentElement) {
    const checklist = document.createElement("ul");
    checklist.className = CHECKLIST_CLASS;
    existingList.querySelectorAll(":scope > li").forEach((li) => {
      const next = createCheckItem(li.innerHTML);
      if (li.classList.contains("is-checked")) {
        const input = next.querySelector("input")!;
        input.checked = true;
        next.classList.add("is-checked");
        input.setAttribute("checked", "");
      }
      checklist.appendChild(next);
    });
    existingList.replaceWith(checklist);
    const targetLi = checklist.querySelector("li");
    if (targetLi) placeCaretAtEnd(targetLi);
    return;
  }

  const block = getCurrentBlock(editor);
  const html = block && block !== editor ? block.innerHTML : "";
  convertToChecklistFromBlock(editor, block && block !== editor ? block : null, html && html !== "<br>" ? html : "");
}

export function applyImagePresentation(image: HTMLImageElement, widthPercent: number, align: "left" | "center" | "right") {
  const clamped = Math.max(25, Math.min(100, Math.round(widthPercent)));
  image.style.width = `${clamped}%`;
  image.style.maxWidth = "100%";
  image.setAttribute("data-align", align);
  image.style.marginLeft = align === "right" ? "auto" : align === "center" ? "auto" : "0";
  image.style.marginRight = align === "left" ? "0" : "auto";
}
