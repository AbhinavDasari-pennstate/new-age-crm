import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export type Migration = { name: string; sql: string };
export type Finding = { file: string; line: number; rule: string; message: string };

// Schemas PostgREST can reach. Materialised views have no RLS, so none may live here.
const EXPOSED_SCHEMAS = ["public", "api", "graphql_public"];

// P2 and P3 tables (blueprint 1.3). Migrations never grant on them or turn RLS off for them.
const PROTECTED_TABLES = [
  "leads", "lead_contact", "lead_sensitive", "applicants", "applicant_sensitive",
  "guardians", "academic_records", "documents", "interactions", "payments",
  "applications", "application_status_history", "offers", "refunds",
  "merit_list_entries", "waitlist_entries", "seat_allocations",
];

type Statement = { text: string; line: number };

// Split SQL into statements on ";" outside comments, quotes and dollar-quoted bodies.
// Comments are dropped; string and function bodies are kept, so SQL built inside a
// function body is checked too. Whitespace is collapsed.
function splitStatements(sql: string): Statement[] {
  const out: Statement[] = [];
  let buf = "";
  let line = 1;
  let startLine = 0;
  const add = (s: string) => {
    if (startLine === 0 && s.trim() !== "") startLine = line;
    buf += s;
  };
  const flush = () => {
    const text = buf.replace(/\s+/g, " ").trim();
    if (text) out.push({ text, line: startLine });
    buf = "";
    startLine = 0;
  };
  let i = 0;
  while (i < sql.length) {
    const c = sql[i] as string;
    const rest = sql.slice(i);
    if (rest.startsWith("--")) {
      const end = sql.indexOf("\n", i);
      i = end === -1 ? sql.length : end;
    } else if (rest.startsWith("/*")) {
      let depth = 0;
      let j = i;
      while (j < sql.length) {
        if (sql.startsWith("/*", j)) { depth++; j += 2; }
        else if (sql.startsWith("*/", j)) { depth--; j += 2; if (depth === 0) break; }
        else { if (sql[j] === "\n") line++; j++; }
      }
      add(" ");
      i = j;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === c && sql[j + 1] === c) j += 2;
        else if (sql[j] === c) { j++; break; }
        else j++;
      }
      const chunk = sql.slice(i, j);
      add(chunk);
      line += chunk.split("\n").length - 1;
      i = j;
    } else if (c === "$" && /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.test(rest)) {
      const tag = (/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(rest) as RegExpExecArray)[0];
      const close = sql.indexOf(tag, i + tag.length);
      const j = close === -1 ? sql.length : close + tag.length;
      const chunk = sql.slice(i, j);
      add(chunk);
      line += chunk.split("\n").length - 1;
      i = j;
    } else if (c === ";") {
      flush();
      i++;
    } else {
      if (c === "\n") line++;
      add(c);
      i++;
    }
  }
  flush();
  return out;
}

const unquote = (s: string) => s.replace(/"/g, "");
const lastPart = (s: string) => unquote(s).split(".").pop() as string;

const INVOKER_ON = /\bsecurity_invoker\s*(?:=\s*(?:true|on|1|'true'|'on'|'1'))?\s*[,)]/i;
const INVOKER_OFF = /\bsecurity_invoker\s*=\s*(?:false|off|0|'false'|'off'|'0')/i;

