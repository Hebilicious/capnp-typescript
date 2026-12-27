import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import { test } from "node:test";

import { streamCapnpTransport } from "../src/node.ts";
import { RpcConnection, RpcExceptionError, RpcExceptionType } from "../src/rpc.ts";
import type { CapnpConnectionTransport } from "../src/framing.ts";
import { decodeRpcMessage } from "../src/rpc-schema.ts";
import { RpcMethodNotImplementedError } from "../src/rpc-types.ts";
import type { RpcClient, RpcGetCap, RpcServerContext } from "../src/rpc-types.ts";
import { Message } from "../src/wire.ts";
import { ensureCppInteropBinary } from "./cpp-interop/build.ts";
import {
  Calculator,
  Calculator_Expression,
  Calculator_Expression_Which,
  Calculator_Function_Server,
  Calculator_Operator,
  Calculator_Value_Server,
} from "./generated/calculator.capnp.ts";
import { RpcInterop, RpcInterop_Server, RpcInterop_Tracked_Server } from "./generated/rpc-interop.capnp.ts";

const PROCESS_HANG_GUARD_MS = 20_000;

interface HoldState {
  started: boolean;
  canceled: boolean;
  startWaiters: Array<() => void>;
  cancelWaiters: Array<() => void>;
}

interface ServerStats {
  activeTracked: number;
  releasedTracked: number;
  canceledHolds: number;
}

