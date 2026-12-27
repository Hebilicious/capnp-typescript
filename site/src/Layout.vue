<script setup lang="ts" vapor>
import { computed, ref, watch } from "vue";
import { RouterView, usePage } from "vaporpress/client";
import { docs, npmPackage, repository } from "./nav.ts";
import PageFooter from "./components/PageFooter.vue";
import TocRail from "./components/TocRail.vue";

const page = usePage();
const inDocs = computed(() => page.value.path.startsWith("/docs/"));
const expanded = ref(false);
watch(() => page.value.path, () => { expanded.value = false; });
</script>

<template>
  <a class="skip" href="#content">Skip to content</a>
  <header class="header">
    <div class="wrap">
      <a class="brand" href="/"><img src="/favicon.svg" alt="" width="32" height="32">capnp-typescript</a>
      <nav aria-label="Primary">
        <a href="/docs/" :aria-current="inDocs ? 'true' : undefined">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path d="M12 6C9 4 6 3.8 2 4.5v15C6 18.8 9 19 12 21c3-2 6-2.2 10-1.5v-15C18 3.8 15 4 12 6v15"/>
          </svg>Docs
        </a>
        <a :href="npmPackage">
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M2 2h20v20H2zm4 4v12h6V9h3v9h3V6z" fill-rule="evenodd"/></svg>npm
        </a>
        <a :href="repository">
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 .7a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2.14c-3.2.69-3.88-1.36-3.88-1.36-.52-1.32-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.16.08 1.77 1.18 1.77 1.18 1.03 1.76 2.7 1.25 3.36.95.1-.74.4-1.25.73-1.54-2.55-.29-5.23-1.27-5.23-5.68 0-1.25.44-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .96-.31 3.16 1.17a10.9 10.9 0 0 1 5.75 0c2.19-1.48 3.16-1.17 3.16-1.17.62 1.58.23 2.75.11 3.04.73.8 1.18 1.83 1.18 3.08 0 4.42-2.69 5.38-5.25 5.67.41.35.78 1.06.78 2.14v3.16c0 .31.21.67.8.55A11.5 11.5 0 0 0 12 .7Z"/>
          </svg>GitHub
        </a>
      </nav>
    </div>
  </header>
  <div class="wrap body" :class="{ docs: inDocs }">
    <nav v-if="inDocs" class="sidebar" aria-label="Documentation" @keydown.esc="expanded = false">
      <p class="label">Documentation</p>
      <button type="button" :aria-expanded="expanded" aria-controls="doc-menu" @click="expanded = !expanded">
        Documentation <span aria-hidden="true">{{ expanded ? '−' : '+' }}</span>
      </button>
      <div id="doc-menu">
        <a v-for="(doc, index) in docs" :key="doc.path" :href="doc.path"
          :aria-current="page.path === doc.path ? 'page' : undefined" @click="expanded = false">
          <span>0{{ index + 1 }}</span>{{ doc.title }}
        </a>
      </div>
    </nav>
    <main id="content" :class="{ prose: page.path !== '/' }" tabindex="-1">
      <RouterView />
      <PageFooter v-if="inDocs" />
    </main>
    <TocRail v-if="inDocs" />
  </div>
  <footer class="footer">
    <div class="wrap">
      <a class="brand" href="/"><img src="/favicon.svg" alt="" width="25" height="25">capnp-typescript</a>
      <nav aria-label="Resources">
        <a href="/docs/">Docs</a>
        <a href="/llms.txt">llms.txt</a>
        <a :href="repository">GitHub</a>
        <a :href="npmPackage">npm</a>
        <a :href="repository + '/blob/main/LICENSE'">MIT license</a>
        <a href="https://capnproto.org">Cap'n Proto</a>
      </nav>
    </div>
  </footer>
</template>
