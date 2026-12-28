<script setup lang="ts" vapor>
const path = [
  ["Receive a frame", "StreamFrameDecoder joins socket chunks. WebSockets deliver whole binary frames."],
  ["Read the message", "Message checks the segment table. Struct views read fields directly from the buffer."],
  ["Route the call", "RpcConnection finds the target capability. A Vat can connect peers directly."],
  ["Run the method", "Generated Server code dispatches the call and the typed Client receives the answer."],
] as const;

const layers = [
  {
    title: "Wire & packing",
    link: "/docs/wire/",
    summary: "Read and write 64-bit words across segments.",
    rows: [["Message", "Owns the segments and root pointer."], ["packCapnpFrame", "Compresses runs of zero bytes."]],
    color: "var(--signal)",
  },
  {
    title: "Schema compiler",
    link: "/docs/compiler/",
    summary: "Generate strict TypeScript at build time.",
    rows: [["capnpc-ts", "Emits a .capnp.ts module per schema."], ["Client / Server", "Expose typed RPC methods."]],
    color: "var(--accent)",
  },
  {
    title: "RPC Levels 1–4",
    link: "/docs/rpc/",
    summary: "Pipeline calls and pass capabilities between vats.",
    rows: [["VatNetwork", "Connects Bob directly to Carol."], ["Join", "Checks capability equivalence."]],
    color: "var(--amber)",
  },
  {
    title: "Limits & interop",
    link: "/docs/reference/",
    summary: "Reject oversized frames before allocation.",
    rows: [["CapnpLimits", "Bounds size, traversal and nesting."], ["C++ capnp", "Checks wire bytes against fixtures."]],
    color: "var(--success)",
  },
] as const;
</script>

<template>
  <section class="architecture">
    <div class="section-head">
      <div>
        <p class="label">03 / Architecture</p>
        <h2>Inside the package</h2>
      </div>
      <p>Follow an incoming call from the socket to a typed method, then explore the APIs behind it.</p>
    </div>
    <ol class="call-path" aria-label="From the network to a method">
      <li v-for="([title, body], index) in path" :key="title">
        <span>{{ index + 1 }}</span>
        <strong>{{ title }}</strong>
        {{ body }}
      </li>
    </ol>
    <div class="layers">
      <a v-for="layer in layers" :key="layer.link" :href="layer.link" :style="{ '--layer': layer.color }">
        <div class="layer-header">
          <div>
            <h3>{{ layer.title }} <span aria-hidden="true">↗</span></h3>
            <p>{{ layer.summary }}</p>
          </div>
          <svg viewBox="0 0 200 110" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="1.5" aria-hidden="true">
            <g v-if="layer.link === '/docs/wire/'" transform="matrix(.95 .24 -.45 .65 44 3)">
              <path d="M0 0h160v34H0zM0 47h160v34H0z" fill="#0d3051"/>
              <path v-for="n in 7" :key="n" :d="'M' + n * 20 + ' 0v34m0 13v34'" opacity=".7"/>
              <path d="M3 3h34v28H3zm60 47h14v28H63zm60 0h34v28h-34z" fill="currentColor" opacity=".8"/>
              <path d="M82 3h36v28H82z" fill="#2166dd" stroke="#5098ff"/>
              <path d="M0 88h160m-160-4v8m160-8v8" opacity=".7"/>
            </g>
            <g v-else-if="layer.link === '/docs/compiler/'">
              <path d="M11 10h43l17 17v65H11zM54 10v17h17M20 39h31m-31 9h41m-41 9h24m-24 9h33" fill="#112748"/>
              <path d="M79 52h40l-9-9m9 9-9 9" stroke-width="2"/>
              <path d="M131 17h42l17 17v65h-59zM173 17v17h17" fill="#1953b7"/>
              <text x="160" y="75" fill="white" stroke="none" font-size="29">TS</text>
            </g>
            <g v-else-if="layer.link === '/docs/rpc/'">
              <path d="M32 79 100 20l68 59" stroke-dasharray="4 4"/>
              <path d="M32 79h136M59 74l-6 5 6 5m82-10 6 5-6 5"/>
              <path d="m100 60 19 19-19 19-19-19z" fill="#562e18"/>
              <path d="M92 77h16m-16 5h16" stroke-width="2.5"/>
              <g v-for="([name, x, y]) in [['A', 100, 20], ['B', 32, 79], ['C', 168, 79]]" :key="name" :transform="'translate(' + x + ' ' + y + ')'">
                <circle r="16" fill="#2f211f"/>
                <text y="6" fill="currentColor" stroke="none">{{ name }}</text>
              </g>
            </g>
            <g v-else>
              <path d="M9 35h48l18 18h54l18-18h44M9 75h48l18-18h54l18 18h44M9 55h182" opacity=".65"/>
              <path d="M100 7 59 23v27q0 32 41 53 41-21 41-53V23Z" fill="#0c383a"/>
              <path d="M100 16 67 29v21q0 26 33 44 33-18 33-44V29Z" opacity=".5"/>
              <path d="m83 51 13 13 23-24" stroke-width="5"/>
              <path d="M17 35h17m130 40h17" stroke-width="5"/>
            </g>
          </svg>
        </div>
        <dl>
          <div v-for="[key, value] in layer.rows" :key="key">
            <dt>{{ key }}</dt>
            <dd>{{ value }}</dd>
          </div>
        </dl>
      </a>
    </div>
  </section>
