import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

function readAppMeta() {
  let version = "1.6.4";
  let versionCode = 11;
  try {
    const pkgRaw = fs.readFileSync(path.resolve(import.meta.dirname, "package.json"), "utf-8");
    const pkg = JSON.parse(pkgRaw) as { version?: string };
    if (pkg.version) version = pkg.version;
  } catch {
    // Keep fallback version
  }
  try {
    const gradleRaw = fs.readFileSync(path.resolve(import.meta.dirname, "android/app/build.gradle"), "utf-8");
    const codeMatch = gradleRaw.match(/versionCode\s+(\d+)/);
    if (codeMatch) versionCode = Number(codeMatch[1]);
    const nameMatch = gradleRaw.match(/versionName\s+"([^"]+)"/);
    if (nameMatch) version = nameMatch[1];
  } catch {
    // Keep fallback versionCode
  }
  return { version, versionCode };
}

const appMeta = readAppMeta();

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(appMeta.version),
    __APP_VERSION_CODE__: JSON.stringify(appMeta.versionCode),
  },
  server: {
    port: 5173,
    host: "127.0.0.1",
    proxy: {
      "/notes": "http://127.0.0.1:8000",
      "/knowledge": "http://127.0.0.1:8000",
    },
  },
});