function createTsInteropServer(): { capability: RpcInterop_Server; stats: ServerStats } {
  const stats: ServerStats = {
    activeTracked: 0,
    releasedTracked: 0,
    canceledHolds: 0,
  };
  const releaseWaiters: Array<{ target: number; resolve: (count: number) => void }> = [];
  const holds = new Map<string, HoldState>();

  function getOrCreateHold(tag: string): HoldState {
    let entry = holds.get(tag);
    if (entry === undefined) {
      entry = { started: false, canceled: false, startWaiters: [], cancelWaiters: [] };
      holds.set(tag, entry);
    }
    return entry;
  }

  function makeValueServer(val: number): Calculator_Value_Server {
    return new Calculator.Value.Server({
      read: (_params, results) => {
        results.setValue(val);
      },
    });
  }

  async function evalExpr(
    expr: Calculator_Expression,
    fnParams: readonly number[],
    getCap: RpcGetCap,
  ): Promise<number> {
    switch (expr.which()) {
      case Calculator_Expression_Which.LITERAL:
        return expr.getLiteral();
      case Calculator_Expression_Which.PREVIOUS_RESULT: {
        const valClient = expr.getPreviousResultClient(getCap);
        if (valClient === null) {
          throw new RpcExceptionError("Missing previousResult capability", RpcExceptionType.FAILED);
        }
        try {
          const readRes = await valClient.read();
          try {
            return readRes.results.getValue();
          } finally {
            readRes.release();
          }
        } finally {
          valClient.release();
        }
      }
      case Calculator_Expression_Which.PARAMETER: {
        const idx = expr.getParameter();
        const v = fnParams[idx];
        if (v === undefined) {
          throw new RpcExceptionError(`Parameter ${idx} out of range`, RpcExceptionType.FAILED);
        }
        return v;
      }
      case Calculator_Expression_Which.CALL: {
        const call = expr.getCall();
        const fnClient = call.getFunctionClient(getCap);
        if (fnClient === null) {
          throw new RpcExceptionError("Missing function capability", RpcExceptionType.FAILED);
        }
        try {
          const paramsList = call.getParams();
          const evaluated: number[] = [];
          for (let i = 0; i < paramsList.length; i++) {
            evaluated.push(await evalExpr(paramsList.get(i), fnParams, getCap));
          }
          const callRes = await fnClient.call({ params: evaluated });
          try {
            return callRes.results.getValue();
          } finally {
            callRes.release();
          }
        } finally {
          fnClient.release();
        }
      }
    }
  }

  function makeOperatorServer(op: Calculator_Operator): Calculator_Function_Server {
    return new Calculator.Function.Server({
      call: (params, results) => {
        const list = params.getParams();
        if (list.length !== 2) {
          throw new RpcExceptionError("Expected 2 parameters", RpcExceptionType.FAILED);
        }
        const a = list.get(0);
        const b = list.get(1);
        let value = 0;
        if (op === Calculator_Operator.ADD) value = a + b;
        else if (op === Calculator_Operator.SUBTRACT) value = a - b;
        else if (op === Calculator_Operator.MULTIPLY) value = a * b;
        else if (op === Calculator_Operator.DIVIDE) value = a / b;
        results.setValue(value);
      },
    });
  }

  function collectExprCaps(expr: Calculator_Expression, ctx: RpcServerContext, saved: Map<number, RpcClient>): void {
    const which = expr.which();
    if (which === Calculator_Expression_Which.PREVIOUS_RESULT) {
      const idx = expr.getPreviousResultCapIndex();
      if (idx !== undefined && !saved.has(idx)) {
        const cap = ctx.getCap(idx);
        if (cap !== null) saved.set(idx, cap);
      }
    } else if (which === Calculator_Expression_Which.CALL) {
      const call = expr.getCall();
      const idx = call.getFunctionCapIndex();
      if (idx !== undefined && !saved.has(idx)) {
        const cap = ctx.getCap(idx);
        if (cap !== null) saved.set(idx, cap);
      }
      const list = call.getParams();
      for (let i = 0; i < list.length; i++) {
        collectExprCaps(list.get(i), ctx, saved);
      }
    }
  }

  const calculatorServer = new Calculator.Server({
    evaluate: async (params, results, ctx) => {
      const val = await evalExpr(params.getExpression(), [], ctx.getCap);
      results.setValueCapIndex(ctx.exportCap(makeValueServer(val)));
    },
    defFunction: (params, results, ctx) => {
      const paramCount = params.getParamCount();
      const body = params.getBody();
      const savedMsg = new Message();
      savedMsg.rootPointer().setStruct(body);
      const savedCaps = new Map<number, RpcClient>();
      collectExprCaps(body, ctx, savedCaps);

      const fnServer = new Calculator.Function.Server({
        call: async (fnParams, fnResults) => {
          const list = fnParams.getParams();
          if (list.length !== paramCount) {
            throw new RpcExceptionError("Wrong number of parameters", RpcExceptionType.FAILED);
          }
          const args: number[] = [];
          for (let i = 0; i < list.length; i++) args.push(list.get(i));
          const val = await evalExpr(savedMsg.getRoot(Calculator_Expression), args, (idx) => {
            const cap = savedCaps.get(idx);
            if (cap === undefined) return null;
            return { call: (i, m, b, o) => cap.call(i, m, b, o), release: () => {} };
          });
          fnResults.setValue(val);
        },
        onRelease: () => {
          for (const cap of savedCaps.values()) cap.release();
          savedCaps.clear();
        },
      });
      results.setFuncCapIndex(ctx.exportCap(fnServer));
    },
    getOperator: (params, results, ctx) => {
      results.setFuncCapIndex(ctx.exportCap(makeOperatorServer(params.getOp())));
    },
    getWrapped: async (params, results, ctx) => {
      const val = await evalExpr(params.getExpression(), [], ctx.getCap);
      const wrapped = results.initWrapped();
      wrapped.setLabel("wrapped");
      wrapped.setValueCapIndex(ctx.exportCap(makeValueServer(val)));
    },
  });

  function makeTrackedServer(): RpcInterop_Tracked_Server {
    stats.activeTracked += 1;
    let released = false;
    return new RpcInterop.Tracked.Server({
      ping: (_params, results) => {
        results.setReply("pong");
      },
      onRelease: () => {
        if (released) return;
        released = true;
        stats.activeTracked -= 1;
        stats.releasedTracked += 1;
        for (let i = releaseWaiters.length - 1; i >= 0; i--) {
          const waiter = releaseWaiters[i];
          if (waiter !== undefined && stats.releasedTracked >= waiter.target) {
            releaseWaiters.splice(i, 1);
            waiter.resolve(stats.releasedTracked);
          }
        }
      },
    });
  }

  const interopServer = new RpcInterop.Server({
    calculator: (_params, results, ctx) => {
      results.setCalcCapIndex(ctx.exportCap(calculatorServer));
    },
    fail: (params) => {
      throw new RpcExceptionError(params.getMessage(), RpcExceptionType.FAILED);
    },
    unimplementedOp: () => {
      throw new RpcMethodNotImplementedError(RpcInterop.interfaceId, 2);
    },
    hold: async (params, _results, ctx) => {
      const entry = getOrCreateHold(params.getTag());
      entry.started = true;
      for (const w of entry.startWaiters.splice(0)) w();
      await new Promise<never>((_resolve, reject) => {
        const onAbort = () => {
          if (!entry.canceled) {
            entry.canceled = true;
            stats.canceledHolds += 1;
            for (const w of entry.cancelWaiters.splice(0)) w();
          }
          reject(new RpcExceptionError("hold canceled", RpcExceptionType.FAILED));
        };
        if (ctx.signal.aborted) {
          onAbort();
          return;
        }
        ctx.signal.addEventListener("abort", onAbort, { once: true });
      });
    },
    waitForHold: async (params, results) => {
      const entry = getOrCreateHold(params.getTag());
      if (!entry.started) {
        await new Promise<void>((resolve) => {
          entry.startWaiters.push(resolve);
        });
      }
      results.setStarted(true);
    },
    waitForCanceledHold: async (params, results) => {
      const entry = getOrCreateHold(params.getTag());
      if (!entry.canceled) {
        await new Promise<void>((resolve) => {
          entry.cancelWaiters.push(resolve);
        });
      }
      results.setCanceled(true);
    },
    createTracked: (_params, results, ctx) => {
      results.setCapCapIndex(ctx.exportCap(makeTrackedServer()));
    },
    waitForRelease: async (params, results) => {
      const target = params.getTargetCount();
      const count = stats.releasedTracked >= target
        ? stats.releasedTracked
        : await new Promise<number>((resolve) => {
            releaseWaiters.push({ target, resolve });
          });
      results.setReleased(count);
    },
    getStats: (_params, results) => {
      results.setActiveTracked(stats.activeTracked);
      results.setReleasedTracked(stats.releasedTracked);
      results.setCanceledHolds(stats.canceledHolds);
    },
    echoFunction: (params, results, ctx) => {
      const idx = params.getFuncCapIndex();
      const fnClient = idx === undefined ? null : ctx.getCap(idx);
      if (fnClient === null) {
        throw new RpcExceptionError("Missing func parameter", RpcExceptionType.FAILED);
      }
      results.setFuncCapIndex(ctx.exportCap(fnClient));
      fnClient.release();
    },
  });

  return { capability: interopServer, stats };
}

