import { defineConfig, loadEnv, searchForWorkspaceRoot } from "vite"
import { fileURLToPath } from "node:url"
import postcss from "./postcss.config.ts"
import react from "@vitejs/plugin-react"
import { visualizer } from "rollup-plugin-visualizer"

const localPath = (relative:string) =>
  fileURLToPath(new URL(relative, import.meta.url))

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    {
      name: "push-notification-worker",
      configureServer(server) {
        server.middlewares.use((request, _, next) => {
          if (request.url?.split("?")[0] === "/service-workers/push-notifications.js") {
            request.url = "/workers/push-notifications.ts";
          }
          next();
        });
      },
    },
    visualizer({
      template: "treemap",
      gzipSize: true,
      filename: "bundleinspector.html"
    })
  ],
  envPrefix: [],
  define: {
    "import.meta.env.VITE_API_BASE": JSON.stringify(
      loadEnv(mode, localPath("."), "VITE_API_BASE").VITE_API_BASE || ""
    )
  },
  worker: { format: "es" },
  server: {
    port: 3000,
    host: "localhost",
    fs: {
      allow: [
        searchForWorkspaceRoot(localPath(".")),
        localPath("../packages/contracts"),
        localPath("../server/contracts"),
        localPath("../docs/help")
      ]
    }
  },
  css: { postcss },
  resolve: {
    alias: {
      "@": localPath("./src"),
      "@coregenie/contracts": localPath("../packages/contracts/src"),
      "@help-docs": localPath("../docs/help")
    },
    dedupe: ["zod"]
  },
  build: {
    rolldownOptions: {
      input: {index:localPath("./index.html"),"push-notifications":localPath("./workers/push-notifications.ts")},
      external: [/@phosphor-icons\/react\/dist\/ssr/],
      output: {
        // The Node server serves the generated HTML and these stable entry assets.
        entryFileNames: (chunk) => chunk.name === "push-notifications" ? "service-workers/push-notifications.js" : "index.js",
        assetFileNames: "[name][extname]"
      }
    }
  }
}))
