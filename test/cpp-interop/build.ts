import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const repoRoot = path.resolve(import.meta.dirname, "../..");
const outDir = path.join(repoRoot, ".tmp/cpp-interop");
const binaryPath = path.join(outDir, "rpc_interop");
const stampPath = path.join(outDir, "build.sha256");

const sourceInputs = [
  path.join(repoRoot, "testdata/calculator.capnp"),
  path.join(repoRoot, "testdata/rpc-interop.capnp"),
  path.join(repoRoot, "test/cpp-interop/rpc_interop.cpp"),
] as const;

function computeInputHash(): string {
  const hash = createHash("sha256");
  for (const file of sourceInputs) {
    hash.update(file);
    hash.update(readFileSync(file));
  }
  return hash.digest("hex");
}

function splitFlags(output: string): string[] {
  return output
    .trim()
    .split(/\s+/u)
    .filter((token) => token.length > 0);
}

export function ensureCppInteropBinary(): string {
  mkdirSync(outDir, { recursive: true });
  const expectedHash = computeInputHash();
  if (existsSync(binaryPath) && existsSync(stampPath)) {
    const currentHash = readFileSync(stampPath, "utf-8").trim();
    if (currentHash === expectedHash) {
      return binaryPath;
    }
  }

  execFileSync(
    "capnp",
    [
      "compile",
      "-I",
      "/usr/include",
      "-I",
      path.join(repoRoot, "testdata"),
      `-oc++:${outDir}`,
      `--src-prefix=${path.join(repoRoot, "testdata")}`,
      path.join(repoRoot, "testdata/calculator.capnp"),
      path.join(repoRoot, "testdata/rpc-interop.capnp"),
    ],
    { cwd: repoRoot, stdio: "inherit" },
  );

  const cflags = splitFlags(execFileSync("pkg-config", ["--cflags", "capnp-rpc"], { encoding: "utf-8" }));
  const libs = splitFlags(execFileSync("pkg-config", ["--libs", "capnp-rpc"], { encoding: "utf-8" }));

  execFileSync(
    "g++",
    [
      "-std=c++20",
      "-O2",
      "-Wall",
      "-Wextra",
      `-I${outDir}`,
      ...cflags,
      path.join(repoRoot, "test/cpp-interop/rpc_interop.cpp"),
      path.join(outDir, "calculator.capnp.c++"),
      path.join(outDir, "rpc-interop.capnp.c++"),
      ...libs,
      "-o",
      binaryPath,
    ],
    { cwd: repoRoot, stdio: "inherit" },
  );

  writeFileSync(stampPath, `${expectedHash}\n`, "utf-8");
  return binaryPath;
}
