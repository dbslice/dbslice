// Check the source tree against the dbslice architecture rules.
//
// main inspects imports, plot lifecycles and scheduling, then checks the
// static import graph for cycles. Use --json for machine-readable findings.

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "acorn";
import { plotDefinitions } from "../src/plot/getComponentFromType.js";

const rootDir = process.cwd();
const srcDir = path.join(rootDir, "src");
const args = new Set(process.argv.slice(2));
const jsonMode = args.has("--json");
const includeAllowlisted = args.has("--include-allowlisted");

const moduleReferences = new Set([
  "ImportDeclaration",
  "ExportAllDeclaration",
  "ExportNamedDeclaration",
  "ImportExpression",
]);

const allowlistedByRule = {
  "no-raw-raf-in-plot": new Set(["src/plot/Plot.js"]),
};

const registeredTypes = new Set(plotDefinitions.map(definition => definition.type));

const allowedCorePlotImports = new Set([
  "Plot.js",
  "SvgPlotBase.js",
  "WebGLPlotBase.js",
  "getComponentFromType.js",
  "validatePlot.js",
  "plotSchema.js",
  "filterPlots.js",
]);

const domSelectorMethods = new Set([
  "select",
  "selectAll",
  "querySelector",
  "querySelectorAll",
  "getElementById",
]);

async function main() {
  const files = await collectSourceFiles(srcDir);
  const imports = new Map();
  const violations = [];
  const allowlisted = [];

  for (const filePath of files) {
    const fileText = await readFile(filePath, "utf8");
    const relativePath = path.relative(rootDir, filePath);
    const ast = parse(fileText, {
      ecmaVersion: "latest",
      sourceType: "module",
      locations: true,
    });

    const report = (node, ruleId, message) => {
      const finding = makeFinding(relativePath, node, ruleId, message);
      if (allowlistedByRule[ruleId]?.has(relativePath)) {
        allowlisted.push(finding);
        return;
      }
      violations.push(finding);
    };

    const edges = checkImportBoundaries(relativePath, ast, report);
    imports.set(relativePath, { edges, report });
    if (relativePath.startsWith("src/core/composition/")) {
      walkAst(ast, node => {
        if (registeredTypes.has(getStaticText(node))) {
          report(
            node,
            "composition-no-plot-types",
            "Delegate plot-specific decisions to the definition.",
          );
        }
      });
    }
    checkAwaitRequestUpdate(relativePath, ast, report);
    checkRawRequestAnimationFrame(relativePath, ast, report);
    checkBoardModalDom(relativePath, ast, report);
    checkPlotLifecycle(relativePath, ast, report);
  }
  checkImportCycles(imports);

  if (jsonMode) {
    const result = {
      violations,
      allowlisted: includeAllowlisted ? allowlisted : [],
    };
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  } else {
    violations.forEach((finding) => {
      process.stdout.write(formatFinding(finding) + "\n");
    });
    if (includeAllowlisted) {
      allowlisted.forEach((finding) => {
        process.stdout.write(`${formatFinding(finding)} allowlisted\n`);
      });
    }
    if (!violations.length) {
      process.stdout.write("Architecture check passed.\n");
    }
  }

  process.exitCode = violations.length ? 1 : 0;
}

async function collectSourceFiles(dir) {
  const files = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectSourceFiles(fullPath)));
      continue;
    }
    if (entry.isFile() && fullPath.endsWith(".js")) {
      files.push(fullPath);
    }
  }
  return files;
}

