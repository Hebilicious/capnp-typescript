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

interface ConformResult {
  readonly status: string;
  readonly line: number | undefined;
  readonly matched: number | undefined;
  readonly message: string | undefined;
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

function readConformResult(stdout: string): ConformResult {
  const line = stdout.trim().split("\n").at(-1) ?? "";
  const parsed: unknown = JSON.parse(line);
  if (!isRecord(parsed) || typeof parsed.status !== "string") {
    throw new Error(`everystate conform produced invalid result:\n${stdout}`);
  }
  return {
    status: parsed.status,
    line: typeof parsed.line === "number" ? parsed.line : undefined,
    matched: typeof parsed.matched === "number" ? parsed.matched : undefined,
    message: typeof parsed.message === "string" ? parsed.message : undefined,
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

function checkConform(spec: string, config: string, traceFile: string): Promise<ConformResult> {
  return new Promise((resolve, reject) => {
    execFile(EVERYSTATE, ["conform", "-json", "-config", config, "-trace", traceFile, spec], { cwd: MODEL_DIR }, (error, stdout, stderr) => {
      try {
        resolve(readConformResult(stdout));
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

  const l1BadEmbargoTrace = path.join(scratch, "l1-bad-embargo.jsonl");
  writeFileSync(
    l1BadEmbargoTrace,
    [
      JSON.stringify({ action: "SendPipelined" }),
      JSON.stringify({ action: "StartEmbargo" }),
      JSON.stringify({ action: "ExecuteDirect" }),
    ].join("\n") + "\n",
  );

  const l2BadRestoreTrace = path.join(scratch, "l2-bad-restore.jsonl");
  writeFileSync(
    l2BadRestoreTrace,
    [
      JSON.stringify({ action: "Save", params: ["vAlice"] }),
      JSON.stringify({ action: "Disconnect" }),
      JSON.stringify({ action: "Reconnect" }),
      JSON.stringify({ action: "Restore", params: ["vMallory"], state: { restoreOutcome: "ok" } }),
    ].join("\n") + "\n",
  );

  const l3BadUnauthTrace = path.join(scratch, "l3-bad-unauth.jsonl");
  writeFileSync(
    l3BadUnauthTrace,
    [
      JSON.stringify({ action: "ProvideFirst", params: ["vCarol"] }),
      JSON.stringify({ action: "AcceptAfterProvide", params: ["vEve", false], state: { acceptState: "delivered" } }),
    ].join("\n") + "\n",
  );

  const l4BadSplitTrace = path.join(scratch, "l4-bad-split.jsonl");
  writeFileSync(
    l4BadSplitTrace,
    [
      JSON.stringify({ action: "JoinPartArrive", params: [0, "objA"] }),
      JSON.stringify({ action: "JoinPartArrive", params: [1, "objB"] }),
      JSON.stringify({ action: "JoinAccept" }),
    ].join("\n") + "\n",
  );

  const [suiteResults, l1Bad, l2Bad, l3Bad, l4Bad] = await Promise.all([
    Promise.all(
      suiteMeta.map(async ({ suite, configFile, brokenFile, variants }) => {
        const [main, brokenResults] = await Promise.all([
          checkSpec(`${suite}.tla`, configFile),
          Promise.all(variants.map(async (name) => ({ name, result: await checkSpec(brokenFile, path.join(scratch, `${suite}-${name}.cfg`)) }))),
        ]);
        return { suite, main, brokenResults };
      }),
    ),
    checkConform("RpcLevel1.tla", "RpcLevel1.cfg", l1BadEmbargoTrace),
    checkConform("RpcLevel2.tla", "RpcLevel2.cfg", l2BadRestoreTrace),
    checkConform("RpcLevel3.tla", "RpcLevel3.cfg", l3BadUnauthTrace),
    checkConform("RpcLevel4.tla", "RpcLevel4.cfg", l4BadSplitTrace),
  ]);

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

  if (l1Bad.status !== "mismatch" || l1Bad.line !== 3) {
    problems.push(`RpcLevel1 must reject ExecuteDirect while embargo active at line 3 (got ${JSON.stringify(l1Bad)}).`);
  }
  if (l2Bad.status !== "mismatch" || l2Bad.line !== 4) {
    problems.push(`RpcLevel2 must reject unauthorized owner restore at line 4 (got ${JSON.stringify(l2Bad)}).`);
  }
  if (l3Bad.status !== "mismatch" || l3Bad.line !== 2) {
    problems.push(`RpcLevel3 must reject unauthorized Accept delivery at line 2 (got ${JSON.stringify(l3Bad)}).`);
  }
  if (l4Bad.status !== "mismatch" || l4Bad.line !== 3) {
    problems.push(`RpcLevel4 must reject JoinAccept after split targets at line 3 (got ${JSON.stringify(l4Bad)}).`);
  }
  console.log("Negative conform traces rejected as expected (L1 embargo, L2 owner seal, L3 auth, L4 split join).");
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
}
