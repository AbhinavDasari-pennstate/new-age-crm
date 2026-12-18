// Joins class names and drops empty values. Later classes do not override earlier ones,
// so pass layout overrides through dedicated props where a component needs them.
export function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}