function checkImportBoundaries(relativePath, ast, report) {
  const edges = [];
  const plotDefinition = relativePath.startsWith("src/plot/") &&
    registeredTypes.has(path.basename(relativePath, ".js"));
  walkAst(ast, (node) => {
    if (!moduleReferences.has(node.type)) {
      return;
    }
    const source = node.source?.value;
    if (typeof source !== "string") {
      return;
    }

    const target = source.startsWith(".")
      ? path.join(path.dirname(relativePath), source)
      : source;
    if (source.startsWith(".") && node.type !== "ImportExpression") {
      edges.push({ target, node: node.source });
    }
    if (target === "src/plot/getComponentFromType.js" &&
      (plotDefinition || relativePath.startsWith("src/core/services/"))) {
      report(
        node.source,
        "no-registry-import",
        "Keep registry lookup outside plot definitions and services.",
      );
    }
    const hostImport = target === "src/index.js" || target.startsWith("src/core/")
      || target.startsWith("src/plot/") || target.startsWith("integrations/")
      || /^(board-box|dbslice|obsidian|markdown-it)(\/|$)/.test(target);
    // Only expose the drawing API to standalone entry points and figure hosts.
    const fromPlot = target.startsWith("src/plot/");
    const rendererExport = relativePath === "src/renderers/index.js" && fromPlot &&
      node.type === "ExportNamedDeclaration" &&
      node.specifiers.every(spec => spec.local.name === "Renderer");
    if (relativePath.startsWith("src/renderers/") && !rendererExport &&
      (hostImport || target.startsWith("src/figures/"))) {
      report(
        node.source,
        "standalone-renderer-imports",
        "Only re-export the standalone drawing API from a plot definition.",
      );
    }

    const drawingApi = ["Renderer", "disposeGLTF", "frameGLTF", "parseGLB"];
    const drawingImport = fromPlot && node.type === "ImportDeclaration" &&
      node.specifiers.length > 0 &&
      node.specifiers.every(spec => drawingApi.includes(spec.imported?.name));
    if (relativePath.startsWith("src/figures/") && hostImport && !drawingImport) {
      report(
        node.source,
        "figure-imports",
        "Keep portable figures independent of boards, document formats and editors.",
      );
    }

    if (relativePath.startsWith("src/plot/") && target.startsWith("src/figures/")) {
      report(node.source, "plot-imports", "Keep document hosts outside plot definitions.");
    }

    const directType = relativePath.startsWith("src/core/composition/") && fromPlot &&
      registeredTypes.has(path.basename(target, ".js"));
    if (relativePath.startsWith("src/core/") && (directType || isConcretePlotImport(source))) {
      report(
        node.source,
        "core-no-concrete-plot-import",
        "Core modules must not import plot modules directly.",
      );
    }

    const importsView = isPlotImport(source) || target.startsWith("src/renderers/") ||
      target.startsWith("src/figures/");
    if (relativePath.startsWith("src/filters/") && importsView) {
      report(
        node.source,
        "filters-no-plot-import",
        "Filter modules must not import plots, renderers or figures.",
      );
    }
  });
  return edges;
}

// An edge back to a module on the current path closes a static import cycle.
function checkImportCycles(imports) {
  const visited = new Set();
  const stack = [];
  function visit(file) {
    if (visited.has(file) || !imports.has(file)) {
      return;
    }
    visited.add(file);
    stack.push(file);
    const { edges, report } = imports.get(file);
    for (const { target, node } of edges) {
      const start = stack.indexOf(target);
      if (start === -1) {
        visit(target);
      } else {
        report(node, "static-import-cycle", [...stack.slice(start), target].join(" -> "));
      }
    }
    stack.pop();
  }
  for (const file of imports.keys()) {
    visit(file);
  }
}

function checkAwaitRequestUpdate(relativePath, ast, report) {
  if (!relativePath.startsWith("src/")) {
    return;
  }
  walkAst(ast, (node) => {
    if (node.type !== "AwaitExpression") {
      return;
    }
    const awaited = unwrapChain(node.argument);
    if (!awaited || awaited.type !== "CallExpression") {
      return;
    }
    if (getCalleeName(awaited.callee) !== "requestUpdate") {
      return;
    }
    report(
      node,
      "no-await-request-update",
      "Do not await requestUpdate(); it is a coalescing signal, not a completion API.",
    );
  });
}

function checkRawRequestAnimationFrame(relativePath, ast, report) {
  if (!/^src\/(plot|renderers|figures)\//.test(relativePath)) {
    return;
  }
  walkAst(ast, (node) => {
    if (node.type !== "CallExpression") {
      return;
    }
    if (getCalleeName(node.callee) !== "requestAnimationFrame") {
      return;
    }
    report(
      node,
      "no-raw-raf-in-plot",
      "Use the documented scheduling flow instead of raw requestAnimationFrame() in plot-layer files.",
    );
  });
}

function checkBoardModalDom(relativePath, ast, report) {
  if (!relativePath.startsWith("src/plot/")) {
    return;
  }
  walkAst(ast, (node) => {
    if (node.type !== "CallExpression") {
      return;
    }
    const calleeName = getCalleeName(node.callee);
    if (!domSelectorMethods.has(calleeName)) {
      return;
    }
    const selectorText = getStaticText(node.arguments?.[0]);
    if (!selectorText || !selectorText.includes("modal")) {
      return;
    }
    report(
      node,
      "plot-no-board-modal-dom",
      "Plot-layer code must not query board modal DOM directly.",
    );
  });
}

