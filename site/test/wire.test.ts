import assert from "node:assert/strict";
import { test } from "node:test";
import { packCapnpFrame } from "capnp-typescript";

import {
  annotateCapnpFrame,
  captureOpenAlbumFrame,
  probeCorruptedFrame,
  runPipelined,
  runTrueSequential,
} from "../src/wire.ts";
import type { ChainDepth } from "../src/wire.ts";

test("live capnp-typescript scales sequential RTT with chain depth (2/3/4) while pipelined stays 1 RTT", async () => {
  const cases: readonly [ChainDepth, string][] = [
    [2, "album:tokyo-2026:42-photos"],
    [3, "photo:sunset.avif:4096x2160.avif"],
    [4, "https://cdn.capnp.dev/tokyo-2026/sunset.avif?sig=9f2a"],
  ];

  for (const [depth, expected] of cases) {
    const seq = await runTrueSequential("tokyo-2026", depth);
    const pipe = await runPipelined("tokyo-2026", depth);

    assert.equal(seq.roundTrips, depth);
    assert.equal(pipe.roundTrips, 1);
    assert.equal(seq.errorText, null);
    assert.equal(pipe.errorText, null);
    assert.equal(seq.photoText, expected);
    assert.equal(pipe.photoText, expected);
    assert.ok(pipe.totalPackedBytes < pipe.totalUnpackedBytes);
  }
});

test("live capnp-typescript propagates forbidden album error in 1 RTT when pipelined vs 2 RTT sequential", async () => {
  const seq = await runTrueSequential("forbidden", 4);
  const pipe = await runPipelined("forbidden", 4);

  assert.equal(seq.roundTrips, 2);
  assert.equal(pipe.roundTrips, 1);
  assert.equal(seq.photoText, null);
  assert.equal(pipe.photoText, null);
  assert.match(seq.errorText ?? "", /Album access denied/u);
  assert.match(pipe.errorText ?? "", /Album access denied/u);

  const pipeCalls = pipe.frames.filter((frame) => frame.direction === "c->s");
  const pipeReturns = pipe.frames.filter((frame) => frame.direction === "s->c" && frame.kind.startsWith("Return("));
  assert.equal(pipeCalls.length, 4);
  assert.equal(pipeReturns.length, 4);
  assert.ok(pipeCalls.every((frame) => frame.roundTrip === 1));

  const seqCalls = seq.frames.filter((frame) => frame.direction === "c->s");
  assert.equal(seqCalls.length, 2);
});

test("wire frame annotator identifies segment table, root pointer, text payload, and packed tags", async () => {
  const raw = await captureOpenAlbumFrame("tokyo-2026");
  const unpacked = annotateCapnpFrame(raw, false, "tokyo-2026");
  assert.equal(unpacked.length, raw.byteLength);
  assert.equal(unpacked[0]?.region, "segment-table");
  assert.equal(unpacked[8]?.region, "root-pointer");
  assert.ok(unpacked.some((entry) => entry.region === "text-payload"));

  const packed = packCapnpFrame(raw);
  const packedRegions = annotateCapnpFrame(packed, true);
  assert.equal(packedRegions.length, packed.byteLength);
  assert.equal(packedRegions[0]?.region, "packed-tag");
});

test("wire breaker handles every single-byte bit-flip without throwing", async () => {
  const raw = await captureOpenAlbumFrame();
  const clean = probeCorruptedFrame(raw, false);
  assert.equal(clean.ok, true);
  assert.match(clean.summary, /tokyo-2026/u);

  const packed = packCapnpFrame(raw);
  const cleanPacked = probeCorruptedFrame(packed, true);
  assert.equal(cleanPacked.ok, true);

  for (let i = 0; i < raw.byteLength; i++) {
    const mutated = new Uint8Array(raw);
    mutated[i] = (mutated[i] ?? 0) ^ 0xff;
    const outcome = probeCorruptedFrame(mutated, false);
    assert.equal(typeof outcome.summary, "string");
    assert.ok(outcome.summary.length > 0);
  }
});
