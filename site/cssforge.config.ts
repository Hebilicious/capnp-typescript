import { defineConfig } from "@hebilicious/cssforge";

export default defineConfig({
  colors: {
    palette: { value: {} },
    theme: {
      value: {
        dark: {
          value: {
            site: {
              value: {
                background: "#060a14",
                surface: "#0b1222",
                panel: "#101a30",
                line: "#253654",
                ink: "#f1f6ff",
                text: "#c5d4eb",
                muted: "#94a9c9",
                accent: "#60a5fa",
                link: "#83beff",
                cobalt: "#3b82f6",
                signal: "#38e8ff",
                orange: "#ff8a3d",
                amber: "#ffad66",
                success: "#34d399",
              },
              settings: { variantNameOnly: true },
            },
          },
        },
      },
    },
  },
});
