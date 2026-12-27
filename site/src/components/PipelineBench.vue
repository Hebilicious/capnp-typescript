<script setup lang="ts" vapor>
import { computed, onUnmounted, shallowRef, watch } from "vue";
import { steps, type Pulse } from "../pipeline.ts";

defineProps<{ pulses: readonly Pulse[]; denied: boolean }>();

const parts = [
  { name: "Client vat", x: 202, y: 72, detail: "The client asks for the gallery, opens an album, then reads a photo." },
  { name: "Network gap", x: 525, y: 117, detail: "Each request and its reply cross this gap. Choose a preset to set the round-trip time." },
  { name: "Gallery bootstrap", x: 843, y: 92, detail: "Bootstrap gets the gallery capability. The client can call openAlbum on the promised gallery." },
  { name: "Album export table", x: 952, y: 150, detail: "The gallery exports an album capability in pointer slot 0. A forbidden album returns an exception instead." },
  { name: "Photo store", x: 894, y: 268, detail: "The album handles readPhoto and returns the photo descriptor as text." },
  { name: "Promise resolution slot", x: 738, y: 310, detail: "albumCall.pipeline(0) targets the future album. The server resolves that slot before dispatching readPhoto." },
] as const;
type Part = typeof parts[number];
const hovered = shallowRef<Part>();
const focused = shallowRef<Part>();
const selected = computed(() => hovered.value ?? focused.value);

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  hovered.value = undefined;
  focused.value = undefined;
}

function clearHover(part: Part): void {
  if (hovered.value === part) hovered.value = undefined;
}

function clearFocus(part: Part): void {
  if (focused.value === part) focused.value = undefined;
}

watch(selected, (current, _prev, onCleanup) => {
  if (current === undefined || typeof document === "undefined") return;
  document.addEventListener("keydown", onKeydown);
  onCleanup(() => document.removeEventListener("keydown", onKeydown));
});
onUnmounted(() => {
  if (typeof document !== "undefined") document.removeEventListener("keydown", onKeydown);
});

function rail(index: number): string {
  return `translate(${145 - 24 * index} ${38 + 44 * index})`;
}

function packet(pulse: Pulse): string {
  const x = 6 + 462 * pulse.progress;
  const y = pulse.returning ? 5 : -5;
  return `translate(${x} ${y}) scale(${pulse.returning ? -1 : 1} 1)`;
}
</script>

