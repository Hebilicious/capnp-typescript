<script setup lang="ts" vapor>
import { computed } from "vue";
import { steps, type Mode, type Pulse } from "../pipeline.ts";
import type { ChainDepth } from "../wire.ts";

const props = defineProps<{ depth: ChainDepth; latency: number; pulses: readonly Pulse[]; denied: boolean; resolved: boolean }>();
const emit = defineEmits<{ launch: [mode: Mode] }>();
const calls = computed(() => steps.slice(0, props.depth));
const burst = computed(() => props.pulses.findLast((pulse) => pulse.mode === "pipelined"));
const pending = computed(() => !props.resolved || (burst.value !== undefined && burst.value.progress < 1 && !burst.value.returning));

function rail(index: number): string {
  const y = 2 + (index + .5) * 130 / props.depth;
  return `translate(${25 - .44 * y} ${y})`;
}

function packet(pulse: Pulse): string {
  const margin = pulse.frames.length * 12;
  const x = 151 + margin + (344 - 2 * margin) * pulse.progress;
  return `translate(${x} ${pulse.returning ? 4 : -4}) scale(${pulse.returning ? -1 : 1} 1)`;
}
</script>

<template>
  <div class="bench">
    <svg viewBox="0 0 1060 290" fill="none" stroke-linejoin="round" role="group" aria-label="RPC calls between two vats">
      <defs>
        <linearGradient id="lid" x2=".78" y2=".95">
          <stop stop-color="#3a618e"/><stop offset=".52" stop-color="#1c3458"/><stop offset="1" stop-color="#112344"/>
        </linearGradient>
        <linearGradient id="body" x2=".12" y2="1">
          <stop stop-color="#20395e"/><stop offset="1" stop-color="#0a1329"/>
        </linearGradient>
        <linearGradient id="steel">
          <stop stop-color="#17294c"/><stop offset=".22" stop-color="#396198"/><stop offset=".29" stop-color="#244677"/>
          <stop offset=".64" stop-color="#102145"/><stop offset=".94" stop-color="#071632"/><stop offset="1" stop-color="#283f64"/>
        </linearGradient>
        <linearGradient id="board" x2=".2" y2="1">
          <stop stop-color="#172b4d"/><stop offset=".55" stop-color="#12203b"/><stop offset="1" stop-color="#203656"/>
        </linearGradient>
        <radialGradient id="screen"><stop stop-color="#143973"/><stop offset="1" stop-color="#060f26"/></radialGradient>
        <pattern id="holes" width="13" height="11" patternUnits="userSpaceOnUse" patternTransform="skewX(-29)">
          <circle cx="2" cy="2" r=".9" fill="#689bda" opacity=".6"/>
        </pattern>
        <pattern id="ticks" width="10" height="12" patternUnits="userSpaceOnUse">
          <path d="M0 0v10m5-10v5" stroke="#6584b3" stroke-width="1.5"/>
        </pattern>
        <pattern id="keys" width="10" height="7" patternUnits="userSpaceOnUse">
          <rect width="8" height="5" rx=".8" fill="#4c73a6" stroke="#8cb8f0" stroke-width=".5"/>
        </pattern>
        <g id="screw">
          <ellipse rx="5" ry="3.2" fill="#061227" stroke="#51709c"/>
          <path d="M-2 1 2-1" stroke="#85a6d6"/>
        </g>
        <g id="port">
          <path d="M-7 9v-20l8-13h10v21L4 9Z" fill="#09152c" stroke="#7093be"/>
          <path d="M-7-11h11l7-13H1Z" fill="url(#lid)" stroke="#8baed3"/>
          <path d="M4-11V9M-6 4h9" stroke="#5b80b6"/>
          <path d="M-4-5h5" stroke="currentColor" stroke-width="3"/>
        </g>
        <g id="gate">
          <path d="M-5 6V-9H5V6m5-17v-13h5v15" stroke="#7a91b5" fill="url(#body)"/>
          <path d="M-6-8v-6l15-16h10v6L4-8Z" fill="#502b26" stroke="#f49a47"/>
          <path d="M-6-14H4l15-16H9Z" fill="#ffc067" stroke="#ffcf90"/>
          <path d="m1-16 9-10m-4 10 9-10" stroke="#9a4616" stroke-width="2"/>
        </g>
        <g id="socket">
          <path d="M0 0h98l21-37H21Z" fill="url(#lid)" stroke="#7da5d9"/>
          <path d="M0 0h98v18H0Z" fill="url(#body)" stroke="#6286b8"/>
          <path d="M98 0v18l21-37v-18Z" fill="#071329" stroke="#4e75a8"/>
          <path d="M6 6h59m-59 6h33" stroke="#4978ae" stroke-width="2"/>
          <path d="M77 8h4m5 0h4" stroke="#34d399" stroke-width="3"/>
          <g transform="translate(23 -31) skewX(-29)">
            <rect width="85" height="24" rx="2" fill="#060f25" stroke="#659deb"/>
            <path d="M6 6h73M6 12h73M6 18h73" stroke="#2a79eb" stroke-width="3"/>
            <path d="M16 6h40M31 12h45M6 18h26" stroke="#67f4ff" stroke-width="2"/>
          </g>
        </g>
        <g id="direction">
          <path d="M0-8l5 3-5 3m7-6 5 3-5 3m4 4-5 3 5 3m-7-6-5 3 5 3" stroke="currentColor" stroke-width="1.8"/>
        </g>
        <g id="packet">
          <path d="M-10-7H5l7 7-7 7H-10l5-7z" fill="white" stroke="currentColor" stroke-width="2"/>
        </g>
        <path id="base" d="M109 0H1026Q1038 0 1033 11L953 179Q949 187 940 187H27Q16 187 21 176L99 8Q103 0 109 0Z"/>
      </defs>
      <g class="vat-labels" text-anchor="middle">
        <text x="174" y="23">CLIENT VAT</text>
        <path d="M246 18H398M662 18H794" stroke="#54719e" stroke-dasharray="3 5"/>
        <text x="530" y="23">NETWORK GAP · {{ latency }} ms RTT</text>
        <text x="877" y="23">SERVER VAT</text>
      </g>
      <g transform="matrix(1 .032 0 1 0 37)">
        <g class="chassis">
          <path d="M20 181v18q0 11 10 11h909q11 0 15-10l79-166q2-4 2-9V7" fill="url(#steel)" stroke="#5778a5"/>
          <path d="M21 187v7q0 6 9 6h910q9 0 13-8l82-172" stroke="#070d1f" stroke-width="6"/>
          <path d="M21 192q0 8 9 8h910q9 0 13-8l82-172" stroke="#35598b" stroke-width="1.6"/>
          <path d="M52 194h12m5 0h12m5 0h12m5 0h12M790 194h117" stroke="#408dff" stroke-width="4"/>
          <path d="M790 194h42" stroke="#77f6ff" stroke-width="3"/>
          <use href="#base" fill="url(#board)" stroke="#7199cc" stroke-width="1.5"/>
          <use href="#base" fill="url(#holes)"/>
          <path d="M106 7h920L946 181H28Z" stroke="#3a6395"/>
          <use href="#screw" x="110" y="12"/><use href="#screw" x="1015" y="12"/>
          <use href="#screw" x="40" y="174"/><use href="#screw" x="939" y="174"/>
          <rect x="202" y="176" width="475" height="8" fill="url(#ticks)"/>
          <path d="M254 7h499M202 182h474" stroke="#5281b4" stroke-width="1.5"/>
          <g stroke="#3d6195" stroke-width="1.5">
            <path d="M116 15h19l33 18h452l24-19M109 21h19l31 19M76 53h16l28 17h60M74 67h31l25 15h49M72 73h26l25 15h53M58 120h95m-98 6h120l12 8h104m-236-2h112l12 8h88"/>
            <path d="M670 52h67l11-18M663 58h78l10-17M650 74h45l16-10h57m-130 17h60l15-10h81M620 114h205m-212 7h187m-200 8h183"/>
          </g>
        </g>
        <g class="client">
          <g transform="translate(104 8) scale(1.02)">
            <path d="M-36 113h143l24-42H-12Z" fill="#101e39" stroke="#6d94c7"/>
            <path d="M-36 113v8h143v-8Z" fill="url(#steel)" stroke="#496b9f"/>
            <path d="M107 113v8l24-42v-8Z" fill="#0b1731" stroke="#577aa8"/>
            <path d="M29 79h61l-8 12H21Z" fill="#223e63" stroke="#5482b8"/>
            <path d="M43 58h28v25H43Z" fill="url(#steel)" stroke="#5475a7"/>
            <path d="M-4 1 4-12h119L115 1Z" fill="url(#lid)" stroke="#91b4e0"/>
            <path d="M115 1v70l8-13v-70Z" fill="#13213f" stroke="#6391bf"/>
            <rect x="-4" width="119" height="72" rx="5" fill="url(#body)" stroke="#90aed6" stroke-width="1.5"/>
            <rect x="3" y="6" width="105" height="56" rx="3" fill="url(#screen)" stroke="#4774ab"/>
            <path d="M11 13h4m4 0h4m4 0h4" stroke="#5d9bff" stroke-width="3"/>
            <path d="M12 24h19m4 0h20M17 31h33m3 0h8M17 38h12m4 0h17M12 47h7" stroke="#70bdff" stroke-width="2.5"/>
            <path d="M18 53h33m11-21h11l4 8 7-18 7 30 5-15h8" stroke="#3ce6ff" stroke-width="2"/>
            <path d="M92 67h9" stroke="#34d399" stroke-width="2.5"/>
            <g transform="translate(-4 90) skewX(-29)">
              <rect width="98" height="27" rx="2" fill="#0b1224" stroke="#76a5dd"/>
              <rect x="4" y="4" width="91" height="19" fill="url(#keys)"/>
            </g>
          </g>
          <use href="#socket" x="66" y="161"/>
        </g>
        <g class="routes">
          <g class="sequential-tracks" role="button" tabindex="0" aria-label="Send calls sequentially"
            @click="emit('launch', 'sequential')" @keydown.enter.prevent="emit('launch', 'sequential')" @keydown.space.prevent="emit('launch', 'sequential')">
            <path d="M21 0H530L477 136H-35Z" fill="transparent"/>
            <g v-for="({ call }, index) in calls" :key="call" :transform="rail(index)" class="track"
              :class="{ skipped: denied && index > 1, rejected: denied && index === 1, moving: pulses.some(p => p.mode === 'sequential' && p.step === index) }">
              <path class="feeder" d="M-26 0H0M493 0h88" stroke="currentColor" stroke-width="2"/>
              <path d="M0-11H499V11H0Z" fill="#0b1022" stroke="#526a94"/>
              <path d="M142-4H494M142 4H494" stroke="#ff7326" stroke-width="6" opacity=".21"/>
              <path d="M142-4H494M142 4H494" stroke="currentColor" stroke-width="2" stroke-dasharray="24 3"/>
              <path d="M143 0h350" stroke="#734631"/>
              <use href="#direction" x="222"/><use href="#direction" x="321"/><use href="#direction" x="422"/>
              <use href="#port" transform="translate(496 4) scale(.78)"/>
              <use href="#gate" class="latch" transform="translate(145 4) scale(.82)"/>
              <path d="M0-12H130V12H0Z" fill="#1f1d2a" stroke="currentColor"/>
              <path d="M27-11v22" stroke="currentColor" opacity=".35"/>
              <text x="5" y="5">q{{ index + 1 }}</text>
              <text x="35" y="5">{{ call }}</text>
              <path v-if="denied && index > 1" d="m138-8 15 16m-15 0 15-16" stroke="#ff9d8b" stroke-width="4"/>
            </g>
          </g>
          <g class="express" transform="translate(-44 155)" role="button" tabindex="0" aria-label="Send calls in one pipeline"
            @click="emit('launch', 'pipelined')" @keydown.enter.prevent="emit('launch', 'pipelined')" @keydown.space.prevent="emit('launch', 'pipelined')">
            <path d="M-10-18H566V18H-10Z" fill="transparent"/>
            <path class="feeder" d="M-40-4H577M-40 4H577" stroke="currentColor" stroke-width="3"/>
            <path d="M0-12H552V12H0Z" fill="#0b2562" stroke="#4e96ff" stroke-width="2"/>
            <path d="M128 0H552" stroke="#216aff" stroke-width="18"/>
            <path d="M128-5H552M128 5H552" stroke="currentColor" stroke-width="3"/>
            <path d="M128 0H552" stroke="#98f8ff" stroke-width="1"/>
            <use v-for="n in 4" :key="n" href="#direction" :x="n * 95 + 105"/>
            <path d="M0-13H130V13H0Z" fill="#082140" stroke="currentColor"/>
            <text x="65" y="5" text-anchor="middle">{{ depth }} at once</text>
            <use href="#port" transform="translate(141 4) scale(.8)"/>
          </g>
          <g v-for="pulse in pulses" :key="pulse.id" :transform="pulse.mode === 'sequential' ? rail(pulse.step) : 'translate(-44 155)'"
            class="pulse" :class="{ batch: pulse.mode === 'pipelined' }">
            <g :transform="packet(pulse)">
              <use v-for="(record, i) in pulse.frames" :key="record.kind" href="#packet"
                :class="{ rejected: denied && pulse.returning && (pulse.step > 0 || i > 0) }" :x="(1 - pulse.frames.length + 2 * i) * 12"/>
            </g>
          </g>
        </g>
        <g class="server" transform="translate(777 -5)">
          <path d="M-16 146H173L199 102H10Z" fill="url(#lid)" stroke="#7da5d9"/>
          <path d="M-16 146v18H173v-18Zm189 0v18l26-44v-18Z" fill="url(#steel)" stroke="#5e86bc"/>
          <path d="M0 0 14-22H184L170 0Z" fill="url(#lid)" stroke="#95bdea"/>
          <path d="M170 0 184-22V114L170 137Z" fill="#0d1a37" stroke="#5779ae"/>
          <path d="M25-6h130l6-10H31Z" fill="#071933" stroke="#5380b3"/>
          <rect width="170" height="137" rx="3" fill="url(#body)" stroke="#8eb4e5" stroke-width="1.5"/>
          <text x="85" y="20" text-anchor="middle">Promise table</text>
          <g class="promise-table" :class="{ pending, resolving: burst?.returning }">
            <g v-for="({ call, answer }, i) in calls" :key="call" class="slot" :class="{ rejected: !pending && denied && i > 0 }"
              :transform="'translate(8 ' + (27 + (i + .5) * 106 / depth) + ')'">
              <rect y="-11" width="154" height="22" rx="2" fill="#061326" stroke="currentColor" stroke-opacity=".55"/>
              <circle cx="9" r="3" fill="currentColor"/>
              <text x="19" y="5">q{{ i + 1 }}</text>
              <text v-if="pending" x="45" y="5">… pending</text>
              <text v-else-if="denied && i > 0" x="45" y="5">{{ i === 1 ? "× denied" : "× cancelled" }}</text>
              <text v-else x="45" y="5">→ {{ answer }}</text>
            </g>
          </g>
          <text class="extra" x="78" y="160" text-anchor="middle">0 ms extra</text>
        </g>
      </g>
    </svg>
  </div>
