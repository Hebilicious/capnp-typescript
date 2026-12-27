import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import { test } from "node:test";

import { streamCapnpTransport } from "../src/node.ts";
import type { CapnpConnectionTransport } from "../src/framing.ts";
import { decodeRpcMessage } from "../src/rpc-schema.ts";
import {
  RpcConnection,
  RpcExceptionError,
  RpcExceptionType,
  initChildStruct,
  initStructAtPtr,
  readChildStruct,
  readInterfaceCapIndex,
  readRootStruct,
  writeInterfaceField,
} from "../src/rpc.ts";
import type { RpcCallContext, RpcCapability, RpcClientRef } from "../src/rpc.ts";
import { RpcMethodNotImplementedError } from "../src/rpc-types.ts";
import { Message, ObjectSize, Struct } from "../src/wire.ts";
import { ensureCppInteropBinary } from "./cpp-interop/build.ts";

const IFACE_RPC_INTEROP = 0xd046a3b72210e109n;
const IFACE_TRACKED = 0xde2023dad6297803n;
const IFACE_CALCULATOR = 0xc64a25475312bbb5n;
const IFACE_VALUE = 0xa1a7fa2f807c2363n;
const IFACE_FUNCTION = 0xac1462fa8bbb93can;

const EXPR_SIZE = ObjectSize.fromWords(2, 2);
const EXPR_WHICH_LITERAL = 0;
const EXPR_WHICH_PREVIOUS_RESULT = 1;
const EXPR_WHICH_PARAMETER = 2;
const EXPR_WHICH_CALL = 3;

const OP_ADD = 0;
const OP_SUBTRACT = 1;
const OP_MULTIPLY = 2;
const OP_DIVIDE = 3;

function writeLiteral(expr: Struct, value: number): void {
  expr.setUint16(8, EXPR_WHICH_LITERAL);
  expr.setFloat64(0, value);
}

function writeParameter(expr: Struct, index: number): void {
  expr.setUint16(8, EXPR_WHICH_PARAMETER);
  expr.setUint32(0, index);
}

function writePreviousResult(expr: Struct, valCapIndex: number): void {
  expr.setUint16(8, EXPR_WHICH_PREVIOUS_RESULT);
  writeInterfaceField(expr, 0, valCapIndex);
}

function writeCallExpr(
  expr: Struct,
  fnCapIndex: number,
  paramCount: number,
  buildParam: (index: number, paramStruct: Struct) => void,
): void {
  expr.setUint16(8, EXPR_WHICH_CALL);
  writeInterfaceField(expr, 0, fnCapIndex);
  const params = expr.initCompositeList(1, paramCount, EXPR_SIZE);
  for (let i = 0; i < paramCount; i++) {
    buildParam(i, params.getStruct(i));
  }
}

interface HoldState {
  started: boolean;
  canceled: boolean;
  completed: boolean;
  releaseFn: ((val: boolean) => void) | undefined;
  startWaiters: Array<() => void>;
  cancelWaiters: Array<() => void>;
}

interface ServerStats {
  activeTracked: number;
  releasedTracked: number;
  canceledHolds: number;
}

