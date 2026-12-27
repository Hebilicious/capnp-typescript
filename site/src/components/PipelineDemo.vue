<script setup lang="ts" vapor>
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import { runPipelined, runTrueSequential, type PipelineRunResult } from "../wire.ts";
import { steps, traceFlight, type Flight, type Pulse } from "../pipeline.ts";
import PipelineBench from "./PipelineBench.vue";

type Mode = PipelineRunResult["mode"];
const album = defineModel<string>("album", { required: true });
const latency = ref(60);
const presets = [[10, "Local"], [60, "Regional"], [180, "Ocean"]] as const;
const modes = ["sequential", "pipelined"] as const;
const results = ref<Partial<Record<Mode, PipelineRunResult>>>({});
const pulses = shallowRef<Pulse[]>([]);
const sequential = computed(() => pulses.value.findLast((pulse) => pulse.mode === "sequential"));
const pipelined = computed(() => pulses.value.findLast((pulse) => pulse.mode === "pipelined"));
const denied = computed(() => Boolean(results.value.sequential?.errorText));
const narration = computed(() => {
  if (pipelined.value && sequential.value) return pipelined.value.returning
    ? "All three pipelined replies return in one round trip."
    : "The pipeline sends three requests while sequential RPC sends one.";
  const pulse = pulses.value.at(-1);
  if (!pulse) return denied.value
    ? "Access denied. Only the pipelined client sent readPhoto."
    : "Run both to compare trips. Hover or tap a marker to inspect a part.";
  if (pulse.mode === "pipelined") return pulse.returning
    ? "The server sends the answers back together in one round trip."
    : "Bootstrap, openAlbum and readPhoto cross the network together.";
  const name = steps[pulse.step];
  if (!pulse.returning) return "Sequential RPC sends " + name + " and waits for a reply.";
  if (pulse.step === 1 && denied.value) return "The server denies access. No readPhoto call follows.";
  const next = steps[pulse.step + 1];
  return next ? name + " returns to the client and unlocks " + next + "." : "The photo returns to the client on the third round trip.";
});

let flights: Flight[] = [];
let serial = 0;
let frame = 0;
let generation = 0;

function trips(mode: Mode): number {
  return results.value[mode]?.roundTrips ?? (mode === "sequential" ? 3 : 1);
}

function animate(now: number): void {
  flights = flights.filter((flight) => now - flight.start < flight.duration * flight.result.roundTrips);
  pulses.value = flights.map((flight) => traceFlight(flight, now));
  frame = flights.length ? requestAnimationFrame(animate) : 0;
}

async function launch(mode: Mode): Promise<void> {
  const current = generation;
  const run = mode === "sequential" ? runTrueSequential : runPipelined;
  const result = await run(album.value);
  if (current !== generation) return;
  results.value[mode] = result;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  flights.push({ id: ++serial, result, start: performance.now(), duration: 850 + latency.value * 4 });
  if (!frame) frame = requestAnimationFrame(animate);
}

function clearFlights(): void {
  generation++;
  flights = [];
  pulses.value = [];
  cancelAnimationFrame(frame);
  frame = 0;
}

function runBoth(): void {
  for (const mode of modes) void launch(mode);
}

onMounted(runBoth);
watch([album, latency], () => {
  clearFlights();
  results.value = {};
  runBoth();
});
onUnmounted(clearFlights);
</script>

<template>
  <section class="lab">
    <div class="section-head">
      <div>
        <p class="label">01 / Promise pipelining</p>
        <h2><span>{{ trips('sequential') }}</span> round trips vs <em>{{ trips('pipelined') }}</em></h2>
      </div>
      <p>Fetch a photo from an album. Sequential RPC waits for each reply. Cap’n Proto can send all three requests together.</p>
    </div>
    <figure class="console" aria-label="Cap’n Proto promise pipelining engine">
      <div class="toolbar">
        <button class="primary" type="button" @click="runBoth"><span class="play"></span>Run both</button>
        <div class="presets" role="group" aria-label="Simulated round-trip time">
          <button v-for="[ms, name] in presets" :key="ms" type="button" :aria-pressed="latency === ms" @click="latency = ms">
            {{ ms }} ms <span>{{ name }}</span>
          </button>
        </div>
        <label class="scenario">
          <span>Scenario</span>
          <select v-model="album">
            <option value="tokyo-2026">tokyo-2026 / sunset.avif</option>
            <option value="forbidden">forbidden / access denied</option>
          </select>
        </label>
      </div>
      <div class="plate">
        <div class="plate-title">
          <span>Fig 1</span>
          <strong>Promise pipelining engine</strong>
          <span class="live" :class="{ running: pulses.length }">{{ pulses.length ? "Running" : "Live" }}</span>
        </div>
        <ol class="phases" aria-label="RPC calls">
          <li v-for="(step, index) in steps" :key="step" :class="{ active: sequential?.step === index, burst: pipelined, denied: denied && index === 1 }">
            <span>{{ index + 1 }}</span>{{ step }}
          </li>
        </ol>
        <PipelineBench :pulses="pulses" :denied="denied" />
        <p class="narration">{{ narration }}</p>
        <div class="track-key">
          <span>Sequential · one call at a time</span>
          <span>Pipelined · three calls together</span>
        </div>
      </div>
      <figcaption class="comparison">
        <div v-for="mode in modes" :key="mode" class="lane" :class="mode">
          <button type="button" class="launch" :aria-label="mode === 'sequential' ? 'Run sequential RPC' : 'Run promise pipelining'" @click="launch(mode)">
            <span class="play"></span>{{ mode === "sequential" ? "Sequential RPC" : "Promise pipelining" }}
          </button>
          <div class="time">
            <strong>{{ trips(mode) * latency }} ms</strong>
            <span>{{ trips(mode) }} RTT</span>
          </div>
          <div class="stats">
            <span>{{ results[mode]?.frames.length ?? "–" }} frames</span>
            <span>{{ results[mode]?.totalUnpackedBytes ?? "–" }} B unpacked</span>
            <span>{{ results[mode]?.totalPackedBytes ?? "–" }} B packed</span>
          </div>
          <code class="result" :class="{ error: results[mode]?.errorText }" aria-live="polite">{{ results[mode]?.errorText ?? results[mode]?.photoText ?? "Reading photo…" }}</code>
        </div>
      </figcaption>
    </figure>
    <p class="note">Frames and results come from capnp-typescript in your browser. Times use simulated network latency. The animation slows each trip.</p>
  </section>
