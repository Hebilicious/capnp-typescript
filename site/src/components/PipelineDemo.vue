<script setup lang="ts" vapor>
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import { runPipelined, runTrueSequential, type ChainDepth, type PipelineRunResult } from "../wire.ts";
import { traceFlight, type Flight, type Mode, type Pulse } from "../pipeline.ts";
import PipelineBench from "./PipelineBench.vue";

const album = defineModel<string>("album", { required: true });
const emit = defineEmits<{ pipeline: [result: PipelineRunResult] }>();
const depths = [2, 3, 4] as const;
const depth = ref<ChainDepth>(4);
const latency = ref(60);
const modes = ["sequential", "pipelined"] as const;
const results = shallowRef<Partial<Record<Mode, PipelineRunResult>>>({});
const denied = computed(() => album.value === "forbidden");
const pulses = shallowRef<Pulse[]>([]);

let flights: Flight[] = [];
let serial = 0;
let frame = 0;
let generation = 0;

function trips(mode: Mode): number {
  return results.value[mode]?.roundTrips ?? (mode === "pipelined" ? 1 : denied.value ? 2 : depth.value);
}

function animate(now: number): void {
  flights = flights.filter((flight) => now - flight.start < flight.duration * flight.result.roundTrips);
  pulses.value = flights.map((flight) => traceFlight(flight, now));
  frame = flights.length ? requestAnimationFrame(animate) : 0;
}

async function launch(mode: Mode): Promise<void> {
  const current = generation;
  const run = mode === "sequential" ? runTrueSequential : runPipelined;
  const result = await run(album.value, depth.value);
  if (current !== generation) return;
  results.value = { ...results.value, [mode]: result };
  if (mode === "pipelined") emit("pipeline", result);
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  flights.push({ id: ++serial, result, start: performance.now(), duration: 700 + latency.value * 4 });
  if (!frame) frame = requestAnimationFrame(animate);
}

function clearFlights(): void {
  generation++;
  flights = [];
  pulses.value = [];
  cancelAnimationFrame(frame);
  frame = 0;
}

async function race(): Promise<void> {
  await Promise.all(modes.map(launch));
}

onMounted(race);
watch([album, depth, latency], async () => {
  clearFlights();
  results.value = {};
  await race();
});
onUnmounted(clearFlights);
</script>

<template>
  <section class="lab" aria-labelledby="pipeline-heading">
    <div class="section-head">
      <div>
        <p class="label">01 / Promise pipelining</p>
        <h2 id="pipeline-heading"><span>{{ trips("sequential") }}</span> round trips vs <em>{{ trips("pipelined") }}</em></h2>
      </div>
      <p v-if="denied && depth > 2">The server denies openAlbum and cancels {{ depth === 4 ? "readPhoto and signUrl" : "readPhoto" }} with no extra trip.</p>
      <p v-else>Sequential RPC waits for each reply. Cap’n Proto sends the next call to a promised answer.</p>
    </div>
    <figure class="console">
      <div class="toolbar">
        <button class="primary" type="button" @click="race"><span class="play"></span>Race both</button>
        <div class="presets" role="group" aria-label="Chain depth">
          <button v-for="n in depths" :key="n" type="button" :aria-pressed="depth === n" @click="depth = n">{{ n }} calls</button>
        </div>
        <div class="presets" role="group" aria-label="Simulated round-trip time">
          <button v-for="ms in [10, 60, 180]" :key="ms" type="button" :aria-pressed="latency === ms" @click="latency = ms">{{ ms }} ms</button>
        </div>
        <div class="presets" role="group" aria-label="Album access">
          <button type="button" :aria-pressed="!denied" @click="album = 'tokyo-2026'">Valid</button>
          <button type="button" class="deny" :aria-pressed="denied" @click="album = 'forbidden'">Deny album</button>
        </div>
      </div>
      <PipelineBench :depth="depth" :latency="latency" :pulses="pulses" :denied="denied" :resolved="Boolean(results.pipelined)" @launch="launch" />
      <figcaption class="comparison">
        <div v-for="mode in modes" :key="mode" class="lane" :class="mode">
          <button type="button" class="launch" @click="launch(mode)">
            <span class="play"></span>{{ mode === "sequential" ? "Sequential RPC" : "Promise pipelining" }}
          </button>
          <div class="time"><strong>{{ trips(mode) * latency }} ms</strong><span>· {{ trips(mode) }} RTT</span></div>
          <div class="stats">
            {{ results[mode]?.frames.length ?? "–" }} frames · {{ results[mode]?.totalUnpackedBytes ?? "–" }} B → {{ results[mode]?.totalPackedBytes ?? "–" }} B packed
          </div>
          <code class="result" :class="{ error: results[mode]?.errorText }" aria-live="polite">{{ results[mode]?.errorText ?? results[mode]?.photoText ?? "Calling gallery…" }}</code>
        </div>
      </figcaption>
    </figure>
    <p class="note">Live capnp-typescript frames in your browser. Simulated latency, slowed playback.</p>
  </section>
