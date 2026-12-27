import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { compileCodeGeneratorRequest } from "../src/compiler.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");
const outDir = path.join(repoRoot, "test/generated");

const SCHEMAS = [
  "testdata/calculator.capnp",
  "testdata/rpc-interop.capnp",
  "testdata/spec-corpus.capnp",
] as const;

const cgrBuf = execFileSync(
  "capnp",
  [
    "compile",
    "-I",
    "/usr/include",
    "-I",
    path.join(repoRoot, "testdata"),
    "-o-",
    `--src-prefix=${path.join(repoRoot, "testdata")}`,
    ...SCHEMAS,
  ],
  { cwd: repoRoot },
);

const files = compileCodeGeneratorRequest(
  new Uint8Array(cgrBuf.buffer, cgrBuf.byteOffset, cgrBuf.byteLength),
  {
    runtimeImport: "../../src/wire.ts",
    rpcTypesImport: "../../src/rpc-types.ts",
    importExtension: ".ts",
  },
);

mkdirSync(outDir, { recursive: true });
for (const file of files) {
  const target = path.join(outDir, file.outputFilename);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, file.content, "utf-8");
}
