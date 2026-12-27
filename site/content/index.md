---
title: "Cap'n Proto for TypeScript"
description: "Zero-dependency Cap'n Proto serialization, schema compiler, and Level 1–4 RPC in pure TypeScript. Runs in browsers, Workers, Deno, Bun, and Node.js."
---

<script setup>
import { ref } from "vue";
import Architecture from "../src/components/Architecture.vue";
import Breaker from "../src/components/Breaker.vue";
import PipelineDemo from "../src/components/PipelineDemo.vue";
const album = ref("tokyo-2026");
</script>

<section class="hero">
  <div class="hero-copy">
    <p class="version"><span>v%CAPNP_TYPESCRIPT_VERSION%</span> capnp-typescript</p>
    <h1>Cap’n Proto <br>for <em>TypeScript</em></h1>
    <p class="lead">Zero-dependency serialization, a schema compiler and Level 1–4 RPC in pure TypeScript. Runs in browsers, Workers, Deno, Bun and Node.js.</p>
    <div class="actions">
      <a class="primary" href="/docs/">Read the docs <svg viewBox="0 0 20 20" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 10h15m-6-6 6 6-6 6"/></svg></a>
      <button type="button" class="install" aria-label="Copy install command"><code>pnpm add capnp-typescript</code><span aria-live="polite"></span></button>
    </div>
  </div>
  <img class="engine" src="/stack.svg" width="800" height="600" fetchpriority="high" alt="Exploded view of a TypeScript chip, 64-bit words and wire segments on an RPC circuit board">
</section>

<ul class="capabilities" aria-label="Package features">
  <li>Zero dependencies</li>
  <li>Pure ESM</li>
  <li>64-bit words</li>
  <li>capnpc-ts compiler</li>
  <li>Level 1–4 RPC</li>
  <li>C++ interop verified</li>
</ul>

<PipelineDemo v-model:album="album" />

<section class="example">
<div>

## Use an answer before it arrives

`albumCall.pipeline(0)` addresses the album capability in the first pointer slot of a future answer. Send `readPhoto` now and await the photo directly.

[Explore RPC pipelining →](/docs/rpc/#pipelining-and-cancellation)

</div>

```ts mark=pipeline
const gallery = client.bootstrap();
const albumCall = gallery.call(IFACE_GALLERY, 0, openAlbum);
const album = albumCall.pipeline(0);
const photoCall = album.call(IFACE_ALBUM, 0, readPhoto);
const photo = await photoCall.promise;
```

</section>

<Breaker :album="album" />

<Architecture />
