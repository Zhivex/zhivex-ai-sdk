import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createA2aId } from "../src/a2a-protocol.js";
import { createMcpHttpServer, createMcpServer } from "../src/mcp-server.js";

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";

describe("ID generation without global Web Crypto (Node 18)", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  beforeEach(() => {
    Reflect.deleteProperty(globalThis, "crypto");
    expect("crypto" in globalThis).toBe(false);
  });
  afterEach(() => {
    if (original) Object.defineProperty(globalThis, "crypto", original);
    vi.doUnmock("#secure-id");
    vi.resetModules();
  });

  it("assigns a default MCP HTTP session ID", async () => {
    const http = createMcpHttpServer(createMcpServer());
    try {
      const response = await http.fetch(new Request("https://mcp.test/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "id", version: "1" } }
        })
      }));
      expect(response.status).toBe(200);
      expect(response.headers.get("mcp-session-id")).toMatch(new RegExp(`^${uuid}$`));
    } finally {
      await http.close();
    }
  });

  it("creates prefixed A2A IDs", () => {
    const id = createA2aId("task");
    expect(id).toMatch(new RegExp(`^task_${uuid}$`));
    expect(createA2aId("task")).not.toBe(id);
  });

  it("keeps the A2A protocol error when the portable runtime has no Web Crypto", async () => {
    vi.resetModules();
    vi.doMock("#secure-id", () => import("../src/secure-id.js"));
    const portable = await import("../src/a2a-protocol.js");
    expect(() => portable.createA2aId("task")).toThrow(portable.A2aProtocolError);
    expect(() => portable.createA2aId("task")).toThrow("Secure IDs require Web Crypto randomUUID.");
  });
});
