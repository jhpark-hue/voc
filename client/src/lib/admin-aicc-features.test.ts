import assert from "node:assert/strict";
import test from "node:test";
import { REQUIRED_AICC_SETTINGS } from "@shared/aicc-settings";
import { ADMIN_AICC_FEATURES } from "./admin-aicc-features";

test("admin feature guidance matches every required server setting", () => {
  assert.deepEqual(
    ADMIN_AICC_FEATURES.map(({ key, description }) => ({
      featureName: key,
      description,
    })),
    REQUIRED_AICC_SETTINGS.map(({ featureName, description }) => ({
      featureName,
      description,
    })),
  );
});