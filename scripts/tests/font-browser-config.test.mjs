import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { stringify } from "yaml";
import {
  assertFontBrowserContract, fontEngines, parseFontWorkflow,
} from "../lib/font-browser-contract.mjs";

const root = new URL("../../", import.meta.url);
const [config, helper, packageSource, workflow] = await Promise.all([
  readFile(new URL("scripts/fonts.playwright.config.mjs", root), "utf8"),
  readFile(new URL("scripts/lib/playwright-chromium.mjs", root), "utf8"),
  readFile(new URL("package.json", root), "utf8"),
  readFile(new URL(".github/workflows/font-browser.yml", root), "utf8"),
]);
const baseline = { config, helper, scripts: JSON.parse(packageSource).scripts, workflow };

function replace(source, before, after) {
  assert.ok(source.includes(before), `Mutation anchor missing: ${before}`);
  assert.notEqual(before, after, "Mutation must actually change the source");
  return source.replace(before, after);
}

function rejects(mutate, message) {
  const changed = structuredClone(baseline);
  mutate(changed);
  assert.throws(() => assertFontBrowserContract(changed), {
    name: "AssertionError", message,
  });
}

function workflowMutation(value, mutate) {
  const ci = parseFontWorkflow(value.workflow);
  mutate(ci);
  value.workflow = stringify(ci);
}

test("real font config, npm commands and CI retain all three engine connections", () => {
  assertFontBrowserContract(baseline);
});

test("YAML comments, quoting and block command formatting do not cause false failures", () => {
  const changed = structuredClone(baseline);
  const ci = parseFontWorkflow(workflow);
  ci.jobs.fonts.strategy.matrix.engine.reverse();
  for (const step of ci.jobs.fonts.steps.filter((item) => item.run)) {
    step.run += "\n";
  }
  changed.workflow = "# chromium firefox webkit are not matrix entries\n" +
    stringify(ci, { defaultStringType: "QUOTE_DOUBLE" });
  assertFontBrowserContract(changed);
});

for (const [index, engine] of fontEngines.entries()) {
  const other = fontEngines[(index + 1) % fontEngines.length];
  const engineKey = `PLAYWRIGHT_${engine.toUpperCase()}_EXECUTABLE_PATH`;
  const otherKey = `PLAYWRIGHT_${other.toUpperCase()}_EXECUTABLE_PATH`;

  test(`${engine}: detects deleted Playwright project`, () => {
    rejects((value) => {
      // Keep valid JavaScript and the other projects intact.
      value.config = replace(value.config, '  ],\n  webServer:',
        `  ].filter(project => project.name !== "${engine}"),\n  webServer:`);
    }, /exactly three font projects/);
  });

  test(`${engine}: detects duplicate project replacing another engine`, () => {
    rejects((value) => {
      value.config = replace(value.config, `name: "${engine}"`, `name: "${other}"`);
    }, /exactly three font projects/);
  });

  test(`${engine}: detects another browser behind the right project name`, () => {
    rejects((value) => {
      value.config = replace(value.config, `browserName: "${engine}"`, `browserName: "${other}"`);
    }, new RegExp(`${engine} browserName`));
  });

  test(`${engine}: detects cross-wired executable environment variable`, () => {
    rejects((value) => {
      const field = engine === "chromium" ? "helper" : "config";
      value[field] = replace(value[field], engineKey, otherKey);
    }, /executable override must remain engine-specific/);
  });

  test(`${engine}: detects missing executable override`, () => {
    rejects((value) => {
      if (engine === "chromium") {
        value.config = replace(value.config, "chromiumExecutable()", "undefined");
      } else {
        value.config = replace(value.config, `process.env.${engineKey}`, "undefined");
      }
    }, /executable override must remain engine-specific/);
  });

  test(`${engine}: detects hardcoded wrong executable`, () => {
    rejects((value) => {
      value.config = replace(value.config,
        engine === "chromium" ? "chromiumExecutable()" : `process.env.${engineKey}`,
        `"/wrong/${other}"`);
    }, /executable override must remain engine-specific/);
  });

  for (const action of ["browser", "install"]) {
    const key = `test:fonts:${action}:${engine}`;
    test(`${engine}: detects missing ${action} command`, () => {
      rejects((value) => { delete value.scripts[key]; }, new RegExp(`${engine}: package`));
    });
    test(`${engine}: detects ${action} command selecting ${other}`, () => {
      rejects((value) => {
        value.scripts[key] = action === "browser"
          ? `npm run test:fonts:browser -- --project=${other}`
          : `playwright install ${other}`;
      }, new RegExp(`${engine}: package`));
    });
    test(`${engine}: detects successful no-op ${action} command`, () => {
      rejects((value) => { value.scripts[key] = "echo passed"; }, new RegExp(`${engine}: package`));
    });
  }

  test(`${engine}: detects missing CI matrix engine even when mentioned in comments`, () => {
    rejects((value) => {
      workflowMutation(value, (ci) => {
        ci.jobs.fonts.strategy.matrix.engine =
          ci.jobs.fonts.strategy.matrix.engine.filter((item) => item !== engine);
      });
      value.workflow += `\n# engine: ${engine}\n`;
    }, /font CI matrix/);
  });

  test(`${engine}: detects a CI matrix exclusion`, () => {
    rejects((value) => {
      workflowMutation(value, (ci) => {
        ci.jobs.fonts.strategy.matrix.exclude = [{ engine }];
      });
    }, /font CI matrix/);
  });
}

test("detects shared executable inherited by every project", () => {
  rejects((value) => {
    value.config = replace(value.config, '    headless: true,',
      '    headless: true,\n    launchOptions: { executablePath: chromiumExecutable() },');
  }, /shared executable/);
});

test("detects generic font command pointing at another configuration", () => {
  rejects((value) => {
    value.scripts["test:fonts:browser"] = "playwright test --config playwright.aicc.config.ts";
  }, /font-specific configuration/);
});

test("detects font suite replacement", () => {
  rejects((value) => {
    value.config = replace(value.config,
      '"font-browser.spec.mjs", "font-layout.spec.mjs"', '"font-browser.spec.mjs"');
  }, /font test selection/);
});

for (const action of ["install", "browser"]) {
  for (const fault of ["hardcoded chromium", "deleted", "ignored failure", "conditional skip"]) {
    test(`CI ${action}: detects ${fault}`, () => {
      rejects((value) => {
        workflowMutation(value, (ci) => {
          const steps = ci.jobs.fonts.steps;
          const index = steps.findIndex((step) => step.run?.startsWith(`npm run test:fonts:${action}:`));
          assert.ok(index >= 0);
          const step = steps[index];
          if (fault === "deleted") steps.splice(index, 1);
          else if (fault === "hardcoded chromium") step.run = step.run.replace("${{ matrix.engine }}", "chromium");
          else if (fault === "ignored failure") step["continue-on-error"] = true;
          else step.if = "matrix.engine == 'chromium'";
        });
      }, /font CI must run exactly once|unexpected continue-on-error|unexpected if/);
    });
  }
}

test("detects reversed CI install and execution", () => {
  rejects((value) => {
    workflowMutation(value, (ci) => { ci.jobs.fonts.steps.reverse(); });
  }, /install the selected engine before testing/);
});

test("detects deleted fonts CI job", () => {
  rejects((value) => {
    workflowMutation(value, (ci) => { delete ci.jobs.fonts; });
  }, /font CI job must exist/);
});

test("detects deleted independent configuration CI gate", () => {
  rejects((value) => {
    workflowMutation(value, (ci) => { delete ci.jobs.configuration; });
  }, /independent font configuration CI job/);
});