export function lintMigrations(migrations: Migration[]): Finding[] {
  const findings: Finding[] = [];
  const byName = new Map(migrations.map((m) => [m.name, m.sql]));

  for (const m of migrations) {
    const add = (s: Statement, rule: string, message: string) =>
      findings.push({ file: m.name, line: s.line, rule, message });
    const twoStep = /--\s*two-step:\s*(\S+\.sql)/i.exec(m.sql)?.[1];

    for (const s of splitStatements(m.sql)) {
      // Plain views must be security_invoker, or they bypass the caller's RLS.
      const views = [...s.text.matchAll(/\bcreate\s+(?:or\s+replace\s+)?(?:(?:temp|temporary)\s+)?(?:recursive\s+)?view\s+(?:if\s+not\s+exists\s+)?([^\s(]+)/gi)];
      if (views.length > 0) {
        views.forEach((v, n) => {
          const from = (v.index ?? 0) + v[0].length;
          const to = views[n + 1]?.index ?? s.text.length;
          if (!INVOKER_ON.test(s.text.slice(from, to))) {
            add(s, "view-security-invoker", `view ${unquote(v[1] as string)} must be created with (security_invoker = true)`);
          }
        });
      } else if (/\balter\s+view\b/i.test(s.text) && INVOKER_OFF.test(s.text)) {
        add(s, "view-security-invoker", "security_invoker must not be turned off on a view");
      }

      // Materialised views have no RLS, so they stay out of exposed schemas.
      for (const mv of s.text.matchAll(/\bcreate\s+materialized\s+view\s+(?:if\s+not\s+exists\s+)?([^\s(]+)/gi)) {
        const parts = unquote(mv[1] as string).split(".");
        const schema = parts.length > 1 ? (parts[0] as string).toLowerCase() : "public";
        if (EXPOSED_SCHEMAS.includes(schema)) {
          add(s, "matview-exposed-schema", `materialized view ${unquote(mv[1] as string)} is in exposed schema ${schema}; use a private schema`);
        }
      }
      const moved = /\balter\s+materialized\s+view\s+(?:if\s+exists\s+)?\S+\s+set\s+schema\s+(\S+)/i.exec(s.text);
      if (moved && EXPOSED_SCHEMAS.includes(unquote(moved[1] as string).toLowerCase())) {
        add(s, "matview-exposed-schema", `materialized view moved into exposed schema ${unquote(moved[1] as string)}`);
      }

      // No grants on P2 or P3 tables; access goes through api functions only.
      const grant = /\bgrant\s+(.+?)\s+on\s+(.+?)\s+to\s+/i.exec(s.text);
      if (grant) {
        const object = (grant[2] as string).replace(/^table\s+/i, "");
        if (!/^(function|procedure|routine|schema|sequence|all|type|domain|database|language|foreign|large|tablespace|parameter)\b/i.test(object)) {
          const hit = object.split(",").map((n) => lastPart(n.trim()).toLowerCase()).filter((n) => PROTECTED_TABLES.includes(n));
          if (hit.length > 0) add(s, "grant-protected-table", `grant on protected table ${hit.join(", ")}`);
        }
      }
      const rls = /\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(\S+)\s+(?:disable|no\s+force)\s+row\s+level\s+security/i.exec(s.text);
      if (rls && PROTECTED_TABLES.includes(lastPart(rls[1] as string).toLowerCase())) {
        add(s, "rls-disabled-protected-table", `row level security turned off for protected table ${lastPart(rls[1] as string)}`);
      }

      // drop column needs a two-step plan: an earlier migration deprecated the column.
      const alter = /\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(\S+)\s+(.*)$/i.exec(s.text);
      if (alter) {
        const table = lastPart(alter[1] as string);
        const drops = [...(alter[2] as string).matchAll(/\bdrop\s+(?!constraint\b|default\b|not\b|expression\b|identity\b)(?:column\s+)?(?:if\s+exists\s+)?([^\s,;]+)/gi)];
        for (const d of drops) {
          const column = unquote(d[1] as string);
          const problem = twoStepProblem(m.name, twoStep, table, column, byName);
          if (problem) add(s, "drop-column-two-step", `drop column ${table}.${column}: ${problem}`);
        }
      }
    }
  }
  return findings;
}

function twoStepProblem(current: string, ref: string | undefined, table: string, column: string, files: Map<string, string>): string | null {
  if (!ref) return "add a '-- two-step: <earlier migration file>' line naming the migration that deprecated it";
  const earlier = files.get(ref);
  if (earlier === undefined) return `two-step file ${ref} does not exist`;
  if (!(ref < current)) return `two-step file ${ref} must be an earlier migration`;
  const deprecated = new RegExp(`comment\\s+on\\s+column\\s+(?:\\w+\\.)?${table}\\.${column}\\s+is\\s+'deprecated`, "i");
  if (!deprecated.test(earlier.replace(/"/g, ""))) {
    return `${ref} has no "comment on column ${table}.${column} is 'deprecated...'"`;
  }
  return null;
}

function main(argv: string[]): number {
  const dir = argv[0];
  if (!dir || !existsSync(dir)) {
    console.error("usage: lint-migrations <migrations-dir> (directory must exist)");
    return 2;
  }
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const findings = lintMigrations(files.map((name) => ({ name, sql: readFileSync(join(dir, name), "utf8") })));
  for (const f of findings) console.log(`${f.file}:${f.line}: [${f.rule}] ${f.message}`);
  console.log(findings.length === 0 ? `OK: ${files.length} migrations checked` : `FAIL: ${findings.length} finding(s) in ${files.length} migrations`);
  return findings.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2)));
}
