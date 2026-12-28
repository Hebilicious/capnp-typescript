import type { PipelineRunResult } from "./wire.ts";

export const steps = [
  { call: "Bootstrap", answer: "gallery" },
  { call: "openAlbum", answer: "album" },
  { call: "readPhoto", answer: "photo" },
  { call: "signUrl", answer: "URL" },
] as const;
export type Mode = PipelineRunResult["mode"];

export interface Flight {
  readonly id: number;
  readonly result: PipelineRunResult;
  readonly start: number;
  readonly duration: number;
}

export function traceFlight({ id, result, start, duration }: Flight, now: number) {
  const elapsed = Math.max(0, now - start) / duration;
  const step = Math.floor(elapsed);
  const phase = elapsed - step;
  const returning = phase >= 0.5;
  const direction = returning ? "s->c" : "c->s";
  const frames = result.frames.filter((frame) => frame.direction === direction && (result.mode === "pipelined" || frame.roundTrip === step + 1));
  return {
    id,
    mode: result.mode,
    step,
    returning,
    frames,
    progress: Math.min(1, (returning ? 1 - phase : phase) / 0.43),
  };
}

export type Pulse = ReturnType<typeof traceFlight>;