<template>
  <div class="bench-labels" aria-hidden="true">
    <span>Client vat</span><span>Network gap</span><span>Server vat</span>
  </div>
  <div class="bench">
    <svg viewBox="0 0 1060 430" fill="none" stroke-linejoin="round" aria-hidden="true">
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
        <pattern id="vents" width="6" height="12" patternUnits="userSpaceOnUse">
          <path d="M1 1v9" stroke="#060d21" stroke-width="3"/>
        </pattern>
        <path id="base" d="M9 0H850Q863 0 857 11L759 188Q754 198 744 198H-100Q-112 198-107 188L-6 7Q-2 0 9 0Z"/>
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
        <g id="rack-slot">
          <rect width="65" height="13" rx="2" fill="#071429" stroke="#5073a6"/>
          <path d="M6 4h25M6 8h16" stroke="#5b88bd" stroke-width="1.6"/>
          <path d="M49 6.5h3m4 0h3" stroke="currentColor" stroke-width="3"/>
        </g>
        <g id="drive">
          <path d="M-46 0v22a46 15 0 0 0 92 0V0Z" fill="url(#steel)" stroke="#5076ac"/>
          <ellipse rx="46" ry="15" fill="url(#lid)" stroke="#85b2ec"/>
          <path d="M-46 5a46 15 0 0 0 92 0" stroke="#478cff" stroke-width="2"/>
          <path d="M-33 19l5 2m4 1 5 1" stroke="#71f6ff" stroke-width="2"/>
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
          <path d="M-8-5H6l5 5-5 5H-8l4-5z" fill="white" stroke="currentColor" stroke-width="2"/>
        </g>
      </defs>
      <g transform="matrix(1 .125 0 1 155 92)">
        <use href="#base" y="34" fill="#010510" opacity=".65"/>
        <path d="M-108 192v22q0 10 9 10H744q10 0 16-10l97-177q2-4 2-8V6" fill="url(#steel)" stroke="#4f6f9f"/>
        <path d="M-108 193v12q0 9 9 9H744q10 0 16-10l97-177" stroke="#070d1f" stroke-width="5"/>
        <path d="M-105 207q1 6 7 6H744q10 0 16-10l97-177" stroke="#35598b" stroke-width="1.6"/>
        <path d="M-72 206h12m5 0h12m5 0h12m5 0h12M617 206h97" stroke="#408dff" stroke-width="4"/>
        <path d="M618 206h36" stroke="#70f6ff" stroke-width="3"/>
        <use href="#base" fill="url(#board)" stroke="#7199cc" stroke-width="1.6"/>
        <use href="#base" fill="url(#holes)"/>
        <path d="M6 6h841L744 192H-100Z" stroke="#3a6395"/>
        <use href="#screw" x="10" y="10"/><use href="#screw" x="838" y="10"/>
        <use href="#screw" x="-92" y="186"/><use href="#screw" x="738" y="186"/>
        <rect x="66" y="186" width="475" height="8" fill="url(#ticks)"/>
        <path d="M168 8h455M64 192h477" stroke="#5281b4" stroke-width="1.5"/>
        <g stroke="#3d6195" stroke-width="1.5">
          <path d="M116 15h19l33 18h452l24-19M109 21h19l31 19M76 53h16l28 17h60M55 67h31l25 15h49M56 73h26l25 15h53M-5 134h95m-105 6H80l12 8h104m-210-2h90l12 8h88"/>
          <path d="M670 52h67l11-18M663 58h78l10-17M650 74h45l16-10h57m-130 17h60l15-10h81M620 114h205m-212 7h187m-200 8h183"/>
        </g>
        <g transform="translate(1 -46)">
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
        <g transform="translate(-36 133)">
          <path d="M0 0h92l20-36H20Z" fill="url(#lid)" stroke="#6d99cc"/>
          <path d="M0 0h92v9H0Zm92 0 20-36v9L92 9Z" fill="#102342" stroke="#4a70ac"/>
          <rect x="14" y="-30" width="65" height="24" fill="url(#vents)" transform="skewX(-29)"/>
          <path d="M31-14h18m-13-5h28" stroke="#ffad66" stroke-width="3"/>
        </g>
        <use href="#socket" x="-73" y="167"/>
        <g v-for="(step, index) in steps" :key="step" :transform="rail(index)"
          class="track" :class="{ skipped: denied && index === 2, moving: pulses.some(p => p.mode === 'sequential' && p.step === index) }">
          <path d="M0-10H480V11H0Z" fill="#0b1022" stroke="#526a94"/>
          <path d="M6-5H478M6 5H478" stroke="#ff7326" stroke-width="6" opacity=".17"/>
          <path d="M6-5H478M6 5H478" stroke="currentColor" stroke-width="2" stroke-dasharray="26 3"/>
          <path d="M13 1h447" stroke="#734631"/>
          <path v-if="index < 2" d="M15 5H0L-18 39" fill="none" stroke="#ff8a3d" stroke-width="2.5"/>
          <use href="#direction" x="87"/><use href="#direction" x="231"/><use href="#direction" x="396"/>
          <use href="#port"/><use href="#port" x="474"/>
          <use href="#gate" x="32" class="latch"/>
          <text x="64" y="-15" class="engraved">{{ index + 1 }}. {{ step }} ⇄</text>
          <path v-if="denied && index === 2" d="m23-10 19 20m-19 0 19-20" stroke="#ff9d8b" stroke-width="5"/>
        </g>
        <g class="express" transform="translate(67 173)">
          <path d="M-31-13H509V11H-31Z" fill="#0b2562" stroke="#4e96ff" stroke-width="2"/>
          <path d="M-30 0H508" stroke="#216aff" stroke-width="17"/>
          <path d="M-30-5H508M-30 5H508" stroke="currentColor" stroke-width="3"/>
          <path d="M-30 0H508" stroke="#98f8ff" stroke-width="1"/>
          <use v-for="n in 5" :key="n" href="#direction" :x="n * 87 - 38"/>
          <use href="#port" x="-29"/><use href="#port" x="494"/>
          <text x="64" y="-17" class="engraved">Bootstrap + openAlbum + readPhoto</text>
        </g>
        <g transform="translate(636 32)">
          <path d="M0 0h95l22-40H22Z" fill="#172f55" stroke="#597fb0"/>
          <path d="M0 0h95v12H0Zm95 0 22-40v12L95 12Z" fill="url(#body)" stroke="#5079a9"/>
          <path d="M6-7v-89h81v89Z" fill="url(#body)" stroke="#84a7d0"/>
          <path d="M87-96l19-34v89L87-7Z" fill="#09172e" stroke="#557cad"/>
          <path d="M6-96 25-130h81L87-96Z" fill="url(#lid)" stroke="#8db2dc"/>
          <path d="M22-105h57l9-16H31Z" fill="#1a2b4b" stroke="#5c84b3"/>
          <path d="M26-109h48m-45-5h48m-45-5h48" stroke="#426292"/>
          <use href="#rack-slot" x="14" y="-87" color="#72aaff"/>
          <use href="#rack-slot" x="14" y="-68" color="#72aaff"/>
          <use href="#rack-slot" x="14" y="-49" color="#34d399"/>
          <use href="#rack-slot" x="14" y="-30" color="#ffad66"/>
          <path d="M95-40v-37m5 27v-37" stroke="#385985" stroke-width="2.5"/>
        </g>
        <g transform="translate(730 64)">
          <rect y="-93" width="84" height="94" rx="3" fill="url(#body)" stroke="#7499c6"/>
          <path d="M84-93 103-127V-33L84 1Z" fill="#0d1a37" stroke="#5779ae"/>
          <path d="M0-93 19-127h84L84-93Z" fill="url(#lid)" stroke="#83acd8"/>
          <path d="M15-102h60l8-14H23Z" fill="#0f2343" stroke="#5380b3"/>
          <g v-for="n in 4" :key="n" :transform="'translate(6 ' + (n * 21 - 108) + ')'">
            <rect width="72" height="17" rx="1" fill="#112244" stroke="#5377a7"/>
            <path d="M6 4h22v9H6zM40 4h22v9H40z" stroke="#6489b8" fill="#0a1630"/>
            <path d="M11 8h11m23 0h11" :stroke="n === 1 ? '#ffa55e' : '#83b5f1'" stroke-width="2"/>
          </g>
        </g>
        <g transform="translate(726 74)">
          <use href="#drive" y="42"/><use href="#drive" y="21"/><use href="#drive"/>
          <ellipse rx="35" ry="10" fill="#152542" stroke="#486c9d"/>
          <ellipse rx="26" ry="7" stroke="#7292b8" stroke-dasharray="4 3"/>
          <ellipse rx="14" ry="4" fill="#365c8c" stroke="#7292b8"/>
          <path d="M-9 0H9" stroke="#81dfff" stroke-width="2"/>
        </g>
        <g stroke-width="3">
          <path d="M624 38h26l5-9M600 82h29l16-29h109M576 126h48l18-32h33" stroke="#ff8a3d"/>
          <path d="M627 142h26l12-21h16m-60 15h25l12-21h19M550 173h49" stroke="#38e8ff"/>
        </g>
        <use href="#socket" x="569" y="168"/>
        <g v-for="pulse in pulses" :key="pulse.id" :transform="pulse.mode === 'sequential' ? rail(pulse.step) : 'translate(67 173)'"
          :class="['pulse', pulse.mode === 'sequential' ? 'track' : 'express']">
          <g :transform="packet(pulse)">
            <use v-for="(record, i) in pulse.frames" :key="record.kind" href="#packet" :x="(1 - pulse.frames.length + 2 * i) * 12"/>
          </g>
        </g>
      </g>
    </svg>
    <button v-for="part in parts" :key="part.name" type="button" class="hotspot"
      :style="{ left: part.x / 1060 * 100 + '%', top: part.y / 430 * 100 + '%' }"
      :aria-label="part.name + '. ' + part.detail"
      @mouseenter="hovered = part" @mouseleave="clearHover(part)"
      @focus="focused = part" @blur="clearFocus(part)"
      @click="focused = part">
      <span aria-hidden="true">+</span>
    </button>
    <div v-if="selected" class="callout" role="tooltip"
      :style="{ '--x': selected.x / 1060 * 100 + '%', '--y': selected.y / 430 * 100 + '%' }">
      <strong>{{ selected.name }}</strong>{{ selected.detail }}
    </div>
  </div>