</template>

<style>
.lab h2 span, .track-key span:first-child { color: var(--amber); }
.lab h2 em, .track-key span:last-child { color: var(--signal); }
.plate {
  background: radial-gradient(ellipse 72% 48% at 50% 55%, #142b51, transparent), #070e1e;
  padding: 18px var(--pad) 22px;
}
.plate-title, .track-key, .phases, .phases li, .live {
  display: flex;
  align-items: center;
  gap: 10px;
}
.plate-title {
  justify-content: space-between;
  text-transform: uppercase;
  letter-spacing: .1em;
  font: 600 12px/1.5 var(--mono);
  color: var(--muted);
}
.plate-title strong { font-weight: 600; color: var(--soft); text-align: center; }
.plate-title > span { width: 80px; flex: none; }
.live { color: var(--success); }
.live.running { color: var(--signal); }
.phases { margin: 16px auto 0; padding: 0; max-width: 790px; list-style: none; }
.phases li {
  flex: 1;
  justify-content: center;
  font: 600 13px/1.5 var(--mono);
  color: var(--soft);
  background: #0b1529;
  padding: 7px 0;
  border: 1px solid var(--line);
  border-radius: 7px;
}
.phases li span { border-radius: 50%; background: #243653; width: 21px; text-align: center; line-height: 21px; }
.phases .burst { color: var(--signal); border-color: #2776aa; }
.phases .active { color: var(--amber); border-color: var(--orange); background: #241d22; }
.phases .denied { color: #ff9e97; border-color: #c35954; }
.narration {
  position: relative;
  max-width: 580px;
  margin: auto;
  padding-left: 26px;
  font-size: 15px;
  line-height: 1.6;
}
.narration::before {
  content: ">_";
  position: absolute;
  left: 0;
  font: 600 15px/1.6 var(--mono);
  color: var(--accent);
}
.track-key { justify-content: center; gap: 28px; margin-top: 12px; font-size: 13px; }
.track-key span { display: flex; align-items: center; gap: 10px; }
.track-key span::before { content: ""; width: 25px; border-bottom: 3px dashed; }
.track-key span:last-child::before { border-bottom-style: solid; box-shadow: 0 0 9px #38e8ff69; }
.comparison { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); border-top: 1px solid var(--rule); }
.lane {
  --lane: var(--amber);
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 10px;
  align-items: center;
  padding: 20px var(--pad);
  background: linear-gradient(color-mix(in srgb, var(--lane) 5%, transparent), transparent);
}
.pipelined { --lane: var(--signal); border-left: 1px solid var(--rule); }
.launch { font: 700 20px var(--display); letter-spacing: -.03em; gap: 11px; text-align: left; justify-self: start; }
.launch .play {
  flex: none;
  border: 1px solid currentColor;
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  color: var(--lane);
}
.launch .play::after { content: ""; border: 5px solid transparent; border-left: 8px solid currentColor; margin-left: 8px; }
.launch:hover { color: var(--lane); }
.launch:hover .play { background: var(--lane); color: var(--panel); }
.time { width: 107px; font: 600 13px/1.45 var(--mono); color: var(--soft); }
.time strong { display: block; color: var(--lane); font: 700 30px/1.2 var(--display); letter-spacing: -.035em; }
.stats, .result { grid-column: 1 / -1; font: 400 13px/1.5 var(--mono); }
.stats { display: grid; grid-template-columns: 8ch 14ch 12ch; gap: 16px; color: var(--soft); }
.result:not(.error) { color: var(--success); }
.result::before { content: "↳ "; }
@media (max-width: 960px) {
  .plate-title { font-size: 11px; }
  .lane { padding: 16px; }
  .time { width: 82px; }
  .time strong { font-size: 23px; }
  .launch { font-size: 17px; gap: 7px; }
  .stats, .result { font-size: 11px; }
  .stats { gap: 4px; justify-content: space-between; }
}
@media (max-width: 740px) {
  .comparison { grid-template-columns: 1fr; }
  .pipelined { border: 0; border-top: 1px solid var(--rule); }
  .plate-title { font-size: 10px; letter-spacing: .04em; gap: 4px; }
  .plate-title > span { width: 56px; }
  .live { gap: 4px; }
  .phases { gap: 5px; }
  .phases li { flex-direction: column; gap: 4px; font-size: 11px; }
  .track-key { flex-direction: column; align-items: start; gap: 6px; font-size: 12px; }
  .narration { font-size: 14px; min-height: 4.8em; }
  .lane { padding: 14px var(--pad); gap: 6px; }
  .stats { letter-spacing: -.025em; }
}
</style>
