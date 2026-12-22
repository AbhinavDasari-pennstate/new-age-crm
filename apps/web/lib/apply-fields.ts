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
