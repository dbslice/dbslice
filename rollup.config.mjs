import resolve from "@rollup/plugin-node-resolve";
import commonjs from "@rollup/plugin-commonjs";
import replace from "@rollup/plugin-replace";
import nodePolyfills from "rollup-plugin-polyfill-node";
import postcss from "rollup-plugin-postcss";

// Build independent ES modules so a renderer-only page needs no board chunks.
export default [
  {
    input: "src/index.js",
    output: { file: "build/dbslice.js", format: "esm" },
    plugins: [
      nodePolyfills(),
      postcss({ extensions: [".css"] }),
      resolve(),
      commonjs(),
      replace({ preventAssignment: true, "process.env.NODE_ENV": JSON.stringify("development") }),
    ],
  },
  {
    input: "src/renderers/index.js",
    output: { file: "build/renderers.js", format: "esm" },
    plugins: [resolve()],
  },
];