function createTsInteropServer(): { capability: RpcCapability; stats: ServerStats } {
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
      entry = {
        started: false,
        canceled: false,
        completed: false,
        releaseFn: undefined,
        startWaiters: [],
        cancelWaiters: [],
      };
      holds.set(tag, entry);
    }
    return entry;
  }

  function makeValueCap(val: number): RpcCapability {
    return {
      call: (ifaceId, methodId) => {
        if (ifaceId !== IFACE_VALUE || methodId !== 0) {
          throw new RpcMethodNotImplementedError(ifaceId, methodId);
        }
        return {
          build: (root) => {
            const res = initStructAtPtr(root, ObjectSize.fromWords(1, 0));
            res.setFloat64(0, val);
          },
        };
      },
    };
  }

  async function evalExpr(
    expr: Struct,
    fnParams: readonly number[],
    getCap: (index: number) => RpcClientRef | null,
  ): Promise<number> {
    const which = expr.getUint16(8);
    if (which === EXPR_WHICH_LITERAL) {
      return expr.getFloat64(0);
    }
    if (which === EXPR_WHICH_PREVIOUS_RESULT) {
      const capIndex = readInterfaceCapIndex(expr, 0);
      const valClient = capIndex === undefined ? null : getCap(capIndex);
      if (valClient === null) {
        throw new RpcExceptionError("Missing previousResult capability", RpcExceptionType.FAILED);
      }
      try {
        const readRes = await valClient.call(IFACE_VALUE, 0, (root) => {
          initStructAtPtr(root, new ObjectSize(0, 0));
        }).promise;
        try {
          return readRootStruct(readRes.content).getFloat64(0);
        } finally {
          readRes.release();
        }
      } finally {
        valClient.release();
      }
    }
    if (which === EXPR_WHICH_PARAMETER) {
      const idx = expr.getUint32(0);
      const v = fnParams[idx];
      if (v === undefined) {
        throw new RpcExceptionError(`Parameter ${idx} out of range`, RpcExceptionType.FAILED);
      }
      return v;
    }
    if (which === EXPR_WHICH_CALL) {
      const capIndex = readInterfaceCapIndex(expr, 0);
      const fnClient = capIndex === undefined ? null : getCap(capIndex);
      if (fnClient === null) {
        throw new RpcExceptionError("Missing function capability", RpcExceptionType.FAILED);
      }
      try {
        const paramsList = expr.getList(1);
        const evaluated: number[] = [];
        for (let i = 0; i < paramsList.length; i++) {
          evaluated.push(await evalExpr(paramsList.getStruct(i), fnParams, getCap));
        }
        const callRes = await fnClient.call(IFACE_FUNCTION, 0, (root) => {
          const p = initStructAtPtr(root, new ObjectSize(0, 1));
          const list = p.getPointer(0).initFloat64List(evaluated.length);
          for (let i = 0; i < evaluated.length; i++) {
            list.set(i, evaluated[i] ?? 0);
          }
        }).promise;
        try {
          return readRootStruct(callRes.content).getFloat64(0);
        } finally {
          callRes.release();
        }
      } finally {
        fnClient.release();
      }
    }
    throw new RpcExceptionError(`Unknown expression discriminant ${which}`, RpcExceptionType.FAILED);
  }

  function makeOperatorCap(op: number): RpcCapability {
    return {
      call: (ifaceId, methodId, params) => {
        if (ifaceId !== IFACE_FUNCTION || methodId !== 0) {
          throw new RpcMethodNotImplementedError(ifaceId, methodId);
        }
        const list = readRootStruct(params).getPointer(0).getFloat64List();
        if (list.length !== 2) {
          throw new RpcExceptionError("Expected 2 parameters", RpcExceptionType.FAILED);
        }
        const a = list.get(0);
        const b = list.get(1);
        let result = 0;
        if (op === OP_ADD) result = a + b;
        else if (op === OP_SUBTRACT) result = a - b;
        else if (op === OP_MULTIPLY) result = a * b;
        else if (op === OP_DIVIDE) result = a / b;
        else throw new RpcExceptionError(`Unknown operator ${op}`, RpcExceptionType.FAILED);
        return {
          build: (root) => {
            initStructAtPtr(root, ObjectSize.fromWords(1, 0)).setFloat64(0, result);
          },
        };
      },
    };
  }

  function collectExprCaps(expr: Struct, ctx: RpcCallContext, saved: Map<number, RpcClientRef>): void {
    const which = expr.getUint16(8);
    if (which === EXPR_WHICH_PREVIOUS_RESULT || which === EXPR_WHICH_CALL) {
      const idx = readInterfaceCapIndex(expr, 0);
      if (idx !== undefined && !saved.has(idx)) {
        const cap = ctx.getCap(idx);
        if (cap !== null) saved.set(idx, cap);
      }
      if (which === EXPR_WHICH_CALL) {
        const list = expr.getList(1);
        for (let i = 0; i < list.length; i++) {
          collectExprCaps(list.getStruct(i), ctx, saved);
        }
      }
    }
  }

  const calculatorCap: RpcCapability = {
    call: async (ifaceId, methodId, params, ctx) => {
      if (ifaceId !== IFACE_CALCULATOR) {
        throw new RpcMethodNotImplementedError(ifaceId, methodId);
      }
      const root = readRootStruct(params);
      if (methodId === 0) {
        const val = await evalExpr(readChildStruct(root, 0), [], (idx) => ctx.getCap(idx));
        return {
          build: (outRoot, exportCap) => {
            const res = initStructAtPtr(outRoot, new ObjectSize(0, 1));
            writeInterfaceField(res, 0, exportCap(makeValueCap(val)));
          },
        };
      }
      if (methodId === 1) {
        const paramCount = root.getUint32(0);
        const bodyStruct = readChildStruct(root, 0);
        const savedMsg = new Message();
        savedMsg.rootPointer().setStruct(bodyStruct);
        const savedCaps = new Map<number, RpcClientRef>();
        collectExprCaps(bodyStruct, ctx, savedCaps);
        const fnCap: RpcCapability = {
          call: async (fnIface, fnMethod, fnParams) => {
            if (fnIface !== IFACE_FUNCTION || fnMethod !== 0) {
              throw new RpcMethodNotImplementedError(fnIface, fnMethod);
            }
            const list = readRootStruct(fnParams).getPointer(0).getFloat64List();
            if (list.length !== paramCount) {
              throw new RpcExceptionError("Wrong number of parameters", RpcExceptionType.FAILED);
            }
            const args: number[] = [];
            for (let i = 0; i < list.length; i++) args.push(list.get(i));
            const val = await evalExpr(savedMsg.getRootStruct(), args, (idx) => {
              const cap = savedCaps.get(idx);
              if (cap === undefined) return null;
              return {
                call: (i, m, b, o) => cap.call(i, m, b, o),
                release: () => {},
              };
            });
            return {
              build: (outRoot) => {
                initStructAtPtr(outRoot, ObjectSize.fromWords(1, 0)).setFloat64(0, val);
              },
            };
          },
          onRelease: () => {
            for (const cap of savedCaps.values()) cap.release();
            savedCaps.clear();
          },
        };
        return {
          build: (outRoot, exportCap) => {
            const res = initStructAtPtr(outRoot, new ObjectSize(0, 1));
            writeInterfaceField(res, 0, exportCap(fnCap));
          },
        };
      }
      if (methodId === 2) {
        const op = root.getUint16(0);
        return {
          build: (outRoot, exportCap) => {
            const res = initStructAtPtr(outRoot, new ObjectSize(0, 1));
            writeInterfaceField(res, 0, exportCap(makeOperatorCap(op)));
          },
        };
      }
      if (methodId === 3) {
        const val = await evalExpr(readChildStruct(root, 0), [], (idx) => ctx.getCap(idx));
        return {
          build: (outRoot, exportCap) => {
            const res = initStructAtPtr(outRoot, new ObjectSize(0, 1));
            const wrapped = initChildStruct(res, 0, new ObjectSize(0, 2));
            wrapped.setText(0, "wrapped");
            writeInterfaceField(wrapped, 1, exportCap(makeValueCap(val)));
          },
        };
      }
      throw new RpcMethodNotImplementedError(ifaceId, methodId);
    },
  };

  function makeTrackedCap(): RpcCapability {
    stats.activeTracked += 1;
    let released = false;
    return {
      call: (ifaceId, methodId) => {
        if (ifaceId !== IFACE_TRACKED || methodId !== 0) {
          throw new RpcMethodNotImplementedError(ifaceId, methodId);
        }
        return {
          build: (outRoot) => {
            initStructAtPtr(outRoot, new ObjectSize(0, 1)).setText(0, "pong");
          },
        };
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
    };
  }

  const interopCap: RpcCapability = {
    call: async (ifaceId, methodId, params, ctx) => {
      if (ifaceId !== IFACE_RPC_INTEROP) {
        throw new RpcMethodNotImplementedError(ifaceId, methodId);
      }
      const root = readRootStruct(params);
      if (methodId === 0) {
        return {
          build: (outRoot, exportCap) => {
            const res = initStructAtPtr(outRoot, new ObjectSize(0, 1));
            writeInterfaceField(res, 0, exportCap(calculatorCap));
          },
        };
      }
      if (methodId === 1) {
        throw new RpcExceptionError(root.getText(0), RpcExceptionType.FAILED);
      }
      if (methodId === 2) {
        throw new RpcMethodNotImplementedError(ifaceId, methodId);
      }
      if (methodId === 3) {
        const tag = root.getText(0);
        const entry = getOrCreateHold(tag);
        entry.started = true;
        for (const w of entry.startWaiters.splice(0)) w();
        const releasedVal = await new Promise<boolean>((resolve, reject) => {
          const onAbort = () => {
            if (!entry.completed) {
              entry.canceled = true;
              entry.releaseFn = undefined;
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
          entry.releaseFn = (v: boolean) => {
            entry.completed = true;
            entry.releaseFn = undefined;
            ctx.signal.removeEventListener("abort", onAbort);
            resolve(v);
          };
        });
        return {
          build: (outRoot) => {
            initStructAtPtr(outRoot, ObjectSize.fromWords(1, 0)).setBool(0, releasedVal);
          },
        };
      }
      if (methodId === 4) {
        const tag = root.getText(0);
        const entry = getOrCreateHold(tag);
        if (!entry.started) {
          await new Promise<void>((resolve) => {
            entry.startWaiters.push(resolve);
          });
        }
        return {
          build: (outRoot) => {
            initStructAtPtr(outRoot, ObjectSize.fromWords(1, 0)).setBool(0, true);
          },
        };
      }
      if (methodId === 5) {
        const tag = root.getText(0);
        const entry = holds.get(tag);
        const ok = entry?.releaseFn !== undefined;
        entry?.releaseFn?.(true);
        return {
          build: (outRoot) => {
            initStructAtPtr(outRoot, ObjectSize.fromWords(1, 0)).setBool(0, ok);
          },
        };
      }
      if (methodId === 6) {
        const tag = root.getText(0);
        const entry = getOrCreateHold(tag);
        if (!entry.canceled) {
          await new Promise<void>((resolve) => {
            entry.cancelWaiters.push(resolve);
          });
        }
        return {
          build: (outRoot) => {
            initStructAtPtr(outRoot, ObjectSize.fromWords(1, 0)).setBool(0, true);
          },
        };
      }
      if (methodId === 7) {
        return {
          build: (outRoot, exportCap) => {
            const res = initStructAtPtr(outRoot, new ObjectSize(0, 1));
            writeInterfaceField(res, 0, exportCap(makeTrackedCap()));
          },
        };
      }
      if (methodId === 8) {
        const target = root.getUint32(0);
        const count = stats.releasedTracked >= target
          ? stats.releasedTracked
          : await new Promise<number>((resolve) => {
              releaseWaiters.push({ target, resolve });
            });
        return {
          build: (outRoot) => {
            initStructAtPtr(outRoot, ObjectSize.fromWords(1, 0)).setUint32(0, count);
          },
        };
      }
      if (methodId === 9) {
        return {
          build: (outRoot) => {
            const res = initStructAtPtr(outRoot, ObjectSize.fromWords(2, 0));
            res.setUint32(0, stats.activeTracked);
            res.setUint32(4, stats.releasedTracked);
            res.setUint32(8, stats.canceledHolds);
          },
        };
      }
      if (methodId === 10) {
        const idx = readInterfaceCapIndex(root, 0);
        const fnClient = idx === undefined ? null : ctx.getCap(idx);
        if (fnClient === null) {
          throw new RpcExceptionError("Missing func parameter", RpcExceptionType.FAILED);
        }
        return {
          build: (outRoot, exportCap) => {
            const res = initStructAtPtr(outRoot, new ObjectSize(0, 1));
            writeInterfaceField(res, 0, exportCap(fnClient));
            fnClient.release();
          },
        };
      }
      throw new RpcMethodNotImplementedError(ifaceId, methodId);
    },
  };

  return { capability: interopCap, stats };
}

const PROCESS_HANG_GUARD_MS = 20_000;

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
        const boot = clientConn.bootstrap();

    {
      const calcCall = boot.call(IFACE_RPC_INTEROP, 0, (root) => {
        initStructAtPtr(root, new ObjectSize(0, 0));
      });
      const calcPipe = calcCall.pipeline(0);
      const evalCall = calcPipe.call(IFACE_CALCULATOR, 0, (root) => {
        const p = initStructAtPtr(root, new ObjectSize(0, 1));
        writeLiteral(initChildStruct(p, 0, EXPR_SIZE), 42);
      });
      const valPipe = evalCall.pipeline(0);
      const readCall = valPipe.call(IFACE_VALUE, 0, (root) => {
        initStructAtPtr(root, new ObjectSize(0, 0));
      });

      const txCalcIdx = wireLog.findIndex((e) => e.dir === "tx" && e.kind === "call" && e.qid === calcCall.questionId);
      const txEvalIdx = wireLog.findIndex((e) => e.dir === "tx" && e.kind === "call" && e.qid === evalCall.questionId && e.targetQid === calcCall.questionId);
      const txReadIdx = wireLog.findIndex((e) => e.dir === "tx" && e.kind === "call" && e.qid === readCall.questionId && e.targetQid === evalCall.questionId);
      const rxCalcIdx = wireLog.findIndex((e) => e.dir === "rx" && e.kind === "return" && e.qid === calcCall.questionId);
      assert.ok(txCalcIdx >= 0 && txEvalIdx > txCalcIdx && txReadIdx > txEvalIdx, "expected 3-hop pipelined Call frames on wire");
      assert.equal(rxCalcIdx, -1, "expected all 3 pipelined Calls transmitted before first Return arrived (1-RTT)");

      const readRes = await readCall.promise;
      assert.equal(readRootStruct(readRes.content).getFloat64(0), 42);
      readRes.release();
      valPipe.release();
      (await evalCall.promise).release();
      calcPipe.release();
      (await calcCall.promise).release();
    }

    const calcResp = await boot.call(IFACE_RPC_INTEROP, 0, (root) => {
      initStructAtPtr(root, new ObjectSize(0, 0));
    }).promise;
    const calcCapIdx = readInterfaceCapIndex(readRootStruct(calcResp.content), 0);
    assert.notEqual(calcCapIdx, undefined);
    const calc = calcResp.getCap(calcCapIdx ?? 0);
    assert.ok(calc !== null);
    calcResp.release();

    {
      const opCall = calc.call(IFACE_CALCULATOR, 2, (root) => {
        initStructAtPtr(root, ObjectSize.fromWords(1, 0)).setUint16(0, OP_ADD);
      });
      const addPipe = opCall.pipeline(0);
      const evalCall = calc.call(IFACE_CALCULATOR, 0, (root, addCap) => {
        const p = initStructAtPtr(root, new ObjectSize(0, 1));
        const expr = initChildStruct(p, 0, EXPR_SIZE);
        writeCallExpr(expr, addCap(addPipe), 2, (i, arg) => {
          writeLiteral(arg, i === 0 ? 12 : 30);
        });
      });
      const valPipe = evalCall.pipeline(0);
      const readRes = await valPipe.call(IFACE_VALUE, 0, (root) => {
        initStructAtPtr(root, new ObjectSize(0, 0));
      }).promise;
      assert.equal(readRootStruct(readRes.content).getFloat64(0), 42);
      readRes.release();
      valPipe.release();
      (await evalCall.promise).release();
      addPipe.release();
      (await opCall.promise).release();
    }

    {
      const wrapCall = calc.call(IFACE_CALCULATOR, 3, (root) => {
        const p = initStructAtPtr(root, new ObjectSize(0, 1));
        writeLiteral(initChildStruct(p, 0, EXPR_SIZE), 99.5);
      });
      const wrappedValPipe = wrapCall.pipeline(0, 1);
      const readCall = wrappedValPipe.call(IFACE_VALUE, 0, (root) => {
        initStructAtPtr(root, new ObjectSize(0, 0));
      });
      const [wrapRes, readRes] = await Promise.all([wrapCall.promise, readCall.promise]);
      assert.equal(readChildStruct(readRootStruct(wrapRes.content), 0).getText(0), "wrapped");
      assert.equal(readRootStruct(readRes.content).getFloat64(0), 99.5);
      readRes.release();
      wrappedValPipe.release();
      wrapRes.release();
    }

    {
      const addOp = calc.call(IFACE_CALCULATOR, 2, (root) => {
        initStructAtPtr(root, ObjectSize.fromWords(1, 0)).setUint16(0, OP_ADD);
      });
      const mulOp = calc.call(IFACE_CALCULATOR, 2, (root) => {
        initStructAtPtr(root, ObjectSize.fromWords(1, 0)).setUint16(0, OP_MULTIPLY);
      });
      const addFn = addOp.pipeline(0);
      const mulFn = mulOp.pipeline(0);
      const defCall = calc.call(IFACE_CALCULATOR, 1, (root, addCap) => {
        const p = initStructAtPtr(root, ObjectSize.fromWords(1, 1));
        p.setUint32(0, 2);
        const body = initChildStruct(p, 0, EXPR_SIZE);
        writeCallExpr(body, addCap(mulFn), 2, (i, arg) => {
          if (i === 0) {
            writeCallExpr(arg, addCap(addFn), 2, (j, inner) => {
              writeParameter(inner, j);
            });
          } else {
            writeLiteral(arg, 2);
          }
        });
      });
      const fnPipe = defCall.pipeline(0);
      const fnCall = fnPipe.call(IFACE_FUNCTION, 0, (root) => {
        const p = initStructAtPtr(root, new ObjectSize(0, 1));
        const list = p.getPointer(0).initFloat64List(2);
        list.set(0, 10);
        list.set(1, 5);
      });
      const res = await fnCall.promise;
      assert.equal(readRootStruct(res.content).getFloat64(0), 30);
      res.release();
      fnPipe.release();
      (await defCall.promise).release();
      addFn.release();
      mulFn.release();
      (await addOp.promise).release();
      (await mulOp.promise).release();
    }

    {
      let callbackCalls = 0;
      let resolveCallbackReleased: (() => void) | undefined;
      const callbackReleased = new Promise<void>((resolve) => {
        resolveCallbackReleased = resolve;
      });
      const tsFunc: RpcCapability = {
        call: (ifaceId, methodId, params) => {
          assert.equal(ifaceId, IFACE_FUNCTION);
          assert.equal(methodId, 0);
          callbackCalls += 1;
          const x = readRootStruct(params).getPointer(0).getFloat64List().get(0);
          return {
            build: (outRoot) => {
              initStructAtPtr(outRoot, ObjectSize.fromWords(1, 0)).setFloat64(0, x * 3 + 1);
            },
          };
        },
        onRelease: () => {
          resolveCallbackReleased?.();
        },
      };
      const evalCall = calc.call(IFACE_CALCULATOR, 0, (root, addCap) => {
        const p = initStructAtPtr(root, new ObjectSize(0, 1));
        const expr = initChildStruct(p, 0, EXPR_SIZE);
        writeCallExpr(expr, addCap(tsFunc), 1, (_i, arg) => {
          writeLiteral(arg, 7);
        });
      });
      const valPipe = evalCall.pipeline(0);
      const readRes = await valPipe.call(IFACE_VALUE, 0, (root) => {
        initStructAtPtr(root, new ObjectSize(0, 0));
      }).promise;
      assert.equal(readRootStruct(readRes.content).getFloat64(0), 22);
      assert.equal(callbackCalls, 1);
      readRes.release();
      valPipe.release();
      (await evalCall.promise).release();
      await callbackReleased;
    }

    {
      const seenOrder: number[] = [];
      const localFn: RpcCapability = {
        call: (_iface, _method, params) => {
          const x = readRootStruct(params).getPointer(0).getFloat64List().get(0);
          seenOrder.push(x);
          return {
            build: (outRoot) => {
              initStructAtPtr(outRoot, ObjectSize.fromWords(1, 0)).setFloat64(0, x * 3 + 1);
            },
          };
        },
      };
      const echoCall = boot.call(IFACE_RPC_INTEROP, 10, (root, addCap) => {
        const p = initStructAtPtr(root, new ObjectSize(0, 1));
        writeInterfaceField(p, 0, addCap(localFn));
      });
      const echoedPipe = echoCall.pipeline(0);
      const pipeCall1 = echoedPipe.call(IFACE_FUNCTION, 0, (root) => {
        const p = initStructAtPtr(root, new ObjectSize(0, 1));
        p.getPointer(0).initFloat64List(1).set(0, 1);
      });
      const pipeCall2 = echoedPipe.call(IFACE_FUNCTION, 0, (root) => {
        const p = initStructAtPtr(root, new ObjectSize(0, 1));
        p.getPointer(0).initFloat64List(1).set(0, 2);
      });
      const echoRes = await echoCall.promise;
      const resolvedIdx = readInterfaceCapIndex(readRootStruct(echoRes.content), 0);
      assert.notEqual(resolvedIdx, undefined);
      const resolvedCap = echoRes.getCap(resolvedIdx ?? 0);
      assert.ok(resolvedCap !== null);
      echoRes.release();

      const directCall3 = resolvedCap.call(IFACE_FUNCTION, 0, (root) => {
        const p = initStructAtPtr(root, new ObjectSize(0, 1));
        p.getPointer(0).initFloat64List(1).set(0, 3);
      });
      const directCall4 = resolvedCap.call(IFACE_FUNCTION, 0, (root) => {
        const p = initStructAtPtr(root, new ObjectSize(0, 1));
        p.getPointer(0).initFloat64List(1).set(0, 4);
      });

      const [r1, r2, r3, r4] = await Promise.all([
        pipeCall1.promise,
        pipeCall2.promise,
        directCall3.promise,
        directCall4.promise,
      ]);
      assert.equal(readRootStruct(r1.content).getFloat64(0), 4);
      assert.equal(readRootStruct(r2.content).getFloat64(0), 7);
      assert.equal(readRootStruct(r3.content).getFloat64(0), 10);
      assert.equal(readRootStruct(r4.content).getFloat64(0), 13);
      assert.deepEqual(seenOrder, [1, 2, 3, 4]);
      r1.release();
      r2.release();
      r3.release();
      r4.release();
      echoedPipe.release();
      resolvedCap.release();
    }

    {
      const opCall = calc.call(IFACE_CALCULATOR, 2, (root) => {
        initStructAtPtr(root, ObjectSize.fromWords(1, 0)).setUint16(0, OP_ADD);
      });
      const addPipe = opCall.pipeline(0);
      const firstEval = calc.call(IFACE_CALCULATOR, 0, (root) => {
        const p = initStructAtPtr(root, new ObjectSize(0, 1));
        writeLiteral(initChildStruct(p, 0, EXPR_SIZE), 10);
      });
      const firstValPipe = firstEval.pipeline(0);
      const secondEval = calc.call(IFACE_CALCULATOR, 0, (root, addCap) => {
        const p = initStructAtPtr(root, new ObjectSize(0, 1));
        const expr = initChildStruct(p, 0, EXPR_SIZE);
        writeCallExpr(expr, addCap(addPipe), 2, (i, arg) => {
          if (i === 0) writePreviousResult(arg, addCap(firstValPipe));
          else writeLiteral(arg, 32);
        });
      });
      const secondValPipe = secondEval.pipeline(0);
      const readRes = await secondValPipe.call(IFACE_VALUE, 0, (root) => {
        initStructAtPtr(root, new ObjectSize(0, 0));
      }).promise;
      assert.equal(readRootStruct(readRes.content).getFloat64(0), 42);
      readRes.release();
      secondValPipe.release();
      (await secondEval.promise).release();
      firstValPipe.release();
      (await firstEval.promise).release();
      addPipe.release();
      (await opCall.promise).release();
    }

    {
      const createRes = await boot.call(IFACE_RPC_INTEROP, 7, (root) => {
        initStructAtPtr(root, new ObjectSize(0, 0));
      }).promise;
      const capIdx = readInterfaceCapIndex(readRootStruct(createRes.content), 0);
      assert.notEqual(capIdx, undefined);
      const tracked = createRes.getCap(capIdx ?? 0);
      assert.ok(tracked !== null);
      createRes.release();

      const pingRes = await tracked.call(IFACE_TRACKED, 0, (root) => {
        initStructAtPtr(root, new ObjectSize(0, 0));
      }).promise;
      assert.equal(readRootStruct(pingRes.content).getText(0), "pong");
      pingRes.release();

      const stats1 = await boot.call(IFACE_RPC_INTEROP, 9, (root) => {
        initStructAtPtr(root, new ObjectSize(0, 0));
      }).promise;
      assert.equal(readRootStruct(stats1.content).getUint32(0), 1);
      stats1.release();

      tracked.release();

      const waitRelRes = await boot.call(IFACE_RPC_INTEROP, 8, (root) => {
        initStructAtPtr(root, ObjectSize.fromWords(1, 0)).setUint32(0, 1);
      }).promise;
      assert.ok(readRootStruct(waitRelRes.content).getUint32(0) >= 1);
      waitRelRes.release();

      const stats2 = await boot.call(IFACE_RPC_INTEROP, 9, (root) => {
        initStructAtPtr(root, new ObjectSize(0, 0));
      }).promise;
      assert.equal(readRootStruct(stats2.content).getUint32(0), 0);
      stats2.release();
    }

    {
      const ac = new AbortController();
      const holdCall = boot.call(
        IFACE_RPC_INTEROP,
        3,
        (root) => {
          initStructAtPtr(root, new ObjectSize(0, 1)).setText(0, "ts-cancel");
        },
        { signal: ac.signal },
      );
      const holdSettled = holdCall.promise.then(
        () => "resolved",
        () => "rejected",
      );

      const waitHoldRes = await boot.call(IFACE_RPC_INTEROP, 4, (root) => {
        initStructAtPtr(root, new ObjectSize(0, 1)).setText(0, "ts-cancel");
      }).promise;
      assert.equal(readRootStruct(waitHoldRes.content).getBool(0), true);
      waitHoldRes.release();

      ac.abort();
      assert.equal(await holdSettled, "rejected");

      const waitCancelRes = await boot.call(IFACE_RPC_INTEROP, 6, (root) => {
        initStructAtPtr(root, new ObjectSize(0, 1)).setText(0, "ts-cancel");
      }).promise;
      assert.equal(readRootStruct(waitCancelRes.content).getBool(0), true);
      waitCancelRes.release();

      const statsRes = await boot.call(IFACE_RPC_INTEROP, 9, (root) => {
        initStructAtPtr(root, new ObjectSize(0, 0));
      }).promise;
      assert.ok(readRootStruct(statsRes.content).getUint32(8) >= 1);
      statsRes.release();
    }

    {
      await assert.rejects(
        () =>
          boot.call(IFACE_RPC_INTEROP, 1, (root) => {
            initStructAtPtr(root, new ObjectSize(0, 1)).setText(0, "boom-from-cpp");
          }).promise,
        (err: unknown) => {
          assert.ok(err instanceof RpcExceptionError);
          assert.equal(err.rpcType, RpcExceptionType.FAILED);
          assert.match(err.message, /boom-from-cpp/u);
          return true;
        },
      );

      await assert.rejects(
        () =>
          boot.call(IFACE_RPC_INTEROP, 2, (root) => {
            initStructAtPtr(root, new ObjectSize(0, 0));
          }).promise,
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
