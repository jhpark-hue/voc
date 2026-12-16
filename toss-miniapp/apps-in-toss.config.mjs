import { defineConfig } from "@apps-in-toss/web-framework/config";
import { id } from "./target.mjs";
export default defineConfig({
  appName: id,
  permissions: [],
  webBundleDir: "dist",
});
