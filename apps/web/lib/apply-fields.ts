// Which fields of a form are asked, given the answers so far. No server import: the autosave component uses it too.

export type Condition = { field: string; value: string };

/** A field with no condition is asked; one with conditions is asked when any of them names an asked field that holds that value. */
export function shownKeys(fields: { key: string; show_if: Condition[] }[], value: (key: string) => string): Set<string> {
  const shown = new Set<string>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const f of fields) {
      if (shown.has(f.key)) continue;
      if (f.show_if.length === 0 || f.show_if.some((c) => shown.has(c.field) && value(c.field) === c.value)) {
        shown.add(f.key);
        grew = true;
      }
    }
  }
  return shown;
}

/**
 * What one page draws of its fields. A condition on a field with no box on this page (another page, or a locked answer that
 * is only read) is settled now; one on a box of this page is followed as it is typed.
 */
export function drawn<F extends { key: string; locked?: boolean; show_if: Condition[] }>(page: F[], shown: Set<string>, value: (key: string) => unknown): { field: F; when: Condition[] | null; hidden: boolean }[] {
  const boxed = new Set(page.filter((f) => !f.locked).map((f) => f.key));
  return page.flatMap((field) => {
    if (field.locked) return shown.has(field.key) ? [{ field, when: null, hidden: false }] : [];
    const settled = field.show_if.length === 0 || field.show_if.some((c) => !boxed.has(c.field) && shown.has(c.field) && value(c.field) === c.value);
    const when = field.show_if.filter((c) => boxed.has(c.field));
    if (!settled && when.length === 0) return [];
    return [{ field, when: settled ? null : when, hidden: !settled && !shown.has(field.key) }];
  });
}
