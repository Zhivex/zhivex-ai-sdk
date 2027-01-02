import { readFile } from "node:fs/promises";
import path from "node:path";

import { describe, expect, it } from "vitest";

import * as coreAgents from "@zhivex-ai/core/agents";
import * as coreControlPlane from "@zhivex-ai/core/control-plane";
import * as coreGeneration from "@zhivex-ai/core/generation";
import * as coreOps from "@zhivex-ai/core/ops";
import * as coreRealtime from "@zhivex-ai/core/realtime";

import * as agents from "../src/agents.js";
import * as controlPlane from "../src/control-plane.js";
import * as generation from "../src/generation.js";
import * as sdk from "../src/index.js";
import * as ops from "../src/ops.js";
import * as realtime from "../src/realtime.js";
import * as runtime from "../src/runtime.js";

type Surface = Record<string, unknown>;

const entrypoints: Array<[string, Surface, Surface, string]> = [
  ["agents", agents, coreAgents, "runAgent"],
  ["control-plane", controlPlane, coreControlPlane, "createAgentControlPlane"],
  ["generation", generation, coreGeneration, "generateText"],
  ["ops", ops, coreOps, "createInMemoryAgentRunStore"],
  ["realtime", realtime, coreRealtime, "streamLiveAgent"]
];

describe("focused SDK entrypoints", () => {
  it.each(entrypoints)("@zhivex-ai/sdk/%s mirrors the Core subpath", async (name, surface, coreSurface, sample) => {
    const manifest = JSON.parse(await readFile(path.resolve(import.meta.dirname, "../package.json"), "utf8")) as {
      exports: Record<string, unknown>;
    };
    expect(manifest.exports[`./${name}`]).toEqual({ types: `./dist/${name}.d.ts`, import: `./dist/${name}.js` });

    expect(surface[sample]).toBeTypeOf("function");
    expect(surface[sample]).toBe((sdk as Surface)[sample]);
    expect(Object.keys(surface).sort()).toEqual(Object.keys(coreSurface).sort());
    for (const [symbol, value] of Object.entries(surface)) {
      expect(value, symbol).toBe(coreSurface[symbol]);
      expect(["stable", "beta"], symbol).toContain(sdk.getApiStability(symbol)?.stability);
    }
  });

  it("keeps @zhivex-ai/sdk/runtime equivalent to @zhivex-ai/sdk/generation", () => {
    expect({ ...runtime }).toEqual({ ...generation });
  });
});