</template>

<style>
.bench { background: radial-gradient(ellipse 70% 62% at 50% 55%, #142d55, transparent), #070e1e; }
.bench svg { display: block; width: 100%; max-width: 1060px; margin: auto; }
.bench text { fill: currentColor; font: 600 15px var(--mono); }
.bench .vat-labels text { letter-spacing: .09em; font-size: 13px; color: #adc6e9; }
.routes { transform: translate(243px, 4px); }
.sequential-tracks, .pulse { color: var(--amber); }
.express, .pulse.batch, .slot, .extra { color: var(--signal); }
.bench .rejected { color: #ff8e85; }
.bench [role=button] { cursor: pointer; }
.bench [role=button]:is(:hover, :focus-visible) { filter: brightness(1.35) drop-shadow(0 0 6px currentColor); }
.track.skipped { opacity: .45; }
.track.moving .latch { translate: 0 -6px; }
.track.moving, .promise-table.resolving .slot { filter: drop-shadow(0 0 4px currentColor); }
.promise-table.pending { opacity: .73; }
@media (prefers-reduced-motion: no-preference) {
  .promise-table.resolving .slot rect { animation: resolve-slot .36s ease-out; }
}
@keyframes resolve-slot { from { fill: currentColor; fill-opacity: .25; } }
.bench .slot text, .bench .extra { font-size: 14px; }
.pulse { pointer-events: none; filter: drop-shadow(0 0 3px currentColor) drop-shadow(0 0 9px currentColor); }
@media (max-width: 740px) {
  .bench svg { aspect-ratio: 1060 / 770; }
  .vat-labels { transform: translateY(-217px); }
  .bench .vat-labels text { font-size: 29px; letter-spacing: .01em; }
  .vat-labels path { display: none; }
  .chassis { transform: translateY(-185px) scaleY(2.94); }
  .client { transform: translate(-39px, -162px) scale(1.78); }
  .client > use, .feeder { display: none; }
  .server { transform: translate(590px, -188px) scale(1.77); }
  .routes { transform: translate(142px, 100px) scale(1.57, 1.5); }
  .bench .extra, .bench .slot text { font-size: 15px; }
  .bench .routes text { font-size: 18px; letter-spacing: -.045em; }
}
</style>
