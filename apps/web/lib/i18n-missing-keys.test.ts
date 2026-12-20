import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { expect, test } from "vitest";

const root = join(__dirname, "..");
const files = ["app", "components", "lib"].flatMap((dir) =>
  readdirSync(join(root, dir), { recursive: true, encoding: "utf8" }).map((name) => dir + "/" + name.replaceAll("\\", "/")),
).filter((path) => !path.includes("/design/") && !/\.(test|spec)\./.test(path));

function check(paths: string[], inspect: (node: ts.Node) => string | undefined) {
  const problems: string[] = [];
  for (const path of paths) {
    const file = ts.createSourceFile(path, readFileSync(join(root, path), "utf8"), ts.ScriptTarget.Latest, true);
    function visit(node: ts.Node) {
      const issue = inspect(node);
      if (issue) problems.push(path + ":" + (file.getLineAndCharacterOfPosition(node.getStart()).line + 1) + " " + issue);
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
  expect(paths.length).toBeGreaterThan(0);
  expect(problems).toEqual([]);
}

function hasHindi(en: string, hi: string) {
  if (!hi.trim()) return false;
  if (en === hi && ["CERT-In", "WhatsApp", "New Age", "SMS"].includes(en)) return true;
  return !/[A-Za-z]/.test(en.replace(/\{\w+\}/g, "")) || /(?=\p{Script=Devanagari})\p{Letter}/u.test(hi);
}

test("every English pair has Hindi copy", () => {
  check(files.filter((p) => /(-copy|\/messages)\.ts$/.test(p)), (node) => {
    if (!ts.isArrayLiteralExpression(node) || node.elements.length !== 2) return;
    const [en, hi] = node.elements;
    if (!en || !hi || !ts.isStringLiteralLike(en)) return;
    // This map lists workflow outcomes, not translations.
    if (ts.isPropertyAssignment(node.parent) && ts.isVariableDeclaration(node.parent.parent.parent)
        && node.parent.parent.parent.name.getText() === "OUTCOMES_BY_KIND") return;
    if (!ts.isStringLiteralLike(hi) || !hasHindi(en.text, hi.text)) return node.getText();
  });
});

function properties(node: ts.ObjectLiteralExpression) {
  const values = new Map<string, ts.Node>();
  for (const p of node.properties) {
    if (!p.name) continue;
    const key = ts.isComputedPropertyName(p.name) ? p.name.getText() : p.name.text;
    values.set(key, ts.isPropertyAssignment(p) ? p.initializer : p);
  }
  return values;
}

test("English and Hindi copy objects have matching keys and Hindi strings", () => {
  check(files.filter((p) => /\.tsx?$/.test(p)), (node) => {
    if (!ts.isObjectLiteralExpression(node)) return;
    const props = properties(node);
    const en = props.get("en");
    const hi = props.get("hi");
    if (!en || !hi || !ts.isObjectLiteralExpression(en) || !ts.isObjectLiteralExpression(hi)) return;
    const english = properties(en);
    const hindi = properties(hi);
    for (const key of new Set([...english.keys(), ...hindi.keys()])) {
      const a = english.get(key);
      const b = hindi.get(key);
      if (!a || !b) return "Missing " + (a ? "hi." : "en.") + key;
      if (ts.isStringLiteralLike(b) && !hasHindi(ts.isStringLiteralLike(a) ? a.text : "", b.text)) return "Invalid hi." + key;
    }
  });
});

function literal(value?: ts.Node): string | undefined {
  if (!value) return;
  if (ts.isJsxExpression(value) || ts.isParenthesizedExpression(value)) return literal(value.expression);
  if (ts.isConditionalExpression(value)) return literal(value.whenTrue) ?? literal(value.whenFalse);
  if (ts.isBinaryExpression(value) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(value.operatorToken.kind)) return literal(value.right);
  if (ts.isTemplateExpression(value)) return literal(value.head) ?? value.templateSpans.map((s) => literal(s.literal)).find(Boolean);
  if (ts.isJsxText(value) || ts.isStringLiteralLike(value) || ts.isTemplateLiteralToken(value)) {
    const text = value.text.trim();
    if (/[A-Za-z]/.test(text) && !["New Age", "/claim", "NA-27-000123"].includes(text)) return text;
  }
}

test("R1 JSX uses copy keys for visible words and accessible names", () => {
  check(files.filter((p) => p.endsWith(".tsx")), (node) => {
    let value: ts.Node | undefined;
    if (ts.isJsxText(node)) value = node;
    if (ts.isJsxAttribute(node) && ["aria-label", "title", "placeholder", "alt"].includes(node.name.getText())) value = node.initializer;
    if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent)) value = node;
    return literal(value);
  });
});