</template>

<style>
.bench-labels, .bench { max-width: 1020px; margin: auto; }
.bench-labels {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  gap: 20px;
  align-items: center;
  margin: 26px auto 4px;
  color: var(--soft);
  text-transform: uppercase;
  letter-spacing: .08em;
  font: 600 12px/1.5 var(--mono);
}
.bench-labels span { display: flex; align-items: center; gap: 14px; }
.bench-labels span:nth-child(2) { color: var(--muted); }
.bench-labels span:first-child::after, .bench-labels span:last-child::before {
  content: "";
  flex: 1;
  border-bottom: 1px dashed #365073;
}
.bench { position: relative; }
.bench svg { display: block; width: 100%; }
.track { color: var(--amber); }
.track.skipped { opacity: .35; }
.track.moving .latch { transform: translateY(-9px); }
.express { color: var(--signal); }
.engraved { fill: currentColor; font: 600 14px var(--mono); }
.pulse { filter: drop-shadow(0 0 3px currentColor) drop-shadow(0 0 9px currentColor); }
.hotspot {
  display: grid;
  place-items: center;
  position: absolute;
  transform: translate(-50%, -50%);
  width: clamp(28px, 4vw, 46px);
  height: clamp(28px, 4vw, 46px);
  border-radius: 50%;
  cursor: help;
}
.hotspot span {
  border: 1px solid var(--link);
  background: #0f2750;
  color: #fff;
  font: 600 16px/1 var(--mono);
  border-radius: 50%;
  width: 21px;
  height: 21px;
  display: grid;
  place-items: center;
  box-shadow: 0 0 0 4px #499cff33, 0 0 14px #1279ff99;
}
.hotspot:is(:hover, :focus-visible) span { background: var(--signal); color: #060a14; }
.callout {
  position: absolute;
  bottom: calc(100% - var(--y) + 18px);
  left: clamp(130px, var(--x), 100% - 130px);
  transform: translateX(-50%);
  width: 260px;
  pointer-events: none;
  border: 1px solid #4476ab;
  padding: 12px 14px;
  background: #0a172c;
  box-shadow: 0 10px 30px #0008;
  color: var(--text);
  font-size: 13px;
  line-height: 1.5;
  border-radius: 9px;
}
.callout strong { display: block; margin-bottom: 3px; color: var(--signal); }
@media (max-width: 740px) {
  .bench-labels { font-size: 10px; gap: 10px; margin-block: 18px 10px; }
  .bench-labels span { gap: 6px; }
  .bench { margin: 0 calc(6px - var(--pad)) 8px; }
  .engraved { display: none; }
  .pulse { filter: drop-shadow(0 0 5px currentColor); }
  .hotspot span { width: 16px; height: 16px; font-size: 12px; }
}
</style>
