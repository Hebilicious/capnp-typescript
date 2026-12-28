<script setup lang="ts" vapor>
import { computed, shallowRef } from "vue";
import type { PipelineRunResult } from "../wire.ts";

const props = defineProps<{ result: PipelineRunResult | undefined }>();
const layers = [
  { id: "typescript", name: "TypeScript", icon: "m6 4-5 5 5 5m6-10 5 5-5 5M11 1 7 17" },
  { id: "words", name: "64-Bit Words", icon: "M1 3h16v12H1zM5 3v12M9 3v12M13 3v12M1 9h16" },
  { id: "rpc", name: "RPC Pipeline", icon: "M1 5h16l-4-4m4 12H1l4 4M1 9h16" },
] as const;
type Layer = typeof layers[number]["id"];
const selected = shallowRef<Layer>();
const hovered = shallowRef<Layer>();
const active = computed(() => hovered.value ?? selected.value);
const bursts = shallowRef<number[]>([]);
let sequence = 0;

const readout = computed(() => {
  const run = props.result;
  if (active.value === undefined) return "Click a layer to inspect the live call";
  if (active.value === "typescript") {
    if (run?.depth === 2) return "gallery.call(IFACE_GALLERY, 0, openAlbum)";
    if (run?.depth === 4) return "photoCall.pipeline(0).call(IFACE_PHOTO, 0, signUrl)";
    return "albumCall.pipeline(0).call(IFACE_ALBUM, 0, readPhoto)";
  }
  if (active.value === "words") {
    const frame = run?.frames.find((entry) => entry.kind.startsWith("Call("))?.raw;
    if (frame) {
      const header = Array.from(frame.subarray(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join(" ");
      const words = new DataView(frame.buffer, frame.byteOffset).getUint32(4, true);
      return `${header} · segment 0 (${words} words)`;
    }
  }
  return run ? `${run.depth} chained calls · ${run.roundTrips} RTT · ${run.errorText ?? "live in browser"}` : "Connecting to the gallery…";
});

function selectLayer(layer: Layer): void {
  selected.value = selected.value === layer ? undefined : layer;
  if (window.matchMedia("(prefers-reduced-motion: no-preference)").matches) {
    bursts.value = [...bursts.value, ++sequence];
  }
}

function clearHover(layer: Layer): void {
  if (hovered.value === layer) hovered.value = undefined;
}

function finish(id: number): void {
  bursts.value = bursts.value.filter((burst) => burst !== id);
}
</script>

<template>
  <figure class="engine" :data-layer="active" aria-label="Explore a Cap’n Proto call, from TypeScript to the wire">
    <div class="stack">
      <svg viewBox="0 0 800 610" fill="none" aria-hidden="true">
        <defs>
          <radialGradient id="bloom">
            <stop stop-color="#1875ff" stop-opacity=".73"/><stop offset=".5" stop-color="#164fff" stop-opacity=".28"/><stop offset="1" stop-color="#1749ce" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="halo">
            <stop stop-color="#fff"/><stop offset=".09" stop-color="#95ffff"/><stop offset=".2" stop-color="#31dcff" stop-opacity=".72"/><stop offset="1" stop-color="#008cff" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="ember">
            <stop stop-color="#fff"/><stop offset=".13" stop-color="#ffdf8c"/><stop offset=".3" stop-color="#ff7825" stop-opacity=".8"/><stop offset="1" stop-color="#ff5c11" stop-opacity="0"/>
          </radialGradient>
          <linearGradient id="chip" x2=".45" y2="1">
            <stop stop-color="#89e9ff"/><stop offset=".28" stop-color="#459bff"/><stop offset=".62" stop-color="#2068f4"/><stop offset="1" stop-color="#1637cb"/>
          </linearGradient>
          <linearGradient id="glass" x2=".9" y2=".6">
            <stop stop-color="#5abcff"/><stop offset=".32" stop-color="#153a84"/><stop offset=".7" stop-color="#0c215c"/><stop offset="1" stop-color="#0d6db2"/>
          </linearGradient>
          <linearGradient id="case" x2=".85" y2=".4">
            <stop stop-color="#2c548b"/><stop offset=".32" stop-color="#0d1e40"/><stop offset=".8" stop-color="#132d55"/><stop offset="1" stop-color="#2a5b96"/>
          </linearGradient>
          <linearGradient id="side">
            <stop stop-color="#274a7e"/><stop offset=".05" stop-color="#152947"/><stop offset=".46" stop-color="#0e1a37"/><stop offset=".5" stop-color="#284982"/><stop offset=".52" stop-color="#0b142b"/><stop offset=".95" stop-color="#071630"/><stop offset="1" stop-color="#285da3"/>
          </linearGradient>
          <linearGradient id="rim">
            <stop stop-color="#57e8ff"/><stop offset=".08" stop-color="#0c5efa"/><stop offset=".45" stop-color="#123fbf"/><stop offset=".5" stop-color="#5ccfff"/><stop offset=".54" stop-color="#0c2e98"/><stop offset=".89" stop-color="#0d53d9"/><stop offset="1" stop-color="#76fbff"/>
          </linearGradient>
          <linearGradient id="beam" x2="0" y2="1">
            <stop stop-color="#36d8ff" stop-opacity=".7"/><stop offset=".46" stop-color="#147dff" stop-opacity=".1"/><stop offset="1" stop-color="#1acaff" stop-opacity=".5"/>
          </linearGradient>
          <pattern id="contacts" width="10" height="18" patternUnits="userSpaceOnUse">
            <rect width="6" height="15" rx="1" fill="#254a91" stroke="#5076b5"/>
            <path d="M1 2v11" stroke="#80c2ff" stroke-width="2"/>
          </pattern>
          <pattern id="pads" width="20" height="20" patternUnits="userSpaceOnUse">
            <circle cx="3" cy="3" r="1.4" fill="#709dee"/>
          </pattern>
          <pattern id="words" width="22" height="22" patternUnits="userSpaceOnUse">
            <rect x="1" y="1" width="20" height="20" rx="2" fill="#113d8b" stroke="#589aff"/>
            <path d="M4 5h5m-5 4h12" stroke="#4780ca"/>
          </pattern>
          <pattern id="field" width="80" height="40" patternUnits="userSpaceOnUse">
            <path d="M0 0 80 40M0 40 80 0" stroke="#619cff" stroke-opacity=".19" stroke-width=".9"/>
            <circle cx="40" cy="20" r="1.4" fill="#92ccff" fill-opacity=".62"/>
          </pattern>
          <radialGradient id="fade">
            <stop stop-color="white"/><stop offset=".6" stop-color="white" stop-opacity=".9"/><stop offset="1" stop-color="white" stop-opacity="0"/>
          </radialGradient>
          <mask id="edge"><ellipse cx="400" cy="314" rx="400" ry="300" fill="url(#fade)"/></mask>
          <path id="plate" d="M-192 -6 -12 -96Q0 -102 12 -96L192 -6Q204 0 192 6L12 96Q0 102 -12 96L-192 6Q-204 0 -192 -6Z"/>
          <path id="wall" d="M-198 0V22Q-198 25-192 28L-12 118Q0 124 12 118L192 28Q198 25 198 22V0Z"/>
          <path id="lip" d="M-198 0Q-198 3 -192 6L-12 96Q0 102 12 96L192 6Q198 3 198 0"/>
          <g id="pins">
            <rect width="170" height="16" fill="url(#contacts)" transform="matrix(1 .5 0 1 -181 13)"/>
            <rect width="170" height="16" fill="url(#contacts)" transform="matrix(1 -.5 0 1 11 98)"/>
          </g>
          <g id="vias" stroke="#769bda">
            <circle cx="-176" r="4" transform="scale(1 .5)" fill="#010716"/>
            <circle cx="176" r="4" transform="scale(1 .5)" fill="#010716"/>
            <ellipse cy="88" rx="4" ry="2" fill="#010716"/>
          </g>
          <g id="bus" stroke-linecap="round">
            <path d="m0 0 86-43h60l92-46m-230 93 86-43h60l92-46M16 8l86-43h60l92-46M24 12l86-43h60l92-46M32 16l86-43h60l92-46M40 20l86-43h60l92-46M48 24l86-43h60l92-46" stroke="#3770c7" stroke-width="1.3"/>
            <path d="M8 4 94-39h60l92-46M40 20l86-43h60l92-46" stroke="#388bff" stroke-width="2"/>
            <path d="M8 4 94-39h60l92-46M40 20l86-43h60l92-46" stroke="#aef8ff" stroke-width="3" stroke-dasharray="16 164"/>
            <circle cx="154" cy="-39" r="13" fill="url(#halo)"/>
            <circle cx="187" cy="-23" r="3" fill="#9cf6ff"/>
          </g>
          <g id="spur">
            <path d="m0 0 56 28h40l66 33h85m-255-57 56 28h40l66 33h70m-240-57 56 28h40l66 33h58" stroke="#407ee7" stroke-width="1.5"/>
            <path d="m-8 4 56 28h40l66 33h70" stroke="#ffc276" stroke-width="3" stroke-dasharray="24 156"/>
            <circle cx="88" cy="32" r="14" fill="url(#ember)"/>
          </g>
          <g id="post">
            <ellipse rx="10" ry="5" fill="#0a193f" stroke="#68ccff"/>
            <path d="M-6-111H6V0Q0 5-6 0Z" fill="url(#beam)" stroke="#5fdcff"/>
            <path d="M0-111V0" stroke="#aafcff" stroke-width="2"/>
            <circle r="20" fill="url(#halo)"/>
          </g>
          <g id="light"><circle r="19" fill="url(#halo)"/><circle r="2.6" fill="white"/></g>
          <g id="cross" stroke="#659de8" stroke-width="1.3"><path d="M0-5V5M-5 0H5"/></g>
          <g id="node"><circle r="7" fill="#10254b" stroke="#85c8ff"/><circle r="3" fill="#c0f5ff"/></g>
          <path id="downlink" pathLength="100" d="M258 166V430L172 473 115 501H75L18 530"/>
          <path id="uplink" pathLength="100" d="M542 166V430L628 473 685 501H725L782 530"/>
          <path id="branch" pathLength="100" d="M400 246V361L472 397V465L578 518H638L730 564"/>
          <path id="branch-left" pathLength="100" d="M400 246V361L328 397V465L222 518H162L70 564"/>
          <path id="relay" pathLength="100" d="M542 290 606 322H666L758 276M258 290 194 322H134L42 276"/>
        </defs>
        <ellipse cx="400" cy="291" rx="390" ry="283" fill="url(#bloom)"/>
        <g mask="url(#edge)">
          <rect width="800" height="600" fill="url(#field)"/>
          <g stroke="#6daaff" stroke-width="1.2" stroke-dasharray="4 6" opacity=".55">
            <path d="M400 0v600M155 0v600M645 0v600M0 419l800-400M0 19l800 400M0 219l800 400M0 619l800-400"/>
          </g>
          <g transform="translate(400 420)">
            <use href="#bus" x="112" y="-31"/><use href="#bus" transform="matrix(-1 0 0 1 -112 -31)"/>
            <use href="#bus" transform="matrix(1 0 0 -1 44 63)"/><use href="#bus" transform="matrix(-1 0 0 -1 -44 63)"/>
            <use href="#spur" x="163" y="49"/><use href="#spur" transform="matrix(-1 0 0 1 -163 49)"/>
          </g>
          <use href="#cross" x="120" y="220"/><use href="#cross" x="680" y="380"/>
          <use href="#cross" x="560" y="60"/><use href="#cross" x="200" y="460"/>
          <use href="#cross" x="720" y="180"/><use href="#cross" x="240" y="60"/>
        </g>
        <g class="slab rpc" @click="selectLayer('rpc')">
          <g transform="translate(400 411) scale(1.16)">
            <use href="#wall" y="14" fill="url(#side)" stroke="#4674c6"/>
            <use href="#lip" y="30" stroke="#366fca" stroke-width="2"/>
            <use href="#lip" y="24" stroke="#346fff" stroke-width="5"/>
            <use href="#lip" y="24" stroke="#8cf5ff" stroke-width="1.5"/>
            <use href="#wall" fill="url(#side)" stroke="#6892dd"/>
            <use href="#pins"/>
            <use href="#plate" fill="url(#case)" stroke="#78aeff" stroke-width="1.5"/>
            <use href="#plate" transform="scale(.94)" stroke="#5389dc"/>
            <use href="#vias"/>
            <g transform="matrix(1 .5 -1 .5 0 -83)">
              <rect width="166" height="166" rx="6" fill="#071533" stroke="#70b2ff"/>
              <rect width="166" height="166" fill="url(#pads)"/>
              <g stroke="#356ede" stroke-width="2">
                <path d="M10 146h64l24-24h68M10 139h58l24-24h74M10 132h52l24-24h80M10 125h46l24-24h86M10 118h40l24-24h92"/>
                <path d="M24 80v18l-18 18M32 80v21l-20 20M77 154h79M85 148h71M93 142h63"/>
              </g>
              <path d="M10 132h52l24-24h80M77 154h79" stroke="#41dfff" stroke-width="3"/>
              <path d="M10 139h58l24-24h74M93 142h63" stroke="#ff8a3d" stroke-width="3"/>
              <rect x="107" y="83" width="41" height="41" rx="5" fill="#1757db" stroke="#9defff"/>
              <path d="M117 104h22m-8-8 8 8-8 8" stroke="white" stroke-width="3"/>
            </g>
            <use href="#post" x="-145"/><use href="#post" x="145"/>
            <use href="#post" x="-64" y="48"/><use href="#post" x="64" y="48"/>
            <use href="#light" y="122"/>
          </g>
        </g>
        <g class="slab words" @click="selectLayer('words')">
          <g transform="translate(400 288) scale(1.03)">
            <use href="#wall" y="9" fill="url(#side)" stroke="#1d68f4"/>
            <use href="#wall" fill="url(#glass)" stroke="#8fdaff" stroke-width="2"/>
            <use href="#lip" y="15" stroke="#0084ff" stroke-width="9"/>
            <use href="#lip" y="15" stroke="#6eefff" stroke-width="3"/>
            <use href="#lip" y="15" stroke="white" stroke-width="4" stroke-dasharray="44 136"/>
            <use href="#plate" fill="url(#glass)" stroke="#8effff" stroke-width="2"/>
            <g transform="matrix(1 .5 -1 .5 0 -88)">
              <rect width="176" height="176" fill="url(#words)"/>
              <path d="M2 112h18v18H2zm22 22h18v18H24zm22 22h18v18H46zm44-22h18v18H90zm66-66h18v18h-18zm-22 44h18v18h-18zm22 44h18v18h-18z" fill="#66ecff"/>
              <path d="M2 134h18v18H2zm22 22h18v18H24zm110-44h18v18h-18z" fill="#ff9440"/>
              <path d="M68 134h18v18H68zm44 22h18v18h-18zm44-66h18v18h-18z" fill="#eefcff"/>
            </g>
            <g pointer-events="none"><use href="#post" x="-141"/><use href="#post" x="141"/><use href="#post" y="70"/></g>
            <use href="#light" x="-112" y="58"/><use href="#light" x="92" y="68"/>
          </g>
        </g>
        <g class="slab typescript" @click="selectLayer('typescript')">
          <g transform="translate(400 156)">
            <ellipse rx="242" ry="135" cy="17" fill="url(#bloom)" pointer-events="none"/>
            <use href="#wall" y="21" fill="url(#side)" stroke="#539dff"/>
            <use href="#pins" y="20"/>
            <use href="#lip" y="42" stroke="#2c93ff" stroke-width="4"/>
            <use href="#lip" y="42" stroke="#78edff" stroke-width="1.5"/>
            <use href="#wall" y="5" fill="url(#rim)" stroke="#52bcff"/>
            <use href="#wall" fill="url(#side)" stroke="#639df5"/>
            <use href="#lip" y="14" stroke="#06112f" stroke-width="4"/>
            <use href="#lip" y="14" stroke="#429cff" stroke-width="1.5"/>
            <use href="#plate" fill="url(#case)" stroke="#8fcbff" stroke-width="1.5"/>
            <use href="#vias"/>
            <use href="#plate" transform="scale(.83)" stroke="#347aff" stroke-width="5"/>
            <use href="#plate" transform="scale(.83)" stroke="#affbff" stroke-width="1.5"/>
            <g transform="translate(0 -17) scale(.79)">
              <use href="#wall" fill="url(#rim)" stroke="#62dfff"/>
              <use href="#plate" fill="url(#chip)" stroke="#bafcff" stroke-width="2.5"/>
              <use href="#plate" transform="scale(.94)" stroke="#c6e9ff" stroke-opacity=".7"/>
              <g transform="matrix(1 .5 -1 .5 0 -96)">
                <path d="M17 21h31M17 29h16m-16 8h21" stroke="#cbf3ff" stroke-width="3"/>
                <path d="M154 23h17v17M21 151v17h17" stroke="#c8efff" stroke-width="2"/>
                <path fill="#f7fdff" d="M43 72h59v15H81v65H63V87H43zm111 19c-6-4-12-6-18-6-7 0-10 3-10 7 0 5 4 7 14 12 15 7 21 13 21 25 0 16-12 25-31 25-10 0-18-3-24-6v-18c6 5 15 9 24 9 8 0 12-3 12-8s-4-8-15-13c-14-7-20-12-20-25 0-14 12-23 30-23 7 0 14 1 20 4v17z"/>
              </g>
            </g>
            <path d="m-169 24 39 19.5" stroke="#ff8a3d" stroke-width="5"/>
            <path d="m121 49 10-5m6-3 10-5m6-3 10-5" stroke="#93fcff" stroke-width="4"/>
            <use href="#light" x="-142" y="28"/><use href="#light" x="133" y="33"/>
            <use href="#light" y="99"/><use href="#light" x="90" y="-54"/>
            <circle cx="-152" cy="32" r="15" fill="url(#ember)"/>
          </g>
        </g>
        <g class="channels" stroke-linecap="round" pointer-events="none">
          <use href="#downlink"/><use href="#uplink"/><use href="#relay"/>
          <use href="#branch"/><use href="#branch-left"/>
          <g class="streams">
            <use href="#downlink"/><use href="#uplink" class="warm"/>
            <use href="#relay"/>
            <use href="#branch"/><use href="#branch-left" class="warm"/>
          </g>
          <g v-for="id in bursts" :key="id" class="cascade" @animationend="finish(id)" @animationcancel="finish(id)">
            <use href="#downlink"/><use href="#uplink"/><use href="#relay"/>
            <use href="#branch"/><use href="#branch-left"/>
          </g>
        </g>
        <g stroke="#9bc5ff" stroke-width="1.5" pointer-events="none">
          <path d="M276 106 205 70H147M563 284l86-70h69M548 473l80 49h74"/>
          <use href="#node" x="276" y="106"/><use href="#node" x="563" y="284"/><use href="#node" x="548" y="473"/>
        </g>
      </svg>
      <button v-for="layer in layers" :key="layer.id" type="button" :class="['layer-button', layer.id]"
        :aria-pressed="selected === layer.id" @mouseenter="hovered = layer.id" @mouseleave="clearHover(layer.id)" @click="selectLayer(layer.id)">
        <svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
          <path :d="layer.icon"/>
        </svg>
        {{ layer.name }}
      </button>
    </div>
    <figcaption class="stack-readout" aria-live="polite">{{ readout }}</figcaption>
  </figure>
</template>

<style>
.stack { position: relative; }
.stack > svg { display: block; width: 100%; }
.slab { cursor: pointer; }
.channels { stroke: #6aeaff91; stroke-width: 2.5; }
.channels :is(.streams, .cascade) { stroke: white; color: #00eeff; }
.streams, .cascade { display: none; }
@media (prefers-reduced-motion: no-preference) {
  .streams, .cascade { display: inline; }
  .streams use {
    stroke-width: 9;
    stroke-dasharray: 4 29.333;
    filter: drop-shadow(0 0 4px currentColor) drop-shadow(0 0 9px currentColor);
    animation: stream 1.2s linear infinite;
  }
  .streams .warm { color: #ff8216; stroke: #fff3c9; animation-delay: -.55s; }
  .streams use[href="#relay"] { animation-delay: -.4s; stroke-width: 7; }
  .streams use[href^="#branch"] { animation-delay: -.8s; stroke-width: 6; }
  .cascade {
    stroke-width: 12;
    stroke-dasharray: 5 110;
    filter: drop-shadow(0 0 6px cyan) drop-shadow(0 0 14px #0077ff);
    animation: cascade .8s ease-out forwards;
  }
  .slab { transition: transform .32s ease-out, filter .24s; }
  .engine[data-layer] .slab.typescript { transform: translateY(-31px); }
  .engine[data-layer] .slab.rpc { transform: translateY(23px); }
  .engine[data-layer=typescript] .slab.typescript { transform: translateY(-35px); }
  .engine[data-layer=typescript] .slab.words { transform: translateY(10px); }
  .engine[data-layer=words] .slab.words { transform: translateY(-5px); }
  .engine[data-layer=rpc] .slab.words { transform: translateY(-20px); }
  .engine[data-layer=rpc] .slab.rpc { transform: translateY(30px); }
}
@keyframes stream { to { stroke-dashoffset: -33.333; } }
@keyframes cascade { from { stroke-dashoffset: 6; } to { stroke-dashoffset: -103; } }
.engine[data-layer=typescript] .slab.typescript,
.engine[data-layer=words] .slab.words,
.engine[data-layer=rpc] .slab.rpc { filter: brightness(1.2) drop-shadow(0 0 12px #248dff9c); }
.layer-button, .stack-readout {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  border: 1px solid #39669e;
  border-radius: 7px;
  background: #091932f2;
  box-shadow: 0 5px 16px #01061666, inset 0 1px #ffffff0d;
  color: #e2efff;
  font: 600 13px/1.5 var(--mono);
}
.layer-button {
  position: absolute;
  min-height: 36px;
  padding-inline: 12px;
  transform: translateY(-50%);
}
.layer-button.typescript { left: 5%; top: 11.5%; }
.layer-button.words { right: 3%; top: 35%; }
.layer-button.rpc { right: 5%; top: 85.5%; }
.layer-button svg { color: var(--signal); }
.layer-button.words svg { color: var(--amber); }
.layer-button:is(:hover, :focus-visible, [aria-pressed=true]) { border-color: var(--signal); background: #133467; box-shadow: 0 0 22px #0aafff50; }
.stack-readout {
  height: 35px;
  justify-content: flex-start;
  padding-inline: 16px;
  max-width: 416px;
  margin: 0 auto 14px;
  border-color: #31578b;
  background: linear-gradient(90deg, #0e2344c9, #071328c9);
  color: var(--soft);
  font-weight: 400;
  white-space: nowrap;
}
.stack-readout::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--signal); box-shadow: 0 0 9px var(--signal); }
@media (max-width: 1100px) {
  .layer-button, .stack-readout { font-size: 11px; gap: 6px; }
  .layer-button { min-height: 32px; padding-inline: 8px; }
  .layer-button svg { width: 13px; }
  .layer-button.typescript { left: 3%; }
  .layer-button.words { right: 1%; }
  .layer-button.rpc { right: 3%; }
  .stack-readout { max-width: 350px; padding-inline: 11px; }
}
@media (max-width: 420px), (min-width: 741px) and (max-width: 790px) {
  .layer-button { font-size: 10px; gap: 4px; padding-inline: 6px; }
  .layer-button.words { top: 31%; }
  .layer-button.rpc { top: 88%; }
  .stack-readout { font-size: clamp(9px, 2.9vw, 11px); max-width: 95%; padding-inline: 9px; }
}
</style>