</template>

<style>
.call-path, .layers { margin: 32px 0 0; display: grid; }
.call-path {
  grid-template-columns: repeat(4, 1fr);
  gap: 22px;
  list-style: none;
  padding: 28px;
  border: 1px solid var(--rule);
  border-radius: 14px;
  background: radial-gradient(ellipse at top right, #133a76, transparent 70%), var(--surface);
}
.call-path li, .layers { font-size: 14px; }
.call-path li { position: relative; }
.call-path li:not(:last-child)::after {
  position: absolute;
  content: "";
  height: 2px;
  background: linear-gradient(90deg, var(--cobalt), #397de14a);
  top: 15px;
  left: 46px;
  right: 0;
}
.call-path span {
  display: inline-grid;
  width: 32px;
  height: 32px;
  place-items: center;
  color: #031226;
  background: linear-gradient(#a7e7ff, #579cff);
  border-radius: 50%;
  box-shadow: 0 0 18px #245be057;
  font: 600 15px var(--mono);
}
.call-path strong { display: block; color: var(--ink); margin: 14px 0 5px; font-size: 16px; }
.layers { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; }
.layers a {
  display: grid;
  grid-template-rows: 1fr auto;
  text-decoration: none;
  color: var(--text);
  background: radial-gradient(ellipse at top right, color-mix(in srgb, var(--layer) 11%, transparent), transparent 70%), var(--surface);
  border: 1px solid var(--line);
  border-top: 2px solid var(--layer);
  box-shadow: inset 0 5px 20px -15px var(--layer);
  border-radius: 12px;
  padding: 24px;
}
.layer-header { display: grid; grid-template-columns: 1fr 35%; gap: 12px; align-items: center; }
.layers h3 { margin-bottom: 8px; }
.layers h3 span { color: var(--layer); font: 18px/1 Arial, sans-serif; }
.layers svg { color: var(--layer); width: 100%; filter: drop-shadow(0 4px 12px color-mix(in srgb, var(--layer) 13%, transparent)); }
.layers text { text-anchor: middle; font-family: var(--mono); font-weight: 600; }
.layers dl { margin: 22px 0 0; }
.layers dl div { display: grid; grid-template-columns: 34% 1fr; gap: 12px; padding: 12px 0; border-top: 1px solid var(--line); }
.layers dl div:last-child { padding-bottom: 0; }
.layers dt { color: var(--layer); font: 600 13px/1.7 var(--mono); }
.layers dd { margin: 0; }
.layers a:is(:hover, :focus-visible) { border-color: var(--layer); }
.layers a:is(:hover, :focus-visible) h3 { color: var(--layer); }
@media (max-width: 960px) {
  .call-path { gap: 14px; padding: 20px; }
  .layers a { padding: 18px; }
  .layer-header { grid-template-columns: 1fr 27%; }
  .layers dl div { grid-template-columns: 1fr; gap: 2px; }
}
@media (max-width: 740px) {
  .call-path, .layers { grid-template-columns: 1fr; gap: 20px; margin-top: 24px; }
  .call-path li { padding-left: 46px; }
  .call-path li span { position: absolute; top: 0; left: 0; }
  .call-path li:not(:last-child)::after {
    left: 15px;
    top: 40px;
    bottom: -12px;
    width: 2px;
    height: auto;
    background: linear-gradient(var(--cobalt), #397de14a);
  }
  .call-path strong { margin-top: 0; }
  .layers h3 { font-size: 21px; }
  .layer-header { grid-template-columns: 1fr 31%; }
}
</style>
