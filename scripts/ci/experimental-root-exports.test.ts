import { describe, expect, it } from "vitest";

import * as core from "../../packages/core/src/index.js";
import * as experimental from "../../packages/core/src/experimental-entry.js";
import { A2A_API_STABILITY_MANIFEST } from "../../packages/core/src/a2a.js";
import { MCP_HTTP_API_STABILITY_MANIFEST } from "../../packages/core/src/mcp-http.js";
import { MCP_SERVER_API_STABILITY_MANIFEST } from "../../packages/core/src/mcp-server.js";
import { MCP_SERVER_STDIO_API_STABILITY_MANIFEST } from "../../packages/core/src/mcp-server-stdio.js";
import { MCP_STDIO_API_STABILITY_MANIFEST } from "../../packages/core/src/mcp-stdio.js";
import * as sdk from "../../packages/sdk/src/index.js";

// Experimental symbols that were already on the package roots when this rule
// was introduced. Do not extend this list: publish new Experimental APIs from
// `@zhivex-ai/core/experimental`, `@zhivex-ai/sdk/experimental`, or a
// dedicated opt-in subpath.
const legacyRootExperimental = new Set<string>([
  "AdvancedToolRegistry",
  "ComputerUseExecutionError",
  "EgressDeniedError",
  "createAdvancedToolRegistry",
  "createEgressPolicy",
  "createHttpTool",
  "createToolPermissionPreset",
  "createToolTestFixture",
  "enforceEgressPolicy",
  "experimentalDecisionHelpers",
  "experimentalRawProviderOptions",
  "googleCodeExecutionTool",
  "googleComputerUseTool",
  "googleFileSearchTool",
  "googleMapsTool",
  "googleSearchTool",
  "googleUrlContextTool",
  "inspectToolRegistry",
  "recordToolTestFixture",
  "runComputerUse",
  "runToolTestFixture",
  "testToolDefinition",
  "testToolRegistry",
]);

// Runtime symbols owned by the SDK root that the Core manifest does not classify.
const sdkOwnedRootExports = new Set<string>(["listDefaultModelCatalogFragments"]);

const optInManifests: ReadonlyArray<Readonly<Record<string, string>>> = [
  A2A_API_STABILITY_MANIFEST,
  MCP_HTTP_API_STABILITY_MANIFEST,
  MCP_SERVER_API_STABILITY_MANIFEST,
  MCP_SERVER_STDIO_API_STABILITY_MANIFEST,
  MCP_STDIO_API_STABILITY_MANIFEST
];

const isExperimental = (symbol: string): boolean =>
  core.getApiStability(symbol)?.stability === "experimental" ||
  optInManifests.some((manifest) => Object.hasOwn(manifest, symbol) && manifest[symbol] === "experimental");

const newRootExperimental = (symbols: Iterable<string>, classify: (symbol: string) => boolean = isExperimental) =>
  [...symbols].filter((symbol) => classify(symbol) && !legacyRootExperimental.has(symbol)).sort();

const guidance = "Export new Experimental APIs from the /experimental subpath or a dedicated opt-in subpath.";

describe("experimental exports on package roots", () => {
  it.each([
    ["@zhivex-ai/core", core],
    ["@zhivex-ai/sdk", sdk]
  ] as const)("adds no new Experimental runtime exports to %s", (_name, surface) => {
    expect(newRootExperimental(Object.keys(surface)), guidance).toEqual([]);
  });

  it("classifies every SDK root export so none bypasses the rule", () => {
    const unclassified = Object.keys(sdk).filter((symbol) => !core.getApiStability(symbol) && !sdkOwnedRootExports.has(symbol));
    expect(unclassified).toEqual([]);
  });

  it("keeps the experimental subpath limited to Experimental symbols", () => {
    for (const symbol of Object.keys(experimental)) {
      expect(core.getApiStability(symbol)?.stability, symbol).toBe("experimental");
    }
  });

  it("reports Experimental symbols outside the legacy list", () => {
    expect(newRootExperimental(["createEgressPolicy", "createNewThing"], () => true)).toEqual(["createNewThing"]);
    expect(newRootExperimental(["createMcpStdioClient", "generateText"])).toEqual(["createMcpStdioClient"]);
  });
});
