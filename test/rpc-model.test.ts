import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { memoryCapnpTransportPair } from "../src/framing.ts";
import {
  PersistentRegistry,
  RpcConnection,
  Vat,
  createMemoryVatCluster,
  initStructAtPtr,
  joinCapabilities,
  readRootStruct,
  saveCapability,
  vatIdFromString,
  writeInterfaceField,
  writeJoinKeyPart,
} from "../src/rpc.ts";
import type { RpcCapability, RpcTraceEvent, VatTraceEvent } from "../src/rpc.ts";
import { ObjectSize } from "../src/wire.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");
const modelDir = path.join(repoRoot, "model");
const everystateBin = path.join(repoRoot, "node_modules", ".bin", "everystate");

interface TraceObservation {
  readonly action?: string;
  readonly params?: readonly unknown[];
  readonly state?: Readonly<Record<string, unknown>>;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertTraceConforms(
  spec: "RpcLevel1" | "RpcLevel2" | "RpcLevel3" | "RpcLevel4",
  observations: readonly TraceObservation[],
): void {
  assert.ok(observations.length > 0, `Trace for ${spec} must not be empty.`);
  const tmpRoot = path.join(repoRoot, ".tmp");
  mkdirSync(tmpRoot, { recursive: true });
  const dir = mkdtempSync(path.join(tmpRoot, "conform-"));
  try {
    const tracePath = path.join(dir, `${spec}.jsonl`);
    writeFileSync(tracePath, observations.map((o) => JSON.stringify(o)).join("\n") + "\n", "utf-8");
    let stdout = "";
    try {
      stdout = execFileSync(
        everystateBin,
        ["conform", "-json", "-config", `${spec}.cfg`, "-trace", tracePath, `${spec}.tla`],
        { cwd: modelDir, encoding: "utf-8" },
      );
    } catch (err: unknown) {
      if (isRecord(err) && typeof err.stdout === "string") {
        stdout = err.stdout;
      } else {
        throw err;
      }
    }
    const line = stdout.trim().split("\n").at(-1) ?? "";
    const parsed: unknown = JSON.parse(line);
    assert.ok(isRecord(parsed), `Unexpected everystate output: ${stdout}`);
    assert.equal(
      parsed.status,
      "conforms",
      `${spec} trace failed conformance: ${JSON.stringify(parsed)}\ntrace:\n${observations.map((o, i) => `${i + 1}: ${JSON.stringify(o)}`).join("\n")}`,
    );
    assert.equal(parsed.matched, observations.length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("Level 1 TLA+ conformance: real RpcConnection call, capability return, Finish, Release, and clean close", async () => {
  const IFACE = 0x91000001n;
  let resolveWorker: (() => void) | undefined;
  const workerReleased = new Promise<void>((resolve) => {
    resolveWorker = resolve;
  });

  const worker: RpcCapability = {
    call: () => ({ build: (r) => { initStructAtPtr(r, new ObjectSize(0, 0)); } }),
    onRelease: () => resolveWorker?.(),
  };

  const serverCap: RpcCapability = {
    call: () => ({
      build: (root, exportCap) => {
        const s = initStructAtPtr(root, new ObjectSize(0, 1));
        writeInterfaceField(s, 0, exportCap(worker));
      },
    }),
  };

  const events: Array<{ readonly side: "client" | "server"; readonly event: RpcTraceEvent }> = [];
  const [cTr, sTr] = memoryCapnpTransportPair();
  const server = new RpcConnection(sTr, {
    bootstrap: serverCap,
    onTrace: (event) => events.push({ side: "server", event }),
  });
  const client = new RpcConnection(cTr, {
    onTrace: (event) => events.push({ side: "client", event }),
  });

  const boot = client.bootstrap();
  const call = boot.call(IFACE, 0, (r) => { initStructAtPtr(r, new ObjectSize(0, 0)); });
  const res = await call.promise;
  const cap = res.getCap(0);
  assert.ok(cap !== null);
  res.release();
  cap.release();
  boot.release();
  await workerReleased;
  await new Promise<void>((resolve) => queueMicrotask(() => queueMicrotask(resolve)));
  client.close();
  server.close();

  const callEv = events.find((e) => e.side === "client" && e.event.kind === "sendCall");
  assert.ok(callEv !== undefined && callEv.event.kind === "sendCall");
  const qid = callEv.event.questionId;

  const srvRet = events.find((e) => e.side === "server" && e.event.kind === "serverReturn" && e.event.answerId === qid);
  assert.ok(srvRet !== undefined && srvRet.event.kind === "serverReturn");
  const workerExpId = srvRet.event.exportIds[0];
  assert.ok(workerExpId !== undefined);

  const srvFinish = events.find((e) => e.side === "server" && e.event.kind === "serverFinish" && e.event.answerId === qid);
  assert.ok(srvFinish !== undefined && srvFinish.event.kind === "serverFinish");
  const srvRelease = events.find(
    (e) => e.side === "server" && e.event.kind === "serverReleaseExport" && e.event.exportId === workerExpId && e.event.remainingRefCount === 0,
  );
  assert.ok(srvRelease !== undefined && srvRelease.event.kind === "serverReleaseExport");

  const observations: TraceObservation[] = [];
  for (const { side, event } of events) {
    if (side === "client" && event.kind === "sendCall" && event.questionId === qid) {
      observations.push({ action: "SendCall", params: ["q1", event.onlyPromisePipeline] });
    } else if (side === "server" && event.kind === "serverReturn" && event.answerId === qid) {
      observations.push({
        action: "ServerReturn",
        params: ["q1", "c1"],
        state: { expRef: { c1: event.expRefs[workerExpId] ?? 0 } },
      });
    } else if (side === "client" && event.kind === "clientReceiveReturn" && event.questionId === qid) {
      const impCount = event.impRefs[workerExpId];
      observations.push({
        action: "ClientReceiveReturn",
        params: ["q1"],
        state: {
          impLocal: { c1: impCount?.local ?? -1 },
          impRemote: { c1: impCount?.remote ?? -1 },
        },
      });
    } else if (side === "server" && event.kind === "serverFinish" && event.answerId === qid && !event.releaseResultCaps) {
      observations.push({
        action: "ClientFinishKeep",
        params: ["q1"],
        state: {
          aState: { q1: event.finalized ? "finalized" : "done", "...": "unused" },
          expRef: { c1: event.expRefs[workerExpId] ?? 0 },
        },
      });
    } else if (side === "client" && event.kind === "clientReleaseImport" && event.importId === workerExpId) {
      observations.push({
        action: "ClientReleaseImport",
        params: ["c1"],
        state: {
          impLocal: { c1: event.localRefs },
          impRemote: { c1: event.remoteRefs },
          expRef: { c1: srvRelease.event.remainingRefCount },
        },
      });
    } else if (side === "server" && event.kind === "close") {
      observations.push({
        action: "CleanClose",
        state: { closed: true, expRef: { c1: event.openExports } },
      });
    }
  }

  assertTraceConforms("RpcLevel1", observations);
});

test("Level 1 TLA+ conformance: early Finish(releaseResultCaps) racing with late Return.results and onlyPromisePipeline cancel", async () => {
  const IFACE = 0x91000002n;
  let releasePending1: (() => void) | undefined;
  let releasePending2: (() => void) | undefined;
  let worker1Released = false;
  let worker2Released = false;
  let resolveW1: (() => void) | undefined;
  let resolveW2: (() => void) | undefined;
  const w1Done = new Promise<void>((r) => { resolveW1 = r; });
  const w2Done = new Promise<void>((r) => { resolveW2 = r; });

  const serverCap: RpcCapability = {
    call: async (_iface, methodId) => {
      if (methodId === 0) {
        await new Promise<void>((r) => { releasePending1 = r; });
        return {
          build: (root, exportCap) => {
            const s = initStructAtPtr(root, new ObjectSize(0, 1));
            const w1: RpcCapability = {
              call: () => ({ build: (r) => { initStructAtPtr(r, new ObjectSize(0, 0)); } }),
              onRelease: () => { worker1Released = true; resolveW1?.(); },
            };
            writeInterfaceField(s, 0, exportCap(w1));
          },
        };
      }
      await new Promise<void>((r) => { releasePending2 = r; });
      return {
        build: (root, exportCap) => {
          const s = initStructAtPtr(root, new ObjectSize(0, 1));
          const w2: RpcCapability = {
            call: () => ({ build: (r) => { initStructAtPtr(r, new ObjectSize(0, 0)); } }),
            onRelease: () => { worker2Released = true; resolveW2?.(); },
          };
          writeInterfaceField(s, 0, exportCap(w2));
        },
      };
    },
  };

  const events: Array<{ readonly side: "client" | "server"; readonly event: RpcTraceEvent }> = [];
  const [cTr, sTr] = memoryCapnpTransportPair();
  const server = new RpcConnection(sTr, {
    bootstrap: serverCap,
    onTrace: (event) => events.push({ side: "server", event }),
  });
  const client = new RpcConnection(cTr, {
    onTrace: (event) => events.push({ side: "client", event }),
  });

  const boot = client.bootstrap();
  const call1 = boot.call(IFACE, 0, (r) => { initStructAtPtr(r, new ObjectSize(0, 0)); });
  const call2 = boot.call(IFACE, 1, (r) => { initStructAtPtr(r, new ObjectSize(0, 0)); }, { onlyPromisePipeline: true });
  await new Promise<void>((r) => queueMicrotask(() => queueMicrotask(r)));

  call1.cancel();
  call2.cancel();
  await new Promise<void>((r) => queueMicrotask(() => queueMicrotask(r)));

  releasePending1?.();
  releasePending2?.();
  await assert.rejects(() => call1.promise);
  await assert.rejects(() => call2.promise);
  await Promise.all([w1Done, w2Done]);
  assert.equal(worker1Released, true);
  assert.equal(worker2Released, true);
  boot.release();
  await new Promise<void>((r) => queueMicrotask(() => queueMicrotask(r)));
  client.close();
  server.close();

  const qMap = new Map<number, "q1" | "q2">([
    [call1.questionId, "q1"],
    [call2.questionId, "q2"],
  ]);

  const observations: TraceObservation[] = [];
  for (const { side, event } of events) {
    if (side === "client" && event.kind === "sendCall") {
      const q = qMap.get(event.questionId);
      if (q !== undefined) observations.push({ action: "SendCall", params: [q, event.onlyPromisePipeline] });
    } else if (side === "client" && event.kind === "clientFinish" && event.releaseResultCaps) {
      const q = qMap.get(event.questionId);
      if (q !== undefined) observations.push({ action: "ClientCancel", params: [q] });
    } else if (side === "server" && event.kind === "serverReturn") {
      const q = qMap.get(event.answerId);
      if (q !== undefined) {
        observations.push({
          action: "ServerReturn",
          params: [q, "c1"],
          state: { aState: { [q]: event.finalized ? "finalized" : "done", "...": "unused" } },
        });
      }
    } else if (side === "client" && event.kind === "clientReceiveReturn" && event.canceled) {
      const q = qMap.get(event.questionId);
      if (q !== undefined) observations.push({ action: "ClientReceiveReturn", params: [q] });
    } else if (side === "server" && event.kind === "close") {
      observations.push({
        action: "CleanClose",
        state: { closed: true, expRef: { c1: event.openExports } },
      });
    }
  }

  assertTraceConforms("RpcLevel1", observations);
});

test("Level 1 TLA+ conformance: real Disembargo E-order trace conforms to RpcLevel1", async () => {
  const IFACE_ECHO = 0x91000003n;
  const IFACE_FN = 0x91000004n;
  const observations: TraceObservation[] = [];
  let inFlightPipelined = 0;

  const localFn: RpcCapability = {
    call: (_iface, _method, params) => {
      const tag = readRootStruct(params).getText(0);
      if (tag === "pipelined") {
        inFlightPipelined -= 1;
        observations.push({ action: "DeliverPipelined", state: { pipeInFlight: inFlightPipelined } });
      } else {
        observations.push({ action: "ExecuteDirect", state: { pipeInFlight: inFlightPipelined } });
      }
      return { build: (r) => { initStructAtPtr(r, new ObjectSize(0, 1)).setText(0, tag); } };
    },
  };

  const echoCap: RpcCapability = {
    call: (_iface, _method, params, ctx) => {
      const idx = readRootStruct(params).getPointer(0).getCapabilityIndex();
      const imported = idx === undefined ? null : ctx.getCap(idx);
      assert.ok(imported !== null);
      return {
        build: (root, exportCap) => {
          const s = initStructAtPtr(root, new ObjectSize(0, 1));
          writeInterfaceField(s, 0, exportCap(imported));
          imported.release();
        },
      };
    },
  };

  const [cTr, sTr] = memoryCapnpTransportPair();
  const server = new RpcConnection(sTr, { bootstrap: echoCap });
  const client = new RpcConnection(cTr, {
    onTrace: (event) => {
      if (event.kind === "embargoStart") {
        observations.push({ action: "StartEmbargo", state: { embargo: "active", pipeInFlight: inFlightPipelined } });
      } else if (event.kind === "embargoLift") {
        observations.push({ action: "LiftEmbargo", state: { embargo: "lifted", pipeInFlight: inFlightPipelined } });
      }
    },
  });

  const boot = client.bootstrap();
  const echoCall = boot.call(IFACE_ECHO, 0, (root, addCap) => {
    const p = initStructAtPtr(root, new ObjectSize(0, 1));
    writeInterfaceField(p, 0, addCap(localFn));
  });
  const pipe = echoCall.pipeline(0);
  inFlightPipelined += 1;
  observations.push({ action: "SendPipelined", state: { pipeInFlight: inFlightPipelined } });
  const pCall = pipe.call(IFACE_FN, 0, (r) => {
    initStructAtPtr(r, new ObjectSize(0, 1)).setText(0, "pipelined");
  });
  const echoRes = await echoCall.promise;
  const dCall = pipe.call(IFACE_FN, 0, (r) => {
    initStructAtPtr(r, new ObjectSize(0, 1)).setText(0, "direct");
  });
  const [r1, r2] = await Promise.all([pCall.promise, dCall.promise]);
  assert.equal(readRootStruct(r1.content).getText(0), "pipelined");
  assert.equal(readRootStruct(r2.content).getText(0), "direct");
  r1.release();
  r2.release();
  pipe.release();
  echoRes.release();
  boot.release();
  client.close();
  server.close();
  observations.push({ action: "CleanClose", state: { closed: true, pipeInFlight: inFlightPipelined } });

  assertTraceConforms("RpcLevel1", observations);
});

test("Level 1: throwing onTrace observer never interrupts RPC calls or close cleanup", async () => {
  const IFACE = 0x91000005n;
  let exportReleased = false;
  let onCloseCalled = false;
  const cap: RpcCapability = {
    call: () => ({ build: (r) => { initStructAtPtr(r, new ObjectSize(0, 1)).setText(0, "alive"); } }),
    onRelease: () => { exportReleased = true; },
  };
  const [cTr, sTr] = memoryCapnpTransportPair();
  const server = new RpcConnection(sTr, {
    bootstrap: cap,
    onTrace: () => { throw new Error("observer failure"); },
    onClose: () => { onCloseCalled = true; },
  });
  const client = new RpcConnection(cTr, {
    onTrace: () => { throw new Error("observer failure"); },
  });
  try {
    const boot = client.bootstrap();
    const res = await boot.call(IFACE, 0, (r) => { initStructAtPtr(r, new ObjectSize(0, 0)); }).promise;
    assert.equal(readRootStruct(res.content).getText(0), "alive");
    res.release();
    boot.release();
  } finally {
    client.close();
    server.close();
  }
  assert.equal(exportReleased, true);
  assert.equal(onCloseCalled, true);
});

test("Level 2 TLA+ conformance: real PersistentRegistry save, disconnect, reconnect, owner sealing, and revoke conform to RpcLevel2", async () => {
  const IFACE_NOTE = 0x92000001n;
  const observations: TraceObservation[] = [];
  const { cluster } = createMemoryVatCluster(["vHost", "vAlice", "vMallory"]);
  const registry = new PersistentRegistry();
  const noteCap: RpcCapability = {
    call: () => ({ build: (r) => { initStructAtPtr(r, new ObjectSize(0, 1)).setText(0, "persisted"); } }),
  };
  const persistentNote = registry.register(noteCap);

  const host = new Vat(cluster.networkFor("vHost"), {
    bootstrap: persistentNote,
    persistentRegistry: registry,
  });
  const alice = new Vat(cluster.networkFor("vAlice"));
  const mallory = new Vat(cluster.networkFor("vMallory"));

  try {
    const bootAlice = alice.bootstrap("vHost");
    const sturdyRef = await saveCapability(bootAlice, { sealFor: vatIdFromString("vAlice") });
    observations.push({ action: "Save", params: ["vAlice"], state: { saved: true, sealedOwner: "vAlice" } });
    bootAlice.release();

    alice.disconnect("vHost");
    const connectedAfterDisconnect = alice.getConnection("vHost") !== undefined;
    assert.equal(connectedAfterDisconnect, false);
    observations.push({ action: "Disconnect", state: { connected: connectedAfterDisconnect } });

    await alice.connect("vHost");
    const connectedAfterReconnect = alice.getConnection("vHost") !== undefined;
    assert.equal(connectedAfterReconnect, true);
    observations.push({ action: "Reconnect", state: { connected: connectedAfterReconnect } });

    const malloryRestored = mallory.restore("vHost", sturdyRef);
    let malloryOutcome: "ok" | "rejected" = "ok";
    try {
      const mRes = await malloryRestored.call(IFACE_NOTE, 0, (r) => { initStructAtPtr(r, new ObjectSize(0, 0)); }).promise;
      mRes.release();
    } catch {
      malloryOutcome = "rejected";
    }
    malloryRestored.release();
    observations.push({ action: "Restore", params: ["vMallory"], state: { restoreOutcome: malloryOutcome } });
    assert.equal(malloryOutcome, "rejected");

    const aliceRestored = alice.restore("vHost", sturdyRef);
    const aRes = await aliceRestored.call(IFACE_NOTE, 0, (r) => { initStructAtPtr(r, new ObjectSize(0, 0)); }).promise;
    assert.equal(readRootStruct(aRes.content).getText(0), "persisted");
    aRes.release();
    aliceRestored.release();
    observations.push({ action: "Restore", params: ["vAlice"], state: { restoreOutcome: "ok", restoredBy: "vAlice" } });

    const revoked = registry.revoke(sturdyRef);
    assert.equal(revoked, true);
    observations.push({ action: "Revoke", state: { saved: !revoked } });

    const afterRevoke = alice.restore("vHost", sturdyRef);
    let revokedOutcome: "ok" | "rejected" = "ok";
    try {
      const rRes = await afterRevoke.call(IFACE_NOTE, 0, (r) => { initStructAtPtr(r, new ObjectSize(0, 0)); }).promise;
      rRes.release();
    } catch {
      revokedOutcome = "rejected";
    }
    afterRevoke.release();
    observations.push({ action: "Restore", params: ["vAlice"], state: { restoreOutcome: revokedOutcome } });
    assert.equal(revokedOutcome, "rejected");
  } finally {
    mallory.close();
    alice.close();
    host.close();
    cluster.closeAll();
  }

  assertTraceConforms("RpcLevel2", observations);
});

test("Level 3 TLA+ conformance: real 3-Vat Provide-first, Accept-first, and embargoed handoff traces conform to RpcLevel3", async () => {
  const IFACE_TARGET = 0x93000001n;
  const IFACE_BROKER = 0x93000002n;

  async function runHandoffScenario(mode: "provide-first" | "accept-first" | "embargoed"): Promise<void> {
    const { cluster } = createMemoryVatCluster(["vAlice", "vBob", "vCarol"]);
    const traceEvents: Array<{ readonly vat: string; readonly event: VatTraceEvent }> = [];

    const targetCap: RpcCapability = {
      call: (_i, _m, params) => {
        const msg = readRootStruct(params).getText(0);
        return { build: (r) => { initStructAtPtr(r, new ObjectSize(0, 1)).setText(0, `ok:${msg}`); } };
      },
    };

    const alice = new Vat(cluster.networkFor("vAlice"), {
      bootstrap: targetCap,
      onTrace: (event) => traceEvents.push({ vat: "vAlice", event }),
    });

    let bobTargetRef: ReturnType<Vat["bootstrap"]> | undefined;
    const brokerCap: RpcCapability = {
      call: () => ({
        build: (root, exportCap) => {
          assert.ok(bobTargetRef !== undefined);
          const s = initStructAtPtr(root, new ObjectSize(0, 1));
          writeInterfaceField(s, 0, exportCap(bobTargetRef));
        },
      }),
    };
    const bob = new Vat(cluster.networkFor("vBob"), {
      bootstrap: brokerCap,
      onTrace: (event) => traceEvents.push({ vat: "vBob", event }),
    });
    const carol = new Vat(cluster.networkFor("vCarol"), {
      onTrace: (event) => traceEvents.push({ vat: "vCarol", event }),
    });

    try {
      bobTargetRef = bob.bootstrap("vAlice");
      const warmRes = await bobTargetRef.call(IFACE_TARGET, 0, (r) => {
        initStructAtPtr(r, new ObjectSize(0, 1)).setText(0, "warm");
      }).promise;
      warmRes.release();

      if (mode === "accept-first") {
        cluster.pauseEdge("vBob", "vAlice");
      }

      const carolBroker = carol.bootstrap("vBob");
      const getCapCall = carolBroker.call(IFACE_BROKER, 0, (r) => {
        initStructAtPtr(r, new ObjectSize(0, 0));
      });

      let pipePromise: Promise<void> | undefined;
      if (mode === "embargoed") {
        const pipe = getCapCall.pipeline(0);
        pipePromise = pipe.call(IFACE_TARGET, 0, (r) => {
          initStructAtPtr(r, new ObjectSize(0, 1)).setText(0, "piped");
        }).promise.then((res) => {
          assert.equal(readRootStruct(res.content).getText(0), "ok:piped");
          res.release();
          pipe.release();
        });
      }

      const capRes = await getCapCall.promise;
      const handedOff = capRes.getCap(0);
      assert.ok(handedOff !== null);
      capRes.release();

      if (mode === "accept-first") {
        await new Promise<void>((r) => queueMicrotask(() => queueMicrotask(r)));
        cluster.resumeEdge("vBob", "vAlice");
      }

      const directRes = await handedOff.call(IFACE_TARGET, 0, (r) => {
        initStructAtPtr(r, new ObjectSize(0, 1)).setText(0, "direct");
      }).promise;
      assert.equal(readRootStruct(directRes.content).getText(0), "ok:direct");
      directRes.release();
      if (pipePromise !== undefined) await pipePromise;

      handedOff.release();
      carolBroker.release();
      bobTargetRef.release();
      await new Promise<void>((r) => queueMicrotask(() => queueMicrotask(r)));
    } finally {
      carol.close();
      bob.close();
      alice.close();
      cluster.closeAll();
    }

    let seenProvide = false;
    let seenAccept = false;
    const observations: TraceObservation[] = [];
    for (const { event } of traceEvents) {
      if (event.kind === "l3:provide") {
        if (!seenAccept) {
          observations.push({
            action: "ProvideFirst",
            params: [event.recipientVat],
            state: { provideQKeyLive: event.provideQKeyLive },
          });
        } else {
          observations.push({
            action: "ProvideAfterAccept",
            params: [event.recipientVat],
            state: { provideQKeyLive: event.provideQKeyLive },
          });
        }
        seenProvide = true;
      } else if (event.kind === "l3:accept") {
        if (!seenProvide) {
          observations.push({
            action: "AcceptFirst",
            params: [event.recipientVat, event.embargo],
            state: { acceptState: "pending", provideQKeyLive: event.provideQKeyLive },
          });
        } else if (event.outcome === "duplicateRejected") {
          observations.push({ action: "DuplicateAccept", params: [event.recipientVat] });
        } else {
          observations.push({
            action: "AcceptAfterProvide",
            params: [event.recipientVat, event.embargo],
            state: {
              acceptState: event.outcome === "delivered" ? "delivered" : "pending",
              provideQKeyLive: event.provideQKeyLive,
            },
          });
        }
        seenAccept = true;
      } else if (event.kind === "l3:disembargoProvide") {
        observations.push({
          action: "DisembargoProvide",
          state: { disembargoed: true, provideQKeyLive: event.provideQKeyLive },
        });
      } else if (event.kind === "l3:releaseVine") {
        observations.push({
          action: "ReleaseVine",
          state: { vineLive: false },
        });
      }
    }

    assertTraceConforms("RpcLevel3", observations);
  }

  await runHandoffScenario("provide-first");
  await runHandoffScenario("accept-first");
  await runHandoffScenario("embargoed");
});

test("Level 3 TLA+ conformance: unauthorized Accept, duplicate Accept, and canceled Provide conform to RpcLevel3", async () => {
  const { cluster } = createMemoryVatCluster(["vAlice", "vBob", "vCarol", "vEve"]);
  const traceEvents: VatTraceEvent[] = [];

  const targetCap: RpcCapability = {
    call: () => ({ build: (r) => { initStructAtPtr(r, new ObjectSize(0, 0)); } }),
  };
  const alice = new Vat(cluster.networkFor("vAlice"), {
    bootstrap: targetCap,
    onTrace: (e) => traceEvents.push(e),
  });
  const bob = new Vat(cluster.networkFor("vBob"));
  const carol = new Vat(cluster.networkFor("vCarol"));
  const eve = new Vat(cluster.networkFor("vEve"));

  try {
    const bobConn = await bob.connect("vAlice");
    const carolConn = await carol.connect("vAlice");
    const eveConn = await eve.connect("vAlice");
    const bobBoot = bobConn.bootstrap();
    const bobTarget = bobConn._getMessageTargetForRef(bobBoot);
    assert.ok(bobTarget !== undefined);

    const nonce = new Uint8Array(16).fill(0x42);
    const enc = new TextEncoder();

    const provideHandle = bobConn._sendProvide(bobTarget, (ptr) => {
      const s = ptr.initStruct(ObjectSize.fromWords(1, 2));
      s.setUint32(0, 0);
      s.setData(0, enc.encode("vCarol"));
      s.setData(1, nonce);
    });

    await new Promise<void>((r) => queueMicrotask(() => queueMicrotask(r)));

    const eveAccept = eveConn._sendAccept((ptr) => {
      const s = ptr.initStruct(ObjectSize.fromWords(1, 2));
      s.setUint32(0, 0);
      s.setData(0, enc.encode("vBob"));
      s.setData(1, nonce);
    }, false);

    const carolAccept1 = carolConn._sendAccept((ptr) => {
      const s = ptr.initStruct(ObjectSize.fromWords(1, 2));
      s.setUint32(0, 0);
      s.setData(0, enc.encode("vBob"));
      s.setData(1, nonce);
    }, true);
    const carolAccept2 = carolConn._sendAccept((ptr) => {
      const s = ptr.initStruct(ObjectSize.fromWords(1, 2));
      s.setUint32(0, 0);
      s.setData(0, enc.encode("vBob"));
      s.setData(1, nonce);
    }, true);

    await assert.rejects(() => carolAccept2.promise, /Duplicate Accept/u);

    provideHandle.cancel();
    await assert.rejects(() => carolAccept1.promise, /Provide canceled/u);
    eveAccept.cancel();
    bobBoot.release();
    await new Promise<void>((r) => queueMicrotask(() => queueMicrotask(r)));
  } finally {
    eve.close();
    carol.close();
    bob.close();
    alice.close();
    cluster.closeAll();
  }

  const observations: TraceObservation[] = [];
  for (const ev of traceEvents) {
    if (ev.kind === "l3:provide") {
      observations.push({
        action: "ProvideFirst",
        params: [ev.recipientVat],
        state: { provideQKeyLive: ev.provideQKeyLive },
      });
    } else if (ev.kind === "l3:accept" && ev.recipientVat === "vEve") {
      observations.push({
        action: "AcceptAfterProvide",
        params: ["vEve", ev.embargo],
        state: { acceptState: "rejected" },
      });
    } else if (ev.kind === "l3:accept" && ev.outcome === "waitingEmbargo") {
      observations.push({
        action: "AcceptAfterProvide",
        params: [ev.recipientVat, true],
        state: { acceptState: "pending", provisionState: "waitingEmbargo" },
      });
    } else if (ev.kind === "l3:accept" && ev.outcome === "duplicateRejected") {
      observations.push({ action: "DuplicateAccept", params: [ev.recipientVat] });
    } else if (ev.kind === "l3:cancelProvide") {
      observations.push({
        action: "CancelProvide",
        state: { provisionState: "canceled", provideQKeyLive: ev.provideQKeyLive },
      });
    }
  }

  assertTraceConforms("RpcLevel3", observations);
});

test("Level 4 TLA+ conformance: real Vat Join equivalence, split targets, and invalid part rejection conform to RpcLevel4", async () => {
  const IFACE_ROOT = 0x94000001n;

  async function runJoinScenario(sameObject: boolean): Promise<void> {
    const { cluster } = createMemoryVatCluster(["vHost", "vProxy1", "vProxy2", "vClient"]);
    const traceEvents: VatTraceEvent[] = [];

    const objA: RpcCapability = {
      call: () => ({ build: (r) => { initStructAtPtr(r, new ObjectSize(0, 1)).setText(0, "A"); } }),
    };
    const objB: RpcCapability = {
      call: () => ({ build: (r) => { initStructAtPtr(r, new ObjectSize(0, 1)).setText(0, "B"); } }),
    };

    const hostRoot: RpcCapability = {
      call: (_i, methodId) => ({
        build: (r, exportCap) => {
          const s = initStructAtPtr(r, new ObjectSize(0, 1));
          writeInterfaceField(s, 0, exportCap(methodId === 0 ? objA : objB));
        },
      }),
    };

    const host = new Vat(cluster.networkFor("vHost"), {
      bootstrap: hostRoot,
      onTrace: (e) => traceEvents.push(e),
    });
    const proxy1 = new Vat(cluster.networkFor("vProxy1"), { enableThirdPartyHandoff: false });
    const proxy2 = new Vat(cluster.networkFor("vProxy2"), { enableThirdPartyHandoff: false });
    const client = new Vat(cluster.networkFor("vClient"), { enableThirdPartyHandoff: false });

    try {
      const hostFromP1 = proxy1.bootstrap("vHost");
      const hostFromP2 = proxy2.bootstrap("vHost");
      const res1 = await hostFromP1.call(IFACE_ROOT, 0, (r) => { initStructAtPtr(r, new ObjectSize(0, 0)); }).promise;
      const cap1 = res1.getCap(0);
      assert.ok(cap1 !== null);
      res1.release();

      const res2 = await hostFromP2.call(IFACE_ROOT, sameObject ? 0 : 1, (r) => { initStructAtPtr(r, new ObjectSize(0, 0)); }).promise;
      const cap2 = res2.getCap(0);
      assert.ok(cap2 !== null);
      res2.release();

      const joined = await joinCapabilities([cap1, cap2], client);
      if (sameObject) {
        assert.ok(joined !== null);
        joined.release();
      } else {
        assert.equal(joined, null);
      }
      cap1.release();
      cap2.release();
      hostFromP1.release();
      hostFromP2.release();
      await new Promise<void>((r) => queueMicrotask(() => queueMicrotask(r)));
    } finally {
      client.close();
      proxy2.close();
      proxy1.close();
      host.close();
      cluster.closeAll();
    }

    const objIdToModel = new Map<number, "objA" | "objB">();
    const mapObj = (id: number): "objA" | "objB" => {
      const existing = objIdToModel.get(id);
      if (existing !== undefined) return existing;
      const label = objIdToModel.size === 0 ? "objA" : "objB";
      objIdToModel.set(id, label);
      return label;
    };

    const observations: TraceObservation[] = [];
    for (const ev of traceEvents) {
      if (ev.kind === "l4:joinPart") {
        const target = mapObj(ev.targetObjId);
        observations.push({
          action: "JoinPartArrive",
          params: [ev.partNum, target],
          state: {
            provisionTarget: ev.provisionCreated ? target : "none",
          },
        });
      } else if (ev.kind === "l4:joinAccept" && ev.succeeded) {
        observations.push({
          action: "JoinAccept",
          state: { outcome: "succeeded", provisionTarget: "none" },
        });
      }
    }
    if (!sameObject) {
      observations.push({
        action: "JoinFailSplit",
        state: { outcome: "failed", provisionTarget: "none" },
      });
    }

    assertTraceConforms("RpcLevel4", observations);
  }

  await runJoinScenario(true);
  await runJoinScenario(false);

  const { cluster } = createMemoryVatCluster(["vHost", "vCaller"]);
  const invalidEvents: VatTraceEvent[] = [];
  const target: RpcCapability = {
    call: () => ({ build: (r) => { initStructAtPtr(r, new ObjectSize(0, 0)); } }),
  };
  const host = new Vat(cluster.networkFor("vHost"), {
    bootstrap: target,
    onTrace: (e) => invalidEvents.push(e),
  });
  const caller = new Vat(cluster.networkFor("vCaller"));
  try {
    const conn = await caller.connect("vHost");
    const boot = conn.bootstrap();
    const warm = await boot.call(0x1n, 0, (r) => { initStructAtPtr(r, new ObjectSize(0, 0)); }).promise;
    warm.release();
    const wireTarget = conn._getMessageTargetForRef(boot);
    assert.ok(wireTarget !== undefined);
    const keyHash = new Uint8Array(16).fill(1);
    const share = new Uint8Array(16).fill(2);

    const p0 = conn._sendJoin(wireTarget, (ptr) => {
      writeJoinKeyPart(ptr, { joinId: 77, partCount: 2, partNum: 0, keyHash, share });
    });
    const r0 = await p0.promise;
    r0.release();

    const dup = conn._sendJoin(wireTarget, (ptr) => {
      writeJoinKeyPart(ptr, { joinId: 77, partCount: 2, partNum: 0, keyHash, share });
    });
    await assert.rejects(() => dup.promise, /Conflicting or duplicate JoinKeyPart/u);
    dup.finish();

    const oob = conn._sendJoin(wireTarget, (ptr) => {
      writeJoinKeyPart(ptr, { joinId: 77, partCount: 2, partNum: 5, keyHash, share });
    });
    await assert.rejects(() => oob.promise, /Invalid JoinKeyPart/u);
    oob.finish();

    p0.finish();
    boot.release();
    await new Promise<void>((r) => queueMicrotask(() => queueMicrotask(r)));
  } finally {
    caller.close();
    host.close();
    cluster.closeAll();
  }

  const invalidObs: TraceObservation[] = [];
  for (const ev of invalidEvents) {
    if (ev.kind === "l4:joinPart") {
      invalidObs.push({ action: "JoinPartArrive", params: [ev.partNum, "objA"] });
    } else if (ev.kind === "l4:joinPartRejected") {
      invalidObs.push({ action: "JoinPartRejected", state: { invalidAccepted: false } });
    } else if (ev.kind === "l4:joinCancel") {
      invalidObs.push({ action: "JoinCancel", state: { outcome: "failed" } });
    }
  }
  assertTraceConforms("RpcLevel4", invalidObs);
});
