import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import * as fc from "fast-check";

import { compileCodeGeneratorRequest } from "../src/compiler.ts";
import {
  PackedStreamFrameDecoder,
  StreamFrameDecoder,
  packCapnpFrame,
  unpackCapnpFrame,
} from "../src/framing.ts";
import {
  CapnpWireError,
  ElementSize,
  Message,
  ObjectSize,
  canonicalizeFlat,
  canonicalizeFrame,
} from "../src/wire.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");
const schemaPath = path.join(repoRoot, "testdata/spec-corpus.capnp");
const srcWirePath = path.join(repoRoot, "src/wire.ts");
const srcFramingPath = path.join(repoRoot, "src/framing.ts");
const srcRpcTypesPath = path.join(repoRoot, "src/rpc-types.ts");
const fastCheckEntry = import.meta.resolve("fast-check");

function makeWorktreeScratchDir(prefix: string): string {
  const tmpRoot = path.join(repoRoot, ".tmp");
  mkdirSync(tmpRoot, { recursive: true });
  return mkdtempSync(path.join(tmpRoot, prefix));
}

function capnpConvert(fromTo: string, input: Uint8Array | string, typeName?: string, extraArgs: readonly string[] = []): Uint8Array {
  const args = ["convert", ...extraArgs, fromTo];
  if (typeName !== undefined) {
    args.push(schemaPath, typeName);
  }
  const buf = execFileSync("capnp", args, {
    cwd: repoRoot,
    input: typeof input === "string" ? input : Buffer.from(input),
  });
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function compileSpecCorpus(outDir: string): void {
  const cgrBuf = execFileSync("capnp", ["compile", "-o-", "testdata/spec-corpus.capnp"], {
    cwd: repoRoot,
  });
  const cgr = new Uint8Array(cgrBuf.buffer, cgrBuf.byteOffset, cgrBuf.byteLength);
  const files = compileCodeGeneratorRequest(cgr, {
    runtimeImport: srcWirePath,
    rpcTypesImport: srcRpcTypesPath,
    importExtension: ".ts",
  });
  for (const file of files) {
    const target = path.join(outDir, file.outputFilename);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, file.content, "utf-8");
  }
}

function strictCheckGeneratedDir(outDir: string): void {
  writeFileSync(
    path.join(outDir, "package.json"),
    JSON.stringify({ name: "capnp-ts-spec-corpus-check", private: true, type: "module" }, null, 2),
  );
  const tsconfigPath = path.join(outDir, "tsconfig.json");
  writeFileSync(
    tsconfigPath,
    JSON.stringify(
      {
        compilerOptions: {
          target: "esnext",
          module: "nodenext",
          moduleResolution: "nodenext",
          strict: true,
          noEmit: true,
          noUncheckedIndexedAccess: true,
          exactOptionalPropertyTypes: true,
          noImplicitOverride: true,
          noImplicitReturns: true,
          noFallthroughCasesInSwitch: true,
          noUnusedLocals: true,
          noUnusedParameters: true,
          allowUnreachableCode: false,
          allowUnusedLabels: false,
          verbatimModuleSyntax: true,
          erasableSyntaxOnly: true,
          allowImportingTsExtensions: true,
          skipLibCheck: false,
          typeRoots: [path.join(repoRoot, "node_modules/@types")],
          types: ["node"],
        },
        include: ["testdata/**/*.ts"],
      },
      null,
      2,
    ),
  );

  execFileSync(path.join(repoRoot, "node_modules/.bin/tsc"), ["-p", tsconfigPath], {
    cwd: repoRoot,
    stdio: "inherit",
  });

  const rawOxlint: unknown = JSON.parse(readFileSync(path.join(repoRoot, ".oxlintrc.json"), "utf-8"));
  if (typeof rawOxlint !== "object" || rawOxlint === null) {
    throw new Error("Invalid .oxlintrc.json");
  }
  const oxlintCfgPath = path.join(outDir, ".oxlintrc.json");
  writeFileSync(oxlintCfgPath, JSON.stringify({ ...rawOxlint, ignorePatterns: [] }, null, 2));
  execFileSync(
    path.join(repoRoot, "node_modules/.bin/oxlint"),
    ["--no-ignore", "--type-aware", "--deny-warnings", "--config", oxlintCfgPath, "--tsconfig", tsconfigPath, path.join(outDir, "testdata")],
    { cwd: repoRoot, stdio: "inherit" },
  );
}

test("UTF-8 edge cases: BOM, multi-byte BMP, astral surrogates, and embedded NUL rejection", () => {
  const validStrings = [
    "",
    "\uFEFFbom-prefixed",
    "日本語テスト Ω αβγδε",
    "astral: 🚀 𝄞 𐐷",
    "mixed\t\n\r\"'\\",
  ];
  for (const text of validStrings) {
    const msg = new Message();
    const s = msg.initRootStruct(ObjectSize.fromWords(0, 1));
    s.setText(0, text);
    const frame = msg.toBytes();
    const decoded = Message.fromBytes(frame).getRootStruct().getText(0);
    assert.equal(decoded, text);
    assert.deepEqual(canonicalizeFlat(frame), capnpConvert("binary:canonical", frame));
    const cppDecoded = execFileSync("capnp", ["decode", schemaPath, "PtrOnlyStruct"], {
      cwd: repoRoot,
      input: Buffer.from(frame),
      encoding: "utf-8",
    });
    const cppReencoded = capnpConvert("text:binary", cppDecoded, "PtrOnlyStruct");
    assert.equal(Message.fromBytes(cppReencoded).getRootStruct().getText(0), text);
  }

  const badWrite = new Message();
  const ws = badWrite.initRootStruct(ObjectSize.fromWords(0, 1));
  assert.throws(
    () => ws.setText(0, "before\0after"),
    (err: unknown) => err instanceof CapnpWireError && err.code === "invalid-argument",
  );

  const rawMsg = new Message();
  const rs = rawMsg.initRootStruct(ObjectSize.fromWords(0, 1));
  const rawList = rs.getPointer(0).initList(ElementSize.BYTE, 6);
  const rawBytes = new Uint8Array([0x61, 0x62, 0x00, 0x63, 0x64, 0x00]);
  for (let i = 0; i < rawBytes.length; i++) {
    rawList.setUint8(i, rawBytes[i] ?? 0);
  }
  const rawFrame = rawMsg.toBytes();
  assert.throws(
    () => Message.fromBytes(rawFrame).getRootStruct().getText(0),
    (err: unknown) => err instanceof CapnpWireError && err.code === "invalid-utf8",
  );
});

