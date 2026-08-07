import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

test("compiled CLI rejects missing Sanity configuration", () => {
  const result = spawnSync(process.execPath, ["dist/index.js"], {
    encoding: "utf8",
    env: {
      ...process.env,
      SANITY_PROJECT_ID: "",
      SANITY_DATASET: "",
      SANITY_API_VERSION: "",
      SANITY_API_TOKEN: "",
    },
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing required Sanity env vars/);
});