function withHangGuard<T>(promise: Promise<T>, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out after ${PROCESS_HANG_GUARD_MS}ms waiting for ${label}.`));
    }, PROCESS_HANG_GUARD_MS);
    timer.unref();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

function observeTransport(
  inner: CapnpConnectionTransport,
  onSend: (frame: Uint8Array) => void,
  onReceive: (frame: Uint8Array) => void,
): CapnpConnectionTransport {
  return {
    send: (frame) => {
      onSend(frame);
      inner.send(frame);
    },
    onFrame: (handler) => {
      inner.onFrame((frame) => {
        onReceive(frame);
        handler(frame);
      });
    },
    onClose: (handler) => inner.onClose(handler),
    close: (code, reason) => inner.close(code, reason),
  };
}

async function runTsClientAgainstCppServer(binaryPath: string, packed: boolean): Promise<void> {
  const args = packed ? ["server", "--packed"] : ["server"];
  const proc = spawn(binaryPath, args, { stdio: ["ignore", "pipe", "pipe"] });
  let stderrBuf = "";
  proc.stderr.on("data", (chunk: Buffer) => {
    stderrBuf += chunk.toString("utf-8");
  });

  let socket: net.Socket | undefined;
  let conn: RpcConnection | undefined;
  try {
    const port = await withHangGuard(
      new Promise<number>((resolve, reject) => {
        let stdoutBuf = "";
        const onData = (chunk: Buffer) => {
          stdoutBuf += chunk.toString("utf-8");
          const match = /READY (\d+)\n/u.exec(stdoutBuf);
          if (match?.[1] !== undefined) {
            proc.stdout.off("data", onData);
            resolve(Number(match[1]));
          }
        };
        proc.stdout.on("data", onData);
        proc.once("exit", (code) => {
          reject(new Error(`C++ server exited early with code ${String(code)}:\n${stderrBuf}`));
        });
        proc.once("error", reject);
      }),
      "C++ server READY",
    );

    socket = await withHangGuard(
      new Promise<net.Socket>((resolve, reject) => {
        const s = net.createConnection({ host: "127.0.0.1", port }, () => resolve(s));
        s.once("error", reject);
      }),
      "TCP connect to C++ server",
    );

    const wireLog: Array<{ readonly dir: "tx" | "rx"; readonly kind: string; readonly qid?: number; readonly targetQid?: number }> = [];
    const transport = observeTransport(
      streamCapnpTransport(socket, undefined, packed),
      (frame) => {
        const { body } = decodeRpcMessage(frame);
        if (body.kind === "call") {
          wireLog.push({
            dir: "tx",
            kind: "call",
            qid: body.call.questionId,
            ...(body.call.target.kind === "promisedAnswer" ? { targetQid: body.call.target.answer.questionId } : {}),
          });
        }
      },
      (frame) => {
        const { body } = decodeRpcMessage(frame);
        if (body.kind === "return") {
          wireLog.push({ dir: "rx", kind: "return", qid: body.ret.answerId });
        }
      },
    );

    const clientConn = new RpcConnection(transport);
    conn = clientConn;
    await withHangGuard(
      (async () => {
        const boot = new RpcInterop.Client(clientConn.bootstrap());

        {
          const calcCall = boot.calculator();
          const calcPipe = calcCall.calc();
          const evalCall = calcPipe.evaluate({ expression: { literal: 42 } });
          const valPipe = evalCall.value();
          const readCall = valPipe.read();

          const txCalcIdx = wireLog.findIndex((e) => e.dir === "tx" && e.kind === "call" && e.qid === calcCall.questionId);
          const txEvalIdx = wireLog.findIndex((e) => e.dir === "tx" && e.kind === "call" && e.qid === evalCall.questionId && e.targetQid === calcCall.questionId);
          const txReadIdx = wireLog.findIndex((e) => e.dir === "tx" && e.kind === "call" && e.qid === readCall.questionId && e.targetQid === evalCall.questionId);
          const rxCalcIdx = wireLog.findIndex((e) => e.dir === "rx" && e.kind === "return" && e.qid === calcCall.questionId);
          assert.ok(txCalcIdx >= 0 && txEvalIdx > txCalcIdx && txReadIdx > txEvalIdx, "expected 3-hop pipelined Call frames on wire");
          assert.equal(rxCalcIdx, -1, "expected all 3 pipelined Calls transmitted before first Return arrived (1-RTT)");

          const readRes = await readCall;
          assert.equal(readRes.results.getValue(), 42);
          readRes.release();
          valPipe.release();
          (await evalCall).release();
          calcPipe.release();
          (await calcCall).release();
        }

        const calcResp = await boot.calculator();
        const calc = calcResp.results.getCalcClient(calcResp.getCap);
        assert.ok(calc !== null);
        calcResp.release();

        {
          const opCall = calc.getOperator({ op: Calculator_Operator.ADD });
          const addPipe = opCall.func();
          const evalCall = calc.evaluate((p, addCap) => {
            const call = p.initExpression().initCall();
            call.setFunctionCapIndex(addCap(addPipe.client));
            const args = call.initParams(2);
            args.get(0).setLiteral(12);
            args.get(1).setLiteral(30);
          });
          const valPipe = evalCall.value();
          const readRes = await valPipe.read();
          assert.equal(readRes.results.getValue(), 42);
          readRes.release();
          valPipe.release();
          (await evalCall).release();
          addPipe.release();
          (await opCall).release();
        }

        {
          const wrapCall = calc.getWrapped({ expression: { literal: 99.5 } });
          const wrappedValPipe = wrapCall.wrapped().value();
          const readCall = wrappedValPipe.read();
          const [wrapRes, readRes] = await Promise.all([wrapCall, readCall]);
          assert.equal(wrapRes.results.getWrapped().getLabel(), "wrapped");
          assert.equal(readRes.results.getValue(), 99.5);
          readRes.release();
          wrappedValPipe.release();
          wrapRes.release();
        }

        {
          const addOp = calc.getOperator({ op: Calculator_Operator.ADD });
          const mulOp = calc.getOperator({ op: Calculator_Operator.MULTIPLY });
          const addFn = addOp.func();
          const mulFn = mulOp.func();
          const defCall = calc.defFunction((p, addCap) => {
            p.setParamCount(2);
            const outer = p.initBody().initCall();
            outer.setFunctionCapIndex(addCap(mulFn.client));
            const outerArgs = outer.initParams(2);
            const inner = outerArgs.get(0).initCall();
            inner.setFunctionCapIndex(addCap(addFn.client));
            const innerArgs = inner.initParams(2);
            innerArgs.get(0).setParameter(0);
            innerArgs.get(1).setParameter(1);
            outerArgs.get(1).setLiteral(2);
          });
          const fnPipe = defCall.func();
          const res = await fnPipe.call({ params: [10, 5] });
          assert.equal(res.results.getValue(), 30);
          res.release();
          fnPipe.release();
          (await defCall).release();
          addFn.release();
          mulFn.release();
          (await addOp).release();
          (await mulOp).release();
        }

        {
          let callbackCalls = 0;
          let resolveCallbackReleased: (() => void) | undefined;
          const callbackReleased = new Promise<void>((resolve) => {
            resolveCallbackReleased = resolve;
          });
          const tsFunc = new Calculator.Function.Server({
            call: (params, results) => {
              callbackCalls += 1;
              results.setValue(params.getParams().get(0) * 3 + 1);
            },
            onRelease: () => {
              resolveCallbackReleased?.();
            },
          });
          const evalCall = calc.evaluate((p, addCap) => {
            const call = p.initExpression().initCall();
            call.setFunctionCapIndex(addCap(tsFunc));
            call.initParams(1).get(0).setLiteral(7);
          });
          const valPipe = evalCall.value();
          const readRes = await valPipe.read();
          assert.equal(readRes.results.getValue(), 22);
          assert.equal(callbackCalls, 1);
          readRes.release();
          valPipe.release();
          (await evalCall).release();
          await callbackReleased;
        }

        {
          const seenOrder: number[] = [];
          const localFn = new Calculator.Function.Server({
            call: (params, results) => {
              const x = params.getParams().get(0);
              seenOrder.push(x);
              results.setValue(x * 3 + 1);
            },
          });
          const echoCall = boot.echoFunction((p, addCap) => {
            p.setFuncCapIndex(addCap(localFn));
          });
          const echoedPipe = echoCall.func();
          const pipeCall1 = echoedPipe.call({ params: [1] });
          const pipeCall2 = echoedPipe.call({ params: [2] });
          const echoRes = await echoCall;
          const resolvedCap = echoRes.results.getFuncClient(echoRes.getCap);
          assert.ok(resolvedCap !== null);
          echoRes.release();

          const directCall3 = resolvedCap.call({ params: [3] });
          const directCall4 = resolvedCap.call({ params: [4] });

          const [r1, r2, r3, r4] = await Promise.all([pipeCall1, pipeCall2, directCall3, directCall4]);
          assert.equal(r1.results.getValue(), 4);
          assert.equal(r2.results.getValue(), 7);
          assert.equal(r3.results.getValue(), 10);
          assert.equal(r4.results.getValue(), 13);
          assert.deepEqual(seenOrder, [1, 2, 3, 4]);
          r1.release();
          r2.release();
          r3.release();
          r4.release();
          echoedPipe.release();
          resolvedCap.release();
        }

        {
          const opCall = calc.getOperator({ op: Calculator_Operator.ADD });
          const addPipe = opCall.func();
          const firstEval = calc.evaluate({ expression: { literal: 10 } });
          const firstValPipe = firstEval.value();
          const secondEval = calc.evaluate((p, addCap) => {
            const call = p.initExpression().initCall();
            call.setFunctionCapIndex(addCap(addPipe.client));
            const args = call.initParams(2);
            args.get(0).setPreviousResultCapIndex(addCap(firstValPipe.client));
            args.get(1).setLiteral(32);
          });
          const secondValPipe = secondEval.value();
          const readRes = await secondValPipe.read();
          assert.equal(readRes.results.getValue(), 42);
          readRes.release();
          secondValPipe.release();
          (await secondEval).release();
          firstValPipe.release();
          (await firstEval).release();
          addPipe.release();
          (await opCall).release();
        }

        {
          const createRes = await boot.createTracked();
          const tracked = createRes.results.getCapClient(createRes.getCap);
          assert.ok(tracked !== null);
          createRes.release();

          const pingRes = await tracked.ping();
          assert.equal(pingRes.results.getReply(), "pong");
          pingRes.release();

          const stats1 = await boot.getStats();
          assert.equal(stats1.results.getActiveTracked(), 1);
          stats1.release();

          tracked.release();

          const waitRelRes = await boot.waitForRelease({ targetCount: 1 });
          assert.ok(waitRelRes.results.getReleased() >= 1);
          waitRelRes.release();

          const stats2 = await boot.getStats();
          assert.equal(stats2.results.getActiveTracked(), 0);
          stats2.release();
        }

        {
          const ac = new AbortController();
          const holdCall = boot.hold({ tag: "ts-cancel" }, { signal: ac.signal });
          const holdSettled = holdCall.then(
            () => "resolved",
            () => "rejected",
          );

          const waitHoldRes = await boot.waitForHold({ tag: "ts-cancel" });
          assert.equal(waitHoldRes.results.getStarted(), true);
          waitHoldRes.release();

          ac.abort();
          assert.equal(await holdSettled, "rejected");

          const waitCancelRes = await boot.waitForCanceledHold({ tag: "ts-cancel" });
          assert.equal(waitCancelRes.results.getCanceled(), true);
          waitCancelRes.release();

          const statsRes = await boot.getStats();
          assert.ok(statsRes.results.getCanceledHolds() >= 1);
          statsRes.release();
        }

        {
          await assert.rejects(
            () => boot.fail({ message: "boom-from-cpp" }),
            (err: unknown) => {
              assert.ok(err instanceof RpcExceptionError);
              assert.equal(err.rpcType, RpcExceptionType.FAILED);
              assert.match(err.message, /boom-from-cpp/u);
              return true;
            },
          );

          await assert.rejects(
            () => boot.unimplementedOp(),
            (err: unknown) => {
              assert.ok(err instanceof RpcExceptionError);
              assert.equal(err.rpcType, RpcExceptionType.UNIMPLEMENTED);
              return true;
            },
          );
        }

        calc.release();
        boot.release();
      })(),
      "TS client scenario against C++ server",
    );
    conn.close();
    socket.destroy();

    const exitCode = await withHangGuard(
      new Promise<number | null>((resolve, reject) => {
        if (proc.exitCode !== null) {
          resolve(proc.exitCode);
          return;
        }
        proc.once("exit", (code) => resolve(code));
        proc.once("error", reject);
      }),
      "C++ server exit",
    );
    assert.equal(exitCode, 0, `C++ server exited with ${String(exitCode)}:\n${stderrBuf}`);
  } finally {
    conn?.close();
    socket?.destroy();
    if (proc.exitCode === null) {
      proc.kill("SIGKILL");
    }
  }
}

async function runCppClientAgainstTsServer(binaryPath: string, packed: boolean): Promise<void> {
  const { capability, stats } = createTsInteropServer();
  const activeConnections = new Set<RpcConnection>();
  let observedPipelinedBeforeReturn = false;
  const returnedAnswerIds = new Set<number>();

  const server = net.createServer((socket) => {
    const transport = observeTransport(
      streamCapnpTransport(socket, undefined, packed),
      (frame) => {
        const { body } = decodeRpcMessage(frame);
        if (body.kind === "return") returnedAnswerIds.add(body.ret.answerId);
      },
      (frame) => {
        const { body } = decodeRpcMessage(frame);
        if (
          body.kind === "call"
          && body.call.target.kind === "promisedAnswer"
          && !returnedAnswerIds.has(body.call.target.answer.questionId)
        ) {
          observedPipelinedBeforeReturn = true;
        }
      },
    );
    const conn = new RpcConnection(transport, {
      bootstrap: capability,
    });
    activeConnections.add(conn);
    socket.once("close", () => {
      conn.close();
      activeConnections.delete(conn);
    });
  });

  const port = await withHangGuard(
    new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (addr === null || typeof addr === "string") {
          reject(new Error("Expected TCP address"));
          return;
        }
        resolve(addr.port);
      });
    }),
    "TS server listen",
  );

  let proc: ReturnType<typeof spawn> | undefined;
  try {
    const args = packed ? ["client", String(port), "--packed"] : ["client", String(port)];
    const child = spawn(binaryPath, args, { stdio: ["ignore", "pipe", "pipe"] });
    proc = child;
    let stderrBuf = "";
    let stdoutBuf = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString("utf-8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrBuf += chunk.toString("utf-8");
    });

    const exitCode = await withHangGuard(
      new Promise<number | null>((resolve, reject) => {
        if (child.exitCode !== null) {
          resolve(child.exitCode);
          return;
        }
        child.once("exit", (code) => resolve(code));
        child.once("error", reject);
      }),
      "C++ client exit",
    );
    assert.equal(exitCode, 0, `C++ client failed (code=${String(exitCode)}):\nstdout:\n${stdoutBuf}\nstderr:\n${stderrBuf}`);
    assert.equal(observedPipelinedBeforeReturn, true, "expected C++ client pipelined Calls to arrive before source Return");
    assert.equal(stats.activeTracked, 0);
    assert.ok(stats.releasedTracked >= 1);
    assert.ok(stats.canceledHolds >= 1);
  } finally {
    if (proc !== undefined && proc.exitCode === null) {
      proc.kill("SIGKILL");
    }
    for (const conn of activeConnections) conn.close();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }
}

test("live C++ libcapnp-rpc interop: capnp-typescript client <-> C++ TwoPartyServer (unpacked)", async () => {
  const bin = ensureCppInteropBinary();
  await runTsClientAgainstCppServer(bin, false);
});

test("live C++ libcapnp-rpc interop: capnp-typescript client <-> C++ TwoPartyServer (packed)", async () => {
  const bin = ensureCppInteropBinary();
  await runTsClientAgainstCppServer(bin, true);
});

test("live C++ libcapnp-rpc interop: C++ TwoPartyClient <-> capnp-typescript server (unpacked)", async () => {
  const bin = ensureCppInteropBinary();
  await runCppClientAgainstTsServer(bin, false);
});

test("live C++ libcapnp-rpc interop: C++ TwoPartyClient <-> capnp-typescript server (packed)", async () => {
  const bin = ensureCppInteropBinary();
  await runCppClientAgainstTsServer(bin, true);
});
