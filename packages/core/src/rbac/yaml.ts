// A strict YAML subset parser for rbac.yaml. No dependency is installed for this on purpose.
//
// Supported: block maps, block lists, `- key: value` list items, plain and quoted scalars,
// comments, `{}`, `[]` and one-line flow lists of scalars.
// Rejected with a line number: tabs, duplicate keys, anchors, aliases, tags, block scalars,
// non-empty flow maps, odd indentation. rbac.yaml is the one input, so a parse error is a
// bug in the file, never something to guess around.

export type YamlValue = string | number | boolean | null | YamlValue[] | { [key: string]: YamlValue };

type Line = { n: number; indent: number; text: string };

function fail(n: number, message: string): never {
  throw new Error(`rbac.yaml: line ${n}: ${message}`);
}

// Remove a trailing comment (a `#` at the start or after whitespace, outside quotes).
function stripComment(raw: string): string {
  let quote: string | null = null;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i] as string;
    if (quote) {
      if (c === quote) {
        if (quote === "'" && raw[i + 1] === "'") i++;
        else quote = null;
      } else if (quote === '"' && c === "\\") i++;
    } else if ((c === "'" || c === '"') && (i === 0 || /[\s[,{:]/.test(raw[i - 1] as string))) {
      quote = c;
    } else if (c === "#" && (i === 0 || /\s/.test(raw[i - 1] as string))) {
      return raw.slice(0, i);
    }
  }
  return raw;
}

function tokenise(src: string): Line[] {
  const lines: Line[] = [];
  src.split(/\r?\n/).forEach((raw, i) => {
    const n = i + 1;
    const lead = /^[ \t]*/.exec(raw)?.[0] ?? "";
    if (lead.includes("\t")) fail(n, "tabs are not allowed in indentation");
    const text = stripComment(raw).trimEnd();
    if (text.trim() === "") return;
    lines.push({ n, indent: lead.length, text: text.slice(lead.length) });
  });
  return lines;
}

// Index of the `:` that ends a map key: followed by a space or the end of the line.
function keyColon(text: string): number {
  if (/^['"\[{]/.test(text)) return -1;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === ":" && (i === text.length - 1 || text[i + 1] === " ")) return i;
  }
  return -1;
}

function unquote(n: number, text: string): string {
  const q = text[0] as string;
  let out = "";
  let i = 1;
  for (; i < text.length; i++) {
    const c = text[i] as string;
    if (q === "'" && c === "'") {
      if (text[i + 1] === "'") { out += "'"; i++; continue; }
      break;
    }
    if (q === '"' && c === '"') break;
    if (q === '"' && c === "\\") {
      const e = text[++i];
      out += e === "n" ? "\n" : e === "t" ? "\t" : (e ?? "");
      continue;
    }
    out += c;
  }
  if (i >= text.length) fail(n, "unterminated quoted string");
  if (text.slice(i + 1).trim() !== "") fail(n, "unexpected text after a quoted string");
  return out;
}

function splitFlow(n: number, inner: string): string[] {
  const parts: string[] = [];
  let buf = "";
  let quote: string | null = null;
  for (const c of inner) {
    if (quote) {
      buf += c;
      if (c === quote) quote = null;
    } else if (c === "'" || c === '"') {
      quote = c;
      buf += c;
    } else if (c === ",") {
      parts.push(buf.trim());
      buf = "";
    } else buf += c;
  }
  if (quote) fail(n, "unterminated quoted string");
  if (buf.trim() !== "") parts.push(buf.trim());
  return parts;
}

function scalar(n: number, text: string): YamlValue {
  const t = text.trim();
  if (t[0] === "'" || t[0] === '"') return unquote(n, t);
  if (t[0] === "&") fail(n, "anchors are not supported");
  if (t[0] === "*") fail(n, "aliases are not supported");
  if (t[0] === "!") fail(n, "tags are not supported");
  if (t[0] === "|" || t[0] === ">") fail(n, "block scalars are not supported");
  if (t === "{}") return {};
  if (t === "[]") return [];
  if (t[0] === "{") fail(n, "non-empty flow maps are not supported");
  if (t[0] === "[") {
    if (!t.endsWith("]")) fail(n, "flow list must close on the same line");
    return splitFlow(n, t.slice(1, -1)).map((p) => scalar(n, p));
  }
  if (t === "true") return true;
  if (t === "false") return false;
  if (t === "null" || t === "~") return null;
  if (/^-?(0|[1-9]\d*)$/.test(t)) return Number(t);
  return t;
}

class Parser {
  private i = 0;
  constructor(private readonly lines: Line[]) {}

  parseDocument(): YamlValue {
    if (this.lines.length === 0) return {};
    const first = this.lines[0] as Line;
    if (first.indent !== 0) fail(first.n, "the document must start at column 0");
    const value = this.block(0);
    const extra = this.lines[this.i];
    if (extra) fail(extra.n, "unexpected content");
    return value;
  }

  private block(indent: number): YamlValue {
    const line = this.lines[this.i] as Line;
    return /^-(\s|$)/.test(line.text) ? this.list(indent) : this.map(indent);
  }

  private map(indent: number): { [key: string]: YamlValue } {
    const out: { [key: string]: YamlValue } = {};
    while (this.i < this.lines.length) {
      const line = this.lines[this.i] as Line;
      if (line.indent < indent) break;
      if (line.indent > indent) fail(line.n, "unexpected indentation");
      if (/^-(\s|$)/.test(line.text)) fail(line.n, "a list item cannot sit among map keys");
      const colon = keyColon(line.text);
      if (colon <= 0) fail(line.n, "expected `key: value`");
      const key = line.text.slice(0, colon).trim();
      if (Object.prototype.hasOwnProperty.call(out, key)) fail(line.n, `duplicate key ${key}`);
      const rest = line.text.slice(colon + 1).trim();
      this.i++;
      if (rest !== "") {
        const value = scalar(line.n, rest);
        const next = this.lines[this.i];
        if (next && next.indent > indent) fail(next.n, "unexpected indentation under a scalar value");
        out[key] = value;
      } else {
        const next = this.lines[this.i];
        if (next && next.indent > indent) out[key] = this.block(next.indent);
        else out[key] = null;
      }
    }
    return out;
  }

  private list(indent: number): YamlValue[] {
    const out: YamlValue[] = [];
    while (this.i < this.lines.length) {
      const line = this.lines[this.i] as Line;
      if (line.indent < indent) break;
      if (line.indent > indent) fail(line.n, "unexpected indentation");
      if (!/^-(\s|$)/.test(line.text)) break;
      const rest = line.text.slice(1).trim();
      if (rest === "") {
        this.i++;
        const next = this.lines[this.i];
        if (!next || next.indent <= indent) fail(line.n, "empty list item");
        out.push(this.block(next.indent));
      } else if (keyColon(rest) > 0) {
        // `- key: value` opens a map whose other keys sit at the column of `key`.
        const col = indent + (line.text.length - line.text.slice(1).trimStart().length);
        this.lines[this.i] = { n: line.n, indent: col, text: rest };
        out.push(this.map(col));
      } else {
        const value = scalar(line.n, rest);
        this.i++;
        const next = this.lines[this.i];
        if (next && next.indent > indent) fail(next.n, "unexpected indentation under a scalar list item");
        out.push(value);
      }
    }
    return out;
  }
}

export function parseYaml(src: string): YamlValue {
  return new Parser(tokenise(src)).parseDocument();
}
