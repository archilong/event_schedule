import type { Tag } from "../types";

function tagTimestamp(tag: Tag) {
  const parsed = Date.parse(tag.created_at);
  return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
}

export function compareTags(left: Tag, right: Tag) {
  return (
    tagTimestamp(left) - tagTimestamp(right)
    || left.name.localeCompare(right.name, "zh-CN")
    || left.id.localeCompare(right.id)
  );
}

export function sortTags(tags: Tag[]) {
  return [...tags].sort(compareTags);
}

export function groupTags(tags: Tag[]) {
  const sorted = sortTags(tags);
  const parents = sorted.filter((tag) => !tag.parent_id);
  const parentIds = new Set(parents.map((tag) => tag.id));
  const childrenByParent = new Map<string, Tag[]>();
  for (const tag of sorted) {
    if (!tag.parent_id) continue;
    childrenByParent.set(tag.parent_id, [...(childrenByParent.get(tag.parent_id) ?? []), tag]);
  }
  const orphanChildren = sorted.filter((tag) => tag.parent_id && !parentIds.has(tag.parent_id));
  return { parents, childrenByParent, orphanChildren };
}