</template>

<style>
.lab { padding: clamp(28px, 2.2vw, 31px) 0; }
.lab h2 span { color: var(--amber); display: inline-block; min-width: .6em; }
.lab h2 em { color: var(--signal); }
.lab .label { margin-bottom: 7px; }
.lab .section-head > p { min-height: 2lh; }
.lab .console { margin-top: 18px; }
.lab .toolbar { padding-block: 11px; justify-content: space-between; flex-wrap: nowrap; }
.lab .presets button { padding: 7px clamp(8px, 1.25vw, 18px); }
.lab .deny[aria-pressed=true] { background: #582132; box-shadow: inset 0 0 0 1px #fc7c7b; }
.comparison { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); border-top: 1px solid var(--rule); }
.lane {
  --lane: var(--amber);
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 4px;
  padding: 12px var(--pad) 14px;
  background: linear-gradient(color-mix(in srgb, var(--lane) 6%, transparent), transparent);
}
.pipelined { --lane: var(--signal); border-left: 1px solid var(--rule); }
.launch { font: 700 20px var(--display); letter-spacing: -.03em; gap: 10px; text-align: left; justify-self: start; }
.launch .play {
  flex: none;
  border: 1px solid currentColor;
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  color: var(--lane);
}
.launch .play::after { content: ""; border: 5px solid transparent; border-left: 8px solid currentColor; margin-left: 8px; }
.launch:hover { color: var(--lane); }
.launch:hover .play { background: var(--lane); color: var(--panel); }
.time { display: flex; align-items: baseline; justify-content: space-between; width: 159px; font: 600 14px/1.4 var(--mono); color: var(--soft); }
.time strong { color: var(--lane); font: 700 26px/1.25 var(--display); letter-spacing: -.035em; }
.stats, .result { grid-column: 1 / -1; font: 400 13px/1.5 var(--mono); }
.stats { color: var(--soft); }
.result { overflow-wrap: anywhere; }
.result:not(.error) { color: var(--success); }
.result::before { content: "↳ "; }
@media (max-width: 1100px) {
  .launch { font-size: 17px; gap: 7px; }
  .time { width: 136px; font-size: 12px; }
  .time strong { font-size: 21px; }
  .stats, .result { font-size: 12px; }
}
@media (max-width: 960px) {
  .lab .toolbar { gap: 8px; padding-inline: 12px; }
  .lab .toolbar .primary { font-size: 13px; padding-inline: 12px; }
  .lab .presets button { padding-inline: 8px; font-size: 12px; }
  .lane { padding: 12px; }
  .launch { font-size: 15px; }
  .time { width: 118px; }
  .time, .stats, .result { font-size: 11px; }
  .time strong { font-size: 18px; }
  .result { min-height: 3em; }
}
@media (max-width: 740px) {
  .lab { padding-block: 20px; }
  .lab .section-head > p { font-size: 14px; line-height: 1.45; margin-top: 8px; }
  .lab .label { margin-bottom: 4px; }
  .lab .console { margin-top: 14px; }
  .lab .note { margin-top: 8px; font-size: 12px; line-height: 1.4; }
  .lab .toolbar { display: grid; grid-template-columns: 1fr 1.28fr; gap: 10px; }
  .lab .presets button { padding-inline: 4px; }
  .lab .presets:nth-child(3) { grid-column: 2; grid-row: 2; }
  .comparison { grid-template-columns: 1fr; }
  .pipelined { border: 0; border-top: 1px solid var(--rule); }
}
@media (max-width: 420px) {
  .lab h2 { font-size: 29px; }
  .lab .toolbar { padding: 8px; gap: 6px; }
  .lane { gap: 2px; padding: 8px 10px; }
  .lab .toolbar .primary { gap: 7px; padding-inline: 6px; }
  .lab .presets { gap: 1px; padding: 3px; }
  .lab .presets button { padding-inline: 2px; font-size: 11px; }
  .lab .presets:last-child button { flex: auto; }
  .launch { font-size: 14px; gap: 6px; }
  .launch .play { width: 28px; height: 28px; }
}
</style>
