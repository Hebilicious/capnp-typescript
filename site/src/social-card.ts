import { readFileSync } from "node:fs";
import type { CardInput } from "vaporpress/vite";

const stack = readFileSync(new URL("../public/stack.svg", import.meta.url), "utf8");
const icon = readFileSync(new URL("../public/favicon.svg", import.meta.url), "utf8");

function wrapLines(text: string, width: number): string[] {
  const rows: string[] = [];
  for (const word of text.split(/\s+/u)) {
    const last = rows.at(-1);
    if (last !== undefined && last.length + word.length < width) rows[rows.length - 1] = last + " " + word;
    else rows.push(word);
  }
  return rows;
}

function renderLines(rows: readonly string[], y: number, step: number): string {
  return rows.map((line, i) => {
    const escaped = line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    return `<text x="66" y="${y + i * step}">${escaped}</text>`;
  }).join("");
}

export function socialCard({ page }: CardInput): string {
  const home = page.path === "/";
  const titleRows = home ? [] : wrapLines(page.title, 17);
  const descRows = home
    ? wrapLines("Zero-dependency serialization, schema compiler and Level 1–4 RPC.", 34)
    : wrapLines(page.description ?? "", 34);
  const descY = home ? 421 : 215 + titleRows.length * 70 + 23;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
    <defs>
      <radialGradient id="sky"><stop stop-color="#10306b"/><stop offset="1" stop-color="#060a14"/></radialGradient>
      <linearGradient id="blue"><stop stop-color="#60a5fa"/><stop offset="1" stop-color="#38e8ff"/></linearGradient>
    </defs>
    <rect width="1200" height="630" fill="#060a14"/>
    <ellipse cx="913" cy="304" rx="695" ry="540" fill="url(#sky)"/>
    <g transform="translate(65 61)">${icon.replace("<svg ", '<svg width="42" height="42" ')}</g>
    <text x="124" y="91" font-family="JetBrains Mono" font-weight="600" font-size="24" fill="#c5d4eb">capnp-typescript${home ? "" : " / DOCS"}</text>
    <g transform="translate(600 82) scale(.745)">${stack}</g>
    <g font-family="Space Grotesk" font-weight="700" fill="#f1f6ff" letter-spacing="-3">
      ${home ? `<text x="62" y="251" font-size="90">Cap’n Proto</text><text x="62" y="343" font-size="83">for <tspan fill="url(#blue)">TypeScript</tspan></text>`
      : `<g font-size="65">${renderLines(titleRows, 215, 70)}</g>`}
    </g>
    <g font-family="Space Grotesk" font-size="${home ? 30 : 25}" fill="#c5d4eb">
      ${renderLines(descRows, descY, home ? 43 : 34)}
    </g>
    <path stroke="#2b4366" d="M66 562h1068"/><path stroke="#38e8ff" stroke-width="4" d="M66 562h64"/>
    <path stroke="#ff8a3d" stroke-width="4" d="M1106 562h28"/>
  </svg>`;
}
