import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const { renderToStaticMarkup } = require("react-dom/server");
const source = readFileSync(new URL("../app/components/scene-background.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  fileName: "scene-background.tsx",
}).outputText;

function render(source, loaded, ready = false) {
  const exports = {};
  runInNewContext(compiled, {
    exports,
    require(name) {
      if (name === "react") return { useEffect() {}, useState: () => [loaded, () => {}] };
      if (name === "@/lib/scene-preload") return { isSceneImageReady: () => ready };
      if (name === "@/lib/performance") return {};
      if (name === "react/jsx-runtime") return require(name);
      throw new Error(`Unexpected scene test dependency: ${name}`);
    },
  });
  return renderToStaticMarkup(exports.SceneBackground({ source, preview: "/preview.svg" }));
}

test("the last decoded scene remains present until its replacement is ready", () => {
  const loaded = { source: "/old-full.svg", fade: false };
  const pending = render("/new-full.svg", loaded);
  assert.match(pending, /old-full\.svg/);
  assert.doesNotMatch(pending, /new-full\.svg/);
  const ready = render("/new-full.svg", loaded, true);
  assert.match(ready, /new-full\.svg/);
  assert.doesNotMatch(ready, /old-full\.svg/);
});

test("an initial scene uses just its own preview before it has decoded", () => {
  const pending = render("/new-full.svg", { source: "", fade: false });
  assert.match(pending, /preview\.svg/);
  assert.doesNotMatch(pending, /new-full\.svg|old-full\.svg/);
});
