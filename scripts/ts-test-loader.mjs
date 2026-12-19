// Lets `node --test` run the project's TypeScript tests with no extra
// dependencies: .ts files are transpiled with the project's own `typescript`
// package, extensionless relative imports resolve to .ts, and the
// "server-only" marker package is stubbed (it only matters inside Next).
//
//   node --import ./scripts/ts-test-loader.mjs --test "lib/**/*.test.ts"
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".")) {
        for (const ext of [".ts", ".tsx", "/index.ts"]) {
          try {
            return nextResolve(specifier + ext, context);
          } catch {
            // try the next extension
          }
        }
      }
      throw err;
    }
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && /\.tsx?$/.test(url)) {
      const fileName = fileURLToPath(url);
      const { outputText } = ts.transpileModule(readFileSync(fileName, "utf8"), {
        fileName,
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
      });
      return { format: "module", source: outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
