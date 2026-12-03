import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

/**
 * `database.transaction(callback)` returns a function and runs nothing until
 * that function is called. `await database.transaction(async () => { ... })`
 * without the trailing `()` awaits the function itself: the callback never
 * runs and nothing is written, with no error. That is how on-demand video
 * imports silently stopped adding videos (so the Alexa video skill couldn't
 * play anything new). A transaction must be called where it is made, or kept
 * in a variable to call later.
 */
function uncalledTransactions(root: string): string[] {
  const found: string[] = [];
  const files = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
  for (const file of files) {
    const path = join(root, file);
    const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "transaction") {
        const parent = node.parent;
        const called = ts.isCallExpression(parent) && parent.expression === node;
        const kept = ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent);
        if (!called && !kept) {
          const { line } = source.getLineAndCharacterOfPosition(node.getStart());
          found.push(`${relative(root, path).replaceAll("\\", "/")}:${line + 1}`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

describe("database transactions", () => {
  test("every transaction made in place is also called", () => {
    expect(uncalledTransactions(import.meta.dir)).toEqual([]);
  });
});
