import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base 用相对路径：同一份产物既能挂在域名根下，也能挂在 GitHub Pages 的子路径下
export default defineConfig({
  base: "./",
  plugins: [react()],
  build: {
    outDir: "dist",
    assetsInlineLimit: 0,
  },
});