test("spec-corpus.capnp edge-case corpus: boundaries, XOR defaults, deep trees, groups/unions, lists, multi-segment far/double-far, evolution, and canonicalization", () => {
  const workDir = makeWorktreeScratchDir("corpus-");
  try {
    compileSpecCorpus(workDir);
    const generated = readFileSync(path.join(workDir, "testdata/spec-corpus.capnp.ts"), "utf-8");
    assert.doesNotMatch(generated, /\bany\b/);
    assert.doesNotMatch(generated, /@ts-/);
    assert.doesNotMatch(generated, /oxlint-disable/);
    strictCheckGeneratedDir(workDir);

    const runnerPath = path.join(workDir, "corpus-runner.ts");
    writeFileSync(
      runnerPath,
      `
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { Message, canonicalizeFlat, canonicalizeFrame } from ${JSON.stringify(srcWirePath)};
import { PackedStreamFrameDecoder, packCapnpFrame, unpackCapnpFrame } from ${JSON.stringify(srcFramingPath)};
import {
  CorpusMessage,
  CorpusMessage_outerGroup_innerUnion_Which,
  CorpusMessage_topChoice_Which,
  DefaultsAll,
  DefaultsAll_unionWithDefault_Which,
  DeepTree_branch_Which,
  EvolveNew,
  EvolveOld,
  TestEnum,
} from "./testdata/spec-corpus.capnp.ts";

const schemaPath = ${JSON.stringify(schemaPath)};

function capnpConvert(fromTo: string, input: Uint8Array | string, typeName?: string, extraArgs: readonly string[] = []): Uint8Array {
  const args = ["convert", ...extraArgs, fromTo];
  if (typeName !== undefined) args.push(schemaPath, typeName);
  const buf = execFileSync("capnp", args, { input: typeof input === "string" ? input : Buffer.from(input) });
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function capnpDecode(typeName: string, bytes: Uint8Array): string {
  return execFileSync("capnp", ["decode", schemaPath, typeName], { input: Buffer.from(bytes), encoding: "utf-8" });
}

function assertParityWithCpp(typeName: string, frame: Uint8Array, checkTextRoundTrip = true): Uint8Array {
  const tsCanonFrame = canonicalizeFrame(frame);
  const tsCanonFlat = canonicalizeFlat(frame);
  const cppCanonFlat = capnpConvert("binary:canonical", frame);
  assert.deepEqual(tsCanonFlat, cppCanonFlat, \`canonicalizeFlat mismatch for \${typeName}\`);
  assert.deepEqual(tsCanonFrame.subarray(8), cppCanonFlat, \`canonicalizeFrame payload mismatch for \${typeName}\`);

  const tsPacked = packCapnpFrame(frame);
  assert.deepEqual(unpackCapnpFrame(tsPacked), frame, \`TS unpack of TS packed failed for \${typeName}\`);
  const cppUnpackedFromTs = capnpConvert("packed:binary", tsPacked);
  assert.deepEqual(canonicalizeFlat(cppUnpackedFromTs), cppCanonFlat, \`C++ unpack of TS packed canonical mismatch for \${typeName}\`);
  const cppPacked = capnpConvert("binary:packed", frame);
  const tsUnpackedFromCpp = unpackCapnpFrame(cppPacked);
  assert.deepEqual(canonicalizeFlat(tsUnpackedFromCpp), cppCanonFlat, \`TS unpack of C++ packed canonical mismatch for \${typeName}\`);

  const text = capnpDecode(typeName, frame);
  const textFromTsPacked = execFileSync("capnp", ["decode", "--packed", schemaPath, typeName], {
    input: Buffer.from(tsPacked),
    encoding: "utf-8",
  });
  assert.equal(textFromTsPacked, text, \`C++ decode --packed mismatch for \${typeName}\`);

  if (!checkTextRoundTrip) {
    return cppUnpackedFromTs;
  }

  const cppReencoded = capnpConvert("text:binary", text, typeName);
  assert.deepEqual(canonicalizeFlat(cppReencoded), cppCanonFlat, \`re-encoded canonical mismatch for \${typeName}\`);
  return cppReencoded;
}

{
  const m = new Message();
  const d = m.initRoot(DefaultsAll);
  assert.equal(d.getBoolField(), true);
  assert.equal(d.getInt8Field(), -123);
  assert.equal(d.getInt16Field(), -12345);
  assert.equal(d.getInt32Field(), -123456789);
  assert.equal(d.getInt64Field(), -1234567890123456789n);
  assert.equal(d.getUint8Field(), 234);
  assert.equal(d.getUint16Field(), 45678);
  assert.equal(d.getUint32Field(), 3456789012);
  assert.equal(d.getUint64Field(), 12345678901234567890n);
  assert.equal(d.getFloat32Field(), -1234.5);
  assert.equal(d.getFloat64Field(), -123456.7890125);
  assert.equal(d.getEnumField(), TestEnum.QUX);
  assert.equal(d.getTextField(), "default-text");
  assert.deepEqual(d.getDataField(), new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
  assert.equal(d.getStructField().getId(), 999n);
  assert.equal(d.getStructField().getTag(), "custom-sub");
  assert.equal(d.getStructField().getFlag(), false);
  assert.deepEqual(d.getStructField().getRaw(), new Uint8Array([1, 2, 3]));
  assert.deepEqual(d.getBoolList().toArray(), [true, false, true, true, false, false, true, false, true]);
  assert.deepEqual(d.getInt32List().toArray(), [-1, 0, 42, 2147483647, -2147483648]);
  assert.deepEqual(d.getTextList().toArray(), ["one", "two", "three"]);
  assert.equal(d.getStructList().length, 2);
  assert.equal(d.getStructList().get(0).getId(), 1n);
  assert.equal(d.getStructList().get(1).getFlag(), false);
  assert.equal(d.getUnionWithDefault().which(), DefaultsAll_unionWithDefault_Which.FIRST);
  assert.equal(d.getUnionWithDefault().getFirst(), 555);
  assertParityWithCpp("DefaultsAll", m.toBytes());

  const m2 = new Message();
  const d2 = m2.initRoot(DefaultsAll);
  d2.setBoolField(false);
  d2.setInt8Field(0);
  d2.setInt16Field(0);
  d2.setInt32Field(0);
  d2.setInt64Field(0n);
  d2.setUint8Field(0);
  d2.setUint16Field(0);
  d2.setUint32Field(0);
  d2.setUint64Field(0n);
  d2.setFloat32Field(0);
  d2.setFloat64Field(0);
  d2.setEnumField(TestEnum.FOO);
  d2.setTextField("");
  d2.setDataField(new Uint8Array(0));
  d2.getUnionWithDefault().initGrouped().setGx(0);
  d2.getUnionWithDefault().getGrouped().setGy(false);
  const cpp2 = assertParityWithCpp("DefaultsAll", m2.toBytes());
  const readBack = Message.fromBytes(cpp2).getRoot(DefaultsAll);
  assert.equal(readBack.getBoolField(), false);
  assert.equal(readBack.getInt64Field(), 0n);
  assert.equal(readBack.getUint64Field(), 0n);
  assert.equal(readBack.getFloat64Field(), 0);
  assert.equal(readBack.getEnumField(), TestEnum.FOO);
  assert.equal(readBack.getUnionWithDefault().which(), DefaultsAll_unionWithDefault_Which.GROUPED);
  assert.equal(readBack.getUnionWithDefault().getGrouped().getGx(), 0);
  assert.equal(readBack.getUnionWithDefault().getGrouped().getGy(), false);
}

{
  const float32Subnormal = Math.fround(1.401298464324817e-45);
  const float64Subnormal = 5e-324;
  for (const maxSegmentBytes of [undefined, 16, 24]) {
    const m = new Message(undefined, maxSegmentBytes === undefined ? undefined : { maxSegmentBytes });
    const c = m.initRoot(CorpusMessage);
    c.setBFalse(true);
    c.setBTrue(false);
    c.setI8(-128);
    c.setU8(255);
    c.setI16(-32768);
    c.setU16(65535);
    c.setI32(-2147483648);
    c.setU32(4294967295);
    c.setI64(-9223372036854775808n);
    c.setU64(18446744073709551615n);
    c.setF32(-0.0);
    c.setF64(-0.0);
    c.setEnumVal(TestEnum.CORGE);
    c.setTextVal("\uFEFF日本語 🚀");
    c.setDataVal(new Uint8Array([0, 1, 2, 254, 255]));
    c.initEmpty();

    const f32List = c.initFloat32List(6);
    f32List.set(0, -0.0);
    f32List.set(1, Number.POSITIVE_INFINITY);
    f32List.set(2, Number.NEGATIVE_INFINITY);
    f32List.set(3, float32Subnormal);
    f32List.set(4, Math.fround(3.4028234663852886e+38));
    f32List.set(5, Math.fround(-3.4028234663852886e+38));

    const f64List = c.initFloat64List(6);
    f64List.set(0, -0.0);
    f64List.set(1, Number.POSITIVE_INFINITY);
    f64List.set(2, Number.NEGATIVE_INFINITY);
    f64List.set(3, float64Subnormal);
    f64List.set(4, Number.MAX_VALUE);
    f64List.set(5, -Number.MAX_VALUE);

    const bl = c.initBoolList(130);
    for (let i = 0; i < 130; i++) bl.set(i, (i % 3 === 0) || (i === 129));
    c.initVoidList(7);
    c.initEmptyList(5);

    const bits = c.initBitStructList(11);
    for (let i = 0; i < 11; i++) bits.get(i).setFlag(i % 2 === 0);
    const bytes = c.initByteStructList(4);
    bytes.get(0).setVal(-128);
    bytes.get(1).setVal(127);
    bytes.get(2).setVal(0);
    bytes.get(3).setVal(-9);
    const twos = c.initTwoByteStructList(3);
    twos.get(0).setVal(0);
    twos.get(1).setVal(65535);
    twos.get(2).setVal(4321);
    const fours = c.initFourByteStructList(3);
    fours.get(0).setVal(-2147483648);
    fours.get(1).setVal(2147483647);
    fours.get(2).setVal(0);
    const eights = c.initEightByteStructList(2);
    eights.get(0).setVal(0n);
    eights.get(1).setVal(18446744073709551615n);
    const ptrs = c.initPtrStructList(2);
    ptrs.get(0).setLabel("first");
    ptrs.get(1).setLabel("second-🚀");

    const tree = c.initTree();
    tree.setLabel("root");
    tree.setWeight(-0.0);
    const pair = tree.getBranch().initPair();
    pair.initLeft().setLabel("L");
    pair.getLeft().getBranch().setLeaf(101);
    pair.initRight().setLabel("R");
    const children = pair.getRight().getBranch().initChildren(2);
    children.get(0).setLabel("RL");
    children.get(0).getBranch().setLeaf(-202);
    children.get(1).setLabel("RR");
    children.get(1).getBranch().setLeaf(303);

    c.getOuterGroup().setGFlag(false);
    const deepGrp = c.getOuterGroup().getInnerUnion().initDeepGroup();
    deepGrp.setCode(424242);
    deepGrp.setPayload(new Uint8Array([9, 8, 7, 6]));

    const topGrp = c.getTopChoice().initGroupArm();
    topGrp.setA(-128);
    topGrp.setB("group-in-union");
    topGrp.setC(true);

    const frame = m.toBytes();
    if (maxSegmentBytes !== undefined) {
      assert.ok(Message.fromBytes(frame).segmentCount > 2, "expected multi-segment message with far pointers");
    }
    const cppRe = assertParityWithCpp("CorpusMessage", frame, false);
    const back = Message.fromBytes(cppRe).getRoot(CorpusMessage);
    assert.equal(back.getI8(), -128);
    assert.equal(back.getU8(), 255);
    assert.equal(back.getI16(), -32768);
    assert.equal(back.getU16(), 65535);
    assert.equal(back.getI32(), -2147483648);
    assert.equal(back.getU32(), 4294967295);
    assert.equal(back.getI64(), -9223372036854775808n);
    assert.equal(back.getU64(), 18446744073709551615n);
    assert.equal(Object.is(back.getF32(), -0), true);
    assert.equal(Object.is(back.getF64(), -0), true);
    assert.equal(back.getFloat32List().get(1), Number.POSITIVE_INFINITY);
    assert.equal(back.getFloat32List().get(2), Number.NEGATIVE_INFINITY);
    assert.equal(back.getFloat32List().get(3), float32Subnormal);
    assert.equal(back.getFloat64List().get(3), float64Subnormal);
    assert.equal(back.getBoolList().length, 130);
    assert.equal(back.getBoolList().get(129), true);
    assert.equal(back.getTree().getBranch().which(), DeepTree_branch_Which.PAIR);
    assert.equal(back.getTree().getBranch().getPair().getRight().getBranch().getChildren().get(1).getBranch().getLeaf(), 303);
    assert.equal(back.getOuterGroup().getInnerUnion().which(), CorpusMessage_outerGroup_innerUnion_Which.DEEP_GROUP);
    assert.equal(back.getOuterGroup().getInnerUnion().getDeepGroup().getCode(), 424242);
    assert.equal(back.getTopChoice().which(), CorpusMessage_topChoice_Which.GROUP_ARM);
    assert.equal(back.getTopChoice().getGroupArm().getB(), "group-in-union");
  }

  const nanMsg = new Message();
  const nc = nanMsg.initRoot(CorpusMessage);
  nc.setF32(Number.NaN);
  nc.setF64(Number.NaN);
  const nanFrame = nanMsg.toBytes();
  assert.deepEqual(canonicalizeFlat(nanFrame), capnpConvert("binary:canonical", nanFrame));
  const nanBack = Message.fromBytes(nanFrame).getRoot(CorpusMessage);
  assert.equal(Number.isNaN(nanBack.getF32()), true);
  assert.equal(Number.isNaN(nanBack.getF64()), true);
}

{
  const cppMultiSeg = capnpConvert(
    "text:binary",
    '(i64 = 9223372036854775807, textVal = "from-cpp-multiseg-far-and-double-far-pointer-stress", textList = ["a", "bb", "ccc", "dddd", "eeeee"], nestedIntList = [[], [1, -2, 3], [100000, -100000]], subList = [(id = 10, tag = "s1"), (id = 20, tag = "s2", flag = false)], boolList = [true, false, true, false, true, true, true, false, true])',
    "CorpusMessage",
    ["--segment-size=2"],
  );
  const parsed = Message.fromBytes(cppMultiSeg);
  assert.ok(parsed.segmentCount > 4, \`expected >4 segments from --segment-size=2, got \${parsed.segmentCount}\`);
  const root = parsed.getRoot(CorpusMessage);
  assert.equal(root.getI64(), 9223372036854775807n);
  assert.equal(root.getTextVal(), "from-cpp-multiseg-far-and-double-far-pointer-stress");
  assert.deepEqual(root.getTextList().toArray(), ["a", "bb", "ccc", "dddd", "eeeee"]);
  assert.equal(root.getSubList().get(1).getFlag(), false);
  assert.deepEqual(canonicalizeFlat(cppMultiSeg), capnpConvert("binary:canonical", cppMultiSeg));

  const tsPackedMulti = packCapnpFrame(cppMultiSeg);
  const dec1 = new PackedStreamFrameDecoder();
  const out1: Uint8Array[] = [];
  for (let i = 0; i < tsPackedMulti.byteLength; i += 5) {
    out1.push(...dec1.push(tsPackedMulti.subarray(i, Math.min(tsPackedMulti.byteLength, i + 5))));
  }
  assert.equal(out1.length, 1);
  assert.deepEqual(out1[0], cppMultiSeg);

  const cppPacked = capnpConvert("binary:packed", cppMultiSeg);
  const dec2 = new PackedStreamFrameDecoder();
  const out2: Uint8Array[] = [];
  for (let i = 0; i < cppPacked.byteLength; i += 5) {
    out2.push(...dec2.push(cppPacked.subarray(i, Math.min(cppPacked.byteLength, i + 5))));
  }
  assert.equal(out2.length, 1);
  assert.deepEqual(canonicalizeFlat(out2[0] ?? new Uint8Array(0)), capnpConvert("binary:canonical", cppMultiSeg));
}

{
  const v1Msg = new Message();
  const v1 = v1Msg.initRoot(EvolveOld);
  v1.setA(777);
  v1.setText("hello-v1");
  const v1Items = v1.initItems(2);
  v1Items.get(0).setVal(12);
  v1Items.get(1).setVal(-34);
  const v1Bytes = v1Msg.toBytes();
  const cppV1Bytes = capnpConvert("text:binary", '(a = 777, text = "hello-v1", items = [(val = 12), (val = -34)])', "EvolveOld");

  for (const bytes of [v1Bytes, cppV1Bytes]) {
    const asV2 = Message.fromBytes(bytes).getRoot(EvolveNew);
    assert.equal(asV2.getA(), 777);
    assert.equal(asV2.getText(), "hello-v1");
    assert.equal(asV2.getB(), -777n);
    assert.equal(asV2.getFlag(), true);
    assert.equal(asV2.getExtra(), "v2-extra");
    assert.equal(asV2.getAddedSub().getId(), 55n);
    assert.equal(asV2.getAddedSub().getTag(), "added");
    assert.equal(asV2.getItems().length, 2);
    assert.equal(asV2.getItems().get(0).getVal(), 12);
    assert.equal(asV2.getItems().get(0).getExtraNum(), -999n);
    assert.equal(asV2.getItems().get(0).getExtraText(), "upgraded");
    assert.equal(asV2.getItems().get(1).getVal(), -34);
  }

  const v2Msg = new Message();
  const v2 = v2Msg.initRoot(EvolveNew);
  v2.setA(888);
  v2.setText("hello-v2");
  v2.setB(424242n);
  v2.setFlag(false);
  v2.setExtra("new-field");
  const v2Items = v2.initItems(2);
  v2Items.get(0).setVal(55);
  v2Items.get(0).setExtraNum(100n);
  v2Items.get(0).setExtraText("item0");
  v2Items.get(1).setVal(-66);
  const v2Bytes = v2Msg.toBytes();
  const cppV2Bytes = capnpConvert("text:binary", '(a = 888, text = "hello-v2", b = 424242, flag = false, extra = "new-field", items = [(val = 55, extraNum = 100, extraText = "item0"), (val = -66)])', "EvolveNew");

  for (const bytes of [v2Bytes, cppV2Bytes]) {
    const asV1 = Message.fromBytes(bytes).getRoot(EvolveOld);
    assert.equal(asV1.getA(), 888);
    assert.equal(asV1.getText(), "hello-v2");
    assert.equal(asV1.getItems().length, 2);
    assert.equal(asV1.getItems().get(0).getVal(), 55);
    assert.equal(asV1.getItems().get(1).getVal(), -66);
  }
}
`,
      "utf-8",
    );

    execFileSync("node", [runnerPath], { cwd: workDir, stdio: "inherit" });
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("fast-check differential fuzzer: randomized compiled CorpusMessage parity against C++ capnp (unpacked, packed, canonical, multi-segment)", () => {
  const workDir = makeWorktreeScratchDir("fuzz-");
  try {
    compileSpecCorpus(workDir);
    writeFileSync(
      path.join(workDir, "package.json"),
      JSON.stringify({ name: "capnp-ts-fuzz-runner", private: true, type: "module" }, null, 2),
    );
    const runnerPath = path.join(workDir, "fuzz-runner.ts");
    writeFileSync(
      runnerPath,
      `
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fc from ${JSON.stringify(fastCheckEntry)};
import { Message, canonicalizeFlat, canonicalizeFrame } from ${JSON.stringify(srcWirePath)};
import { PackedStreamFrameDecoder, packCapnpFrame, unpackCapnpFrame } from ${JSON.stringify(srcFramingPath)};
import { CorpusMessage, TestEnum } from "./testdata/spec-corpus.capnp.ts";

const schemaPath = ${JSON.stringify(schemaPath)};

function capnpConvert(fromTo: string, input: Uint8Array | string, typeName?: string): Uint8Array {
  const args = ["convert", fromTo];
  if (typeName !== undefined) args.push(schemaPath, typeName);
  const buf = execFileSync("capnp", args, { input: typeof input === "string" ? input : Buffer.from(input) });
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function capnpDecode(bytes: Uint8Array): string {
  return execFileSync("capnp", ["decode", schemaPath, "CorpusMessage"], { input: Buffer.from(bytes), encoding: "utf-8" });
}

const safeTextArb = fc.string({ minLength: 0, maxLength: 32 }).map((s) => s.replaceAll("\\0", ""));
const dataArb = fc.uint8Array({ minLength: 0, maxLength: 40 });
const enumArb = fc.constantFrom(TestEnum.FOO, TestEnum.BAR, TestEnum.BAZ, TestEnum.QUX, TestEnum.CORGE);
const f32Arb = fc.oneof(
  fc.constant(0),
  fc.constant(-0),
  fc.constant(Number.POSITIVE_INFINITY),
  fc.constant(Number.NEGATIVE_INFINITY),
  fc.float({ noNaN: true }),
);
const f64Arb = fc.oneof(
  fc.constant(0),
  fc.constant(-0),
  fc.constant(Number.POSITIVE_INFINITY),
  fc.constant(Number.NEGATIVE_INFINITY),
  fc.double({ noNaN: true }),
);

const subArb = fc.record({
  id: fc.bigInt({ min: -(1n << 63n), max: (1n << 63n) - 1n }),
  tag: safeTextArb,
  flag: fc.boolean(),
  raw: dataArb,
  nestedCount: fc.integer({ min: 0, max: 65535 }),
  nestedNote: safeTextArb,
});

const corpusArb = fc.record({
  maxSegmentBytes: fc.constantFrom(undefined, 16, 32, 64),
  chunkStep: fc.integer({ min: 1, max: 19 }),
  bFalse: fc.boolean(),
  bTrue: fc.boolean(),
  i8: fc.integer({ min: -128, max: 127 }),
  u8: fc.integer({ min: 0, max: 255 }),
  i16: fc.integer({ min: -32768, max: 32767 }),
  u16: fc.integer({ min: 0, max: 65535 }),
  i32: fc.integer({ min: -2147483648, max: 2147483647 }),
  u32: fc.integer({ min: 0, max: 4294967295 }),
  i64: fc.bigInt({ min: -(1n << 63n), max: (1n << 63n) - 1n }),
  u64: fc.bigInt({ min: 0n, max: (1n << 64n) - 1n }),
  f32: f32Arb,
  f64: f64Arb,
  enumVal: enumArb,
  textVal: safeTextArb,
  dataVal: dataArb,
  sub: subArb,
  gFlag: fc.boolean(),
  innerUnionKind: fc.constantFrom("emptyArm", "intArm", "textArm", "deepGroup"),
  innerInt: fc.bigInt({ min: -(1n << 63n), max: (1n << 63n) - 1n }),
  innerText: safeTextArb,
  deepCode: fc.integer({ min: 0, max: 4294967295 }),
  deepPayload: dataArb,
  topChoiceKind: fc.constantFrom("none", "num", "subArm", "groupArm"),
  topNum: f64Arb,
  topSub: subArb,
  topGroupA: fc.integer({ min: -128, max: 127 }),
  topGroupB: safeTextArb,
  topGroupC: fc.boolean(),
  voidLen: fc.integer({ min: 0, max: 16 }),
  boolList: fc.array(fc.boolean(), { minLength: 0, maxLength: 75 }),
  int8List: fc.array(fc.integer({ min: -128, max: 127 }), { minLength: 0, maxLength: 16 }),
  uint16List: fc.array(fc.integer({ min: 0, max: 65535 }), { minLength: 0, maxLength: 12 }),
  int32List: fc.array(fc.integer({ min: -2147483648, max: 2147483647 }), { minLength: 0, maxLength: 12 }),
  int64List: fc.array(fc.bigInt({ min: -(1n << 63n), max: (1n << 63n) - 1n }), { minLength: 0, maxLength: 8 }),
  textList: fc.array(safeTextArb, { minLength: 0, maxLength: 6 }),
  dataList: fc.array(dataArb, { minLength: 0, maxLength: 5 }),
  nestedIntList: fc.array(fc.array(fc.integer({ min: -100000, max: 100000 }), { minLength: 0, maxLength: 5 }), { minLength: 0, maxLength: 4 }),
  subList: fc.array(subArb, { minLength: 0, maxLength: 4 }),
  emptyLen: fc.integer({ min: 0, max: 6 }),
  bitStructList: fc.array(fc.boolean(), { minLength: 0, maxLength: 17 }),
  byteStructList: fc.array(fc.integer({ min: -128, max: 127 }), { minLength: 0, maxLength: 8 }),
  twoByteStructList: fc.array(fc.integer({ min: 0, max: 65535 }), { minLength: 0, maxLength: 6 }),
  fourByteStructList: fc.array(fc.integer({ min: -2147483648, max: 2147483647 }), { minLength: 0, maxLength: 5 }),
  eightByteStructList: fc.array(fc.bigInt({ min: 0n, max: (1n << 64n) - 1n }), { minLength: 0, maxLength: 4 }),
  ptrStructList: fc.array(safeTextArb, { minLength: 0, maxLength: 4 }),
});

await fc.assert(
  fc.property(corpusArb, (sample) => {
    const msg = new Message(
      undefined,
      sample.maxSegmentBytes === undefined ? undefined : { maxSegmentBytes: sample.maxSegmentBytes },
    );
    const root = msg.initRoot(CorpusMessage);
    root.setBFalse(sample.bFalse);
    root.setBTrue(sample.bTrue);
    root.setI8(sample.i8);
    root.setU8(sample.u8);
    root.setI16(sample.i16);
    root.setU16(sample.u16);
    root.setI32(sample.i32);
    root.setU32(sample.u32);
    root.setI64(sample.i64);
    root.setU64(sample.u64);
    root.setF32(sample.f32);
    root.setF64(sample.f64);
    root.setEnumVal(sample.enumVal);
    root.setTextVal(sample.textVal);
    root.setDataVal(sample.dataVal);

    const sub = root.initSub();
    sub.setId(sample.sub.id);
    sub.setTag(sample.sub.tag);
    sub.setFlag(sample.sub.flag);
    sub.setRaw(sample.sub.raw);
    sub.getNested().setCount(sample.sub.nestedCount);
    sub.getNested().setNote(sample.sub.nestedNote);

    root.getOuterGroup().setGFlag(sample.gFlag);
    const iu = root.getOuterGroup().getInnerUnion();
    if (sample.innerUnionKind === "emptyArm") iu.setEmptyArm();
    else if (sample.innerUnionKind === "intArm") iu.setIntArm(sample.innerInt);
    else if (sample.innerUnionKind === "textArm") iu.setTextArm(sample.innerText);
    else {
      const dg = iu.initDeepGroup();
      dg.setCode(sample.deepCode);
      dg.setPayload(sample.deepPayload);
    }

    const tc = root.getTopChoice();
    if (sample.topChoiceKind === "none") tc.setNone();
    else if (sample.topChoiceKind === "num") tc.setNum(sample.topNum);
    else if (sample.topChoiceKind === "subArm") {
      const ts = tc.initSubArm();
      ts.setId(sample.topSub.id);
      ts.setTag(sample.topSub.tag);
      ts.setFlag(sample.topSub.flag);
      ts.setRaw(sample.topSub.raw);
    } else {
      const ga = tc.initGroupArm();
      ga.setA(sample.topGroupA);
      ga.setB(sample.topGroupB);
      ga.setC(sample.topGroupC);
    }

    root.initVoidList(sample.voidLen);
    const bl = root.initBoolList(sample.boolList.length);
    for (let i = 0; i < sample.boolList.length; i++) bl.set(i, sample.boolList[i] ?? false);
    const i8l = root.initInt8List(sample.int8List.length);
    for (let i = 0; i < sample.int8List.length; i++) i8l.set(i, sample.int8List[i] ?? 0);
    const u16l = root.initUint16List(sample.uint16List.length);
    for (let i = 0; i < sample.uint16List.length; i++) u16l.set(i, sample.uint16List[i] ?? 0);
    const i32l = root.initInt32List(sample.int32List.length);
    for (let i = 0; i < sample.int32List.length; i++) i32l.set(i, sample.int32List[i] ?? 0);
    const i64l = root.initInt64List(sample.int64List.length);
    for (let i = 0; i < sample.int64List.length; i++) i64l.set(i, sample.int64List[i] ?? 0n);
    const tl = root.initTextList(sample.textList.length);
    for (let i = 0; i < sample.textList.length; i++) tl.set(i, sample.textList[i] ?? "");
    const dl = root.initDataList(sample.dataList.length);
    for (let i = 0; i < sample.dataList.length; i++) dl.set(i, sample.dataList[i] ?? new Uint8Array(0));
    const nl = root.initNestedIntList(sample.nestedIntList.length);
    for (let i = 0; i < sample.nestedIntList.length; i++) {
      const inner = sample.nestedIntList[i] ?? [];
      const dst = nl.init(i, inner.length);
      for (let j = 0; j < inner.length; j++) dst.set(j, inner[j] ?? 0);
    }
    const sl = root.initSubList(sample.subList.length);
    for (let i = 0; i < sample.subList.length; i++) {
      const src = sample.subList[i];
      if (src !== undefined) {
        const dst = sl.get(i);
        dst.setId(src.id);
        dst.setTag(src.tag);
        dst.setFlag(src.flag);
        dst.setRaw(src.raw);
        dst.getNested().setCount(src.nestedCount);
        dst.getNested().setNote(src.nestedNote);
      }
    }
    root.initEmptyList(sample.emptyLen);
    const bsl = root.initBitStructList(sample.bitStructList.length);
    for (let i = 0; i < sample.bitStructList.length; i++) bsl.get(i).setFlag(sample.bitStructList[i] ?? false);
    const bysl = root.initByteStructList(sample.byteStructList.length);
    for (let i = 0; i < sample.byteStructList.length; i++) bysl.get(i).setVal(sample.byteStructList[i] ?? 0);
    const tsl = root.initTwoByteStructList(sample.twoByteStructList.length);
    for (let i = 0; i < sample.twoByteStructList.length; i++) tsl.get(i).setVal(sample.twoByteStructList[i] ?? 0);
    const fsl = root.initFourByteStructList(sample.fourByteStructList.length);
    for (let i = 0; i < sample.fourByteStructList.length; i++) fsl.get(i).setVal(sample.fourByteStructList[i] ?? 0);
    const esl = root.initEightByteStructList(sample.eightByteStructList.length);
    for (let i = 0; i < sample.eightByteStructList.length; i++) esl.get(i).setVal(sample.eightByteStructList[i] ?? 0n);
    const psl = root.initPtrStructList(sample.ptrStructList.length);
    for (let i = 0; i < sample.ptrStructList.length; i++) psl.get(i).setLabel(sample.ptrStructList[i] ?? "");

    const tsFrame = msg.toBytes();

    const cppCanon = capnpConvert("binary:canonical", tsFrame);
    assert.deepEqual(canonicalizeFlat(tsFrame), cppCanon);
    assert.deepEqual(canonicalizeFrame(tsFrame).subarray(8), cppCanon);

    const tsPacked = packCapnpFrame(tsFrame);
    assert.deepEqual(unpackCapnpFrame(tsPacked), tsFrame);
    const cppUnpackedFromTs = capnpConvert("packed:binary", tsPacked);
    assert.deepEqual(canonicalizeFlat(cppUnpackedFromTs), cppCanon);
    const cppPacked = capnpConvert("binary:packed", tsFrame);
    const tsUnpackedFromCpp = unpackCapnpFrame(cppPacked);
    assert.deepEqual(canonicalizeFlat(tsUnpackedFromCpp), cppCanon);

    const streamDec = new PackedStreamFrameDecoder();
    const streamed: Uint8Array[] = [];
    for (let i = 0; i < cppPacked.byteLength; i += sample.chunkStep) {
      streamed.push(...streamDec.push(cppPacked.subarray(i, Math.min(cppPacked.byteLength, i + sample.chunkStep))));
    }
    assert.equal(streamed.length, 1);
    assert.deepEqual(streamed[0], tsUnpackedFromCpp);

    const cppText = capnpDecode(tsFrame);
    const cppTextPacked = execFileSync("capnp", ["decode", "--packed", schemaPath, "CorpusMessage"], {
      input: Buffer.from(tsPacked),
      encoding: "utf-8",
    });
    assert.equal(cppTextPacked, cppText);
    assert.deepEqual(
      Message.fromBytes(cppUnpackedFromTs).getRoot(CorpusMessage).toJSON(),
      Message.fromBytes(tsFrame).getRoot(CorpusMessage).toJSON(),
    );

    const asRecord = (val: unknown): Readonly<Record<string, unknown>> => {
      if (typeof val !== "object" || val === null || Array.isArray(val)) {
        throw new Error(\`Expected JSON object, got \${typeof val}\`);
      }
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val)) out[k] = v;
      return out;
    };
    const asArray = (val: unknown): readonly unknown[] => {
      if (!Array.isArray(val)) throw new Error(\`Expected JSON array, got \${typeof val}\`);
      return val;
    };
    const assertJsonFloat = (actual: unknown, expected: number, isF32: boolean): void => {
      if (expected === Number.POSITIVE_INFINITY) {
        assert.equal(actual, "Infinity");
      } else if (expected === Number.NEGATIVE_INFINITY) {
        assert.equal(actual, "-Infinity");
      } else {
        assert.equal(typeof actual, "number");
        const expNum = isF32 ? Math.fround(expected) : expected;
        if (expNum === 0) {
          assert.equal(actual, expNum);
        } else if (typeof actual === "number") {
          const tol = isF32 ? Math.max(Math.abs(expNum) * 1e-6, 1e-37) : Math.max(Math.abs(expNum) * 1e-12, 1e-300);
          assert.ok(Math.abs(actual - expNum) <= tol, \`float mismatch: \${actual} vs \${expNum}\`);
        }
      }
    };
    const assertJsonSub = (
      rawObj: unknown,
      exp: { readonly id: bigint; readonly tag: string; readonly flag: boolean; readonly raw: Uint8Array; readonly nestedCount?: number; readonly nestedNote?: string },
    ): void => {
      const obj = asRecord(rawObj);
      assert.equal(obj.id, exp.id.toString());
      assert.equal(obj.tag, exp.tag);
      assert.equal(obj.flag, exp.flag);
      assert.deepEqual(obj.raw, Array.from(exp.raw));
      if (exp.nestedCount !== undefined && exp.nestedNote !== undefined) {
        const nested = asRecord(obj.nested);
        assert.equal(nested.count, exp.nestedCount);
        assert.equal(nested.note, exp.nestedNote);
      }
    };

    const enumNames = ["foo", "bar", "baz", "qux", "corge"] as const;
    const cppJsonRaw = new TextDecoder().decode(capnpConvert("binary:json", tsFrame, "CorpusMessage"));
    const cppJson = asRecord(JSON.parse(cppJsonRaw));
    assert.equal(cppJson.bFalse, sample.bFalse);
    assert.equal(cppJson.bTrue, sample.bTrue);
    assert.equal(cppJson.i8, sample.i8);
    assert.equal(cppJson.u8, sample.u8);
    assert.equal(cppJson.i16, sample.i16);
    assert.equal(cppJson.u16, sample.u16);
    assert.equal(cppJson.i32, sample.i32);
    assert.equal(cppJson.u32, sample.u32);
    assert.equal(cppJson.i64, sample.i64.toString());
    assert.equal(cppJson.u64, sample.u64.toString());
    assertJsonFloat(cppJson.f32, sample.f32, true);
    assertJsonFloat(cppJson.f64, sample.f64, false);
    assert.equal(cppJson.enumVal, enumNames[sample.enumVal]);
    assert.equal(cppJson.textVal, sample.textVal);
    assert.deepEqual(cppJson.dataVal, Array.from(sample.dataVal));
    assertJsonSub(cppJson.sub, sample.sub);

    const cppOuter = asRecord(cppJson.outerGroup);
    assert.equal(cppOuter.gFlag, sample.gFlag);
    const cppInnerUnion = asRecord(cppOuter.innerUnion);
    assert.ok(sample.innerUnionKind in cppInnerUnion);
    if (sample.innerUnionKind === "emptyArm") assert.equal(cppInnerUnion.emptyArm, null);
    else if (sample.innerUnionKind === "intArm") assert.equal(cppInnerUnion.intArm, sample.innerInt.toString());
    else if (sample.innerUnionKind === "textArm") assert.equal(cppInnerUnion.textArm, sample.innerText);
    else {
      const dg = asRecord(cppInnerUnion.deepGroup);
      assert.equal(dg.code, sample.deepCode);
      assert.deepEqual(dg.payload, Array.from(sample.deepPayload));
    }

    const cppTopChoice = asRecord(cppJson.topChoice);
    assert.ok(sample.topChoiceKind in cppTopChoice);
    if (sample.topChoiceKind === "none") assert.equal(cppTopChoice.none, null);
    else if (sample.topChoiceKind === "num") assertJsonFloat(cppTopChoice.num, sample.topNum, false);
    else if (sample.topChoiceKind === "subArm") {
      assertJsonSub(cppTopChoice.subArm, {
        id: sample.topSub.id,
        tag: sample.topSub.tag,
        flag: sample.topSub.flag,
        raw: sample.topSub.raw,
      });
    } else {
      const ga = asRecord(cppTopChoice.groupArm);
      assert.equal(ga.a, sample.topGroupA);
      assert.equal(ga.b, sample.topGroupB);
      assert.equal(ga.c, sample.topGroupC);
    }

    assert.equal(asArray(cppJson.voidList).length, sample.voidLen);
    assert.deepEqual(cppJson.boolList, sample.boolList);
    assert.deepEqual(cppJson.int8List, sample.int8List);
    assert.deepEqual(cppJson.uint16List, sample.uint16List);
    assert.deepEqual(cppJson.int32List, sample.int32List);
    assert.deepEqual(cppJson.int64List, sample.int64List.map((v) => v.toString()));
    assert.deepEqual(cppJson.textList, sample.textList);
    assert.deepEqual(cppJson.dataList, sample.dataList.map((d) => Array.from(d)));
    assert.deepEqual(cppJson.nestedIntList, sample.nestedIntList);
    const cppSubList = asArray(cppJson.subList);
    assert.equal(cppSubList.length, sample.subList.length);
    for (let i = 0; i < sample.subList.length; i++) {
      const expectedSub = sample.subList[i];
      if (expectedSub !== undefined) assertJsonSub(cppSubList[i], expectedSub);
    }
    assert.equal(asArray(cppJson.emptyList).length, sample.emptyLen);
    assert.deepEqual(asArray(cppJson.bitStructList).map((x) => asRecord(x).flag), sample.bitStructList);
    assert.deepEqual(asArray(cppJson.byteStructList).map((x) => asRecord(x).val), sample.byteStructList);
    assert.deepEqual(asArray(cppJson.twoByteStructList).map((x) => asRecord(x).val), sample.twoByteStructList);
    assert.deepEqual(asArray(cppJson.fourByteStructList).map((x) => asRecord(x).val), sample.fourByteStructList);
    assert.deepEqual(asArray(cppJson.eightByteStructList).map((x) => asRecord(x).val), sample.eightByteStructList.map((v) => v.toString()));
    assert.deepEqual(asArray(cppJson.ptrStructList).map((x) => asRecord(x).label), sample.ptrStructList);

    // Upstream C++ capnp text:binary drops the sign bit of -0.0 and serialize-text.c++ splits messages on raw parens inside quoted literals.
    const hasNegZero = Object.is(sample.f32, -0) || Object.is(sample.f64, -0) || Object.is(sample.topNum, -0);
    const hasQuotedParen = /"[^"]*[()][^"]*"/u.test(cppText);
    if (!hasNegZero && !hasQuotedParen) {
      const cppReencoded = capnpConvert("text:binary", cppText, "CorpusMessage");
      assert.deepEqual(canonicalizeFlat(cppReencoded), cppCanon);
      assert.deepEqual(
        Message.fromBytes(cppReencoded).getRoot(CorpusMessage).toJSON(),
        Message.fromBytes(tsFrame).getRoot(CorpusMessage).toJSON(),
      );
    }
  }),
  { seed: 20261226, numRuns: 30 },
);
`,
      "utf-8",
    );

    execFileSync("node", [runnerPath], { cwd: workDir, stdio: "inherit" });
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test("fast-check differential fuzzer: randomized multi-segment framing and packed/unpacked stream chunking against C++", async () => {
  const frameArb = fc.record({
    maxSegmentBytes: fc.constantFrom(undefined, 8, 16, 24),
    chunkSize: fc.integer({ min: 1, max: 23 }),
    dataWords: fc.array(fc.bigInt({ min: 0n, max: (1n << 64n) - 1n }), { minLength: 0, maxLength: 10 }),
    blobs: fc.array(fc.uint8Array({ minLength: 0, maxLength: 64 }), { minLength: 0, maxLength: 6 }),
  });

  await fc.assert(
    fc.property(frameArb, (sample) => {
      const msg = new Message(
        undefined,
        sample.maxSegmentBytes === undefined ? undefined : { maxSegmentBytes: sample.maxSegmentBytes },
      );
      const root = msg.initRootStruct(ObjectSize.fromWords(sample.dataWords.length, sample.blobs.length));
      for (let i = 0; i < sample.dataWords.length; i++) {
        root.setUint64(i * 8, sample.dataWords[i] ?? 0n);
      }
      for (let i = 0; i < sample.blobs.length; i++) {
        root.setData(i, sample.blobs[i] ?? new Uint8Array(0));
      }
      const frame = msg.toBytes();

      const cppCanon = capnpConvert("binary:canonical", frame);
      assert.deepEqual(canonicalizeFlat(frame), cppCanon);
      assert.deepEqual(canonicalizeFrame(frame).subarray(8), cppCanon);

      const unpackedDec = new StreamFrameDecoder();
      const unpackedOut: Uint8Array[] = [];
      for (let i = 0; i < frame.byteLength; i += sample.chunkSize) {
        unpackedOut.push(...unpackedDec.push(frame.subarray(i, Math.min(frame.byteLength, i + sample.chunkSize))));
      }
      assert.equal(unpackedOut.length, 1);
      assert.deepEqual(unpackedOut[0], frame);

      const tsPacked = packCapnpFrame(frame);
      assert.deepEqual(unpackCapnpFrame(tsPacked), frame);
      const cppUnpacked = capnpConvert("packed:binary", tsPacked);
      if (Message.fromBytes(frame).segmentCount === 1) {
        assert.deepEqual(cppUnpacked, frame);
      } else {
        assert.deepEqual(canonicalizeFlat(cppUnpacked), cppCanon);
      }
      const cppPacked = capnpConvert("binary:packed", frame);
      const tsUnpacked = unpackCapnpFrame(cppPacked);
      if (Message.fromBytes(frame).segmentCount === 1) {
        assert.deepEqual(tsUnpacked, frame);
      } else {
        assert.deepEqual(canonicalizeFlat(tsUnpacked), cppCanon);
      }

      const packedDec = new PackedStreamFrameDecoder();
      const packedOut: Uint8Array[] = [];
      for (let i = 0; i < cppPacked.byteLength; i += sample.chunkSize) {
        packedOut.push(...packedDec.push(cppPacked.subarray(i, Math.min(cppPacked.byteLength, i + sample.chunkSize))));
      }
      assert.equal(packedOut.length, 1);
      assert.deepEqual(packedOut[0], tsUnpacked);
    }),
    { seed: 20261227, numRuns: 40 },
  );
});
