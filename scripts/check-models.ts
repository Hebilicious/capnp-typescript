import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const MODEL_DIR = path.join(ROOT, "model");
const EVERYSTATE = path.join(ROOT, "node_modules", ".bin", "everystate");

const SUITES = ["RpcLevel1", "RpcLevel2", "RpcLevel3", "RpcLevel4"] as const;

interface Step {
  readonly action: string;
  readonly state: readonly (readonly [string, string])[];
}

interface CheckResult {
  readonly status: string;
  readonly name: string | undefined;
  readonly distinct: number;
  readonly trace: readonly Step[];
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readStep(value: unknown): Step {
  if (!isRecord(value) || !isRecord(value.state)) {
    throw new Error(`everystate step missing state: ${JSON.stringify(value)}`);
  }
  return {
    action: typeof value.action === "string" ? value.action : "Init",
    state: Object.entries(value.state).map(([name, shown]) => [name, String(shown)] as const),
  };
}

function readResult(stdout: string): CheckResult {
  const line = stdout.trim().split("\n").at(-1) ?? "";
  const parsed: unknown = JSON.parse(line);
  if (!isRecord(parsed) || typeof parsed.status !== "string" || typeof parsed.distinct !== "number") {
    throw new Error(`everystate produced invalid result:\n${stdout}`);
  }
  return {
    status: parsed.status,
    name: typeof parsed.name === "string" ? parsed.name : undefined,
    distinct: parsed.distinct,
    trace: Array.isArray(parsed.trace) ? parsed.trace.map(readStep) : [],
  };
}

function checkSpec(spec: string, config: string): Promise<CheckResult> {
  return new Promise((resolve, reject) => {
    execFile(EVERYSTATE, ["-json", "-workers", "auto", "-config", config, spec], { cwd: MODEL_DIR }, (error, stdout, stderr) => {
      try {
        resolve(readResult(stdout));
      } catch (parseErr) {
        reject(error ?? new Error(`${String(parseErr)}\n${stderr}`));
      }
    });
  });
}

function makeBrokenConfig(config: string, property: string): string {
  return config
    .replace(/^SPECIFICATION \w+$/mu, `SPECIFICATION Broken${property}`)
    .replace(/^(?:INVARIANT|PROPERTY) (\w+)\n/gmu, (line, name: string) => (name === property ? line : ""));
}

function formatTrace(trace: readonly Step[]): string {
  return trace
    .map(({ action, state }, idx) => [`State ${idx + 1}: ${action}`, ...state.map(([k, v]) => `  ${k} = ${v}`)].join("\n"))
    .join("\n");
}

const problems: string[] = [];
const tmpRoot = path.join(ROOT, ".tmp");
mkdirSync(tmpRoot, { recursive: true });
const scratch = mkdtempSync(path.join(tmpRoot, "models-"));

try {
  const suiteMeta = SUITES.map((suite) => {
    const configFile = `${suite}.cfg`;
    const brokenFile = `${suite}Broken.tla`;
    const config = readFileSync(path.join(MODEL_DIR, configFile), "utf-8");
    const properties = [...config.matchAll(/^(?:INVARIANT|PROPERTY) (\w+)$/gmu)].map((m) => m[1] ?? "");
    const broken = [...readFileSync(path.join(MODEL_DIR, brokenFile), "utf-8").matchAll(/^Broken(\w+) ==/gmu)].map((m) => m[1] ?? "");

    for (const name of properties) {
      if (!broken.includes(name)) problems.push(`${name} has no Broken${name} in ${brokenFile}.`);
    }
    for (const name of broken) {
      if (!properties.includes(name)) problems.push(`Broken${name} in ${brokenFile} matches no property in ${configFile}.`);
    }

    const variants = properties.filter((name) => broken.includes(name));
    for (const name of variants) {
      writeFileSync(path.join(scratch, `${suite}-${name}.cfg`), makeBrokenConfig(config, name));
    }
    return { suite, configFile, brokenFile, variants };
  });

  const suiteResults = await Promise.all(
    suiteMeta.map(async ({ suite, configFile, brokenFile, variants }) => {
      const [main, brokenResults] = await Promise.all([
        checkSpec(`${suite}.tla`, configFile),
        Promise.all(variants.map(async (name) => ({ name, result: await checkSpec(brokenFile, path.join(scratch, `${suite}-${name}.cfg`)) }))),
      ]);
      return { suite, main, brokenResults };
    }),
  );

  for (const { suite, main, brokenResults } of suiteResults) {
    console.log(`${suite}: ${main.status}${main.name === undefined ? "" : ` ${main.name}`}, ${main.distinct} distinct states.`);
    if (main.status !== "ok") {
      problems.push(`${suite}.tla failed (${main.status} ${main.name ?? ""}).`);
      console.error(formatTrace(main.trace));
    }
    for (const { name, result } of brokenResults) {
      console.log(`  Broken${name}: ${result.status}${result.name === undefined ? "" : ` ${result.name}`}, ${result.distinct} distinct states.`);
      if (result.status === "ok" || result.name !== name) {
        problems.push(`everystate must reject Broken${name} in ${suite}Broken.tla naming ${name} (got ${result.status} ${result.name ?? ""}).`);
      }
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
}