function checkPlotLifecycle(relativePath, ast, report) {
  if (!relativePath.startsWith("src/plot/")) {
    return;
  }
  walkAst(ast, (node) => {
    if (node.type !== "ClassDeclaration" && node.type !== "ClassExpression") {
      return;
    }
    const parent = getIdentifierName(node.superClass);
    const families = ["SvgPlotBase", "WebGLPlotBase"];
    if (parent !== "Plot" && !families.includes(parent)) {
      return;
    }

    for (const name of ["make", "update"]) {
      const override = getMethod(node, name);
      if (override) {
        report(
          override.key,
          "inherit-plot-lifecycle",
          `Inherit Plot.${name}() for every plot family.`,
        );
      }
    }
    const isBase = families.includes(getIdentifierName(node.id));
    if (!isBase && !getMethod(node, "updateContent")) {
      report(node, "require-update-content", "Implement updateContent() in each concrete plot.");
    }

    const initBindingsMethod = getMethod(node, "initBindings");
    if (initBindingsMethod && !hasSuperCall(initBindingsMethod.value.body, "initBindings")) {
      report(
        initBindingsMethod.key,
        "require-super-init-bindings",
        "Plot subclasses that override initBindings() must call super.initBindings().",
      );
    }

    const removeMethod = getMethod(node, "remove");
    if (removeMethod && !hasSuperCall(removeMethod.value.body, "remove")) {
      report(
        removeMethod.key,
        "require-super-remove",
        "Plot subclasses that override remove() must call super.remove().",
      );
    }
  });
}

function isPlotImport(source) {
  return source.includes("/plot/") || source.startsWith("../plot/") || source.startsWith("./plot/");
}

function isConcretePlotImport(source) {
  if (!isPlotImport(source)) {
    return false;
  }
  const basename = source.split("/").pop();
  return !allowedCorePlotImports.has(basename);
}

function getMethod(classNode, methodName) {
  return classNode.body.body.find((entry) => {
    if (entry.type !== "MethodDefinition") {
      return false;
    }
    return getPropertyName(entry.key) === methodName;
  });
}

function hasSuperCall(node, methodName) {
  let found = false;
  walkAst(node, (child) => {
    if (found || child.type !== "CallExpression") {
      return;
    }
    const callee = unwrapChain(child.callee);
    if (!callee || callee.type !== "MemberExpression") {
      return;
    }
    if (callee.object?.type !== "Super") {
      return;
    }
    if (getPropertyName(callee.property, callee.computed) !== methodName) {
      return;
    }
    found = true;
  });
  return found;
}

function unwrapChain(node) {
  return node?.type === "ChainExpression" ? node.expression : node;
}

function getCalleeName(callee) {
  const unwrapped = unwrapChain(callee);
  if (!unwrapped) {
    return null;
  }
  if (unwrapped.type === "Identifier") {
    return unwrapped.name;
  }
  if (unwrapped.type === "MemberExpression") {
    return getPropertyName(unwrapped.property, unwrapped.computed);
  }
  return null;
}

function getIdentifierName(node) {
  return node?.type === "Identifier" ? node.name : null;
}

function getPropertyName(node, computed = false) {
  if (!node) {
    return null;
  }
  if (!computed && node.type === "Identifier") {
    return node.name;
  }
  if (node.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  return null;
}

function getStaticText(node) {
  if (!node) {
    return null;
  }
  if (node.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  if (node.type === "TemplateLiteral") {
    return node.quasis.map((part) => part.value.cooked ?? "").join("${}");
  }
  return null;
}

function walkAst(node, visitor) {
  if (!node || typeof node !== "object") {
    return;
  }
  if (typeof node.type === "string") {
    visitor(node);
  }
  for (const value of Object.values(node)) {
    if (!value) {
      continue;
    }
    if (Array.isArray(value)) {
      value.forEach((entry) => walkAst(entry, visitor));
      continue;
    }
    if (typeof value === "object") {
      walkAst(value, visitor);
    }
  }
}

function makeFinding(relativePath, node, ruleId, message) {
  const line = node.loc?.start?.line ?? 1;
  const column = (node.loc?.start?.column ?? 0) + 1;
  return { path: relativePath, line, column, ruleId, message };
}

function formatFinding(finding) {
  return `${finding.path}:${finding.line}:${finding.column} ${finding.ruleId} ${finding.message}`;
}

main().catch((error) => {
  process.stderr.write(`${error.stack || error}\n`);
  process.exit(1);
});
