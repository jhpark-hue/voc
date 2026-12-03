import express from "express";
import type { Express } from "express";

// Install before the bulk-upload parser: compressed bodies are limited after
// inflation, and the global parser must not consume AICC JSON first.
export function installRequestBodyParsers(app: Express) {
  app.use("/api/aicc", express.json({ limit: "100kb" }));
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ extended: false, limit: "50mb" }));
}
