import { describe, expect, it, vi } from "vitest";

import { createMcpDestinationPolicy, createMcpHttpClient, type McpDestinationPolicyOptions } from "../src/mcp-http.js";

const allows = (url: string, options?: McpDestinationPolicyOptions) =>
  createMcpDestinationPolicy(options)(new URL(url), "server");

describe("createMcpDestinationPolicy", () => {
  it.each(["https://mcp.example.com/mcp", "https://8.8.8.8/", "https://[2606:4700::1111]/", "https://api-v2.example.com/"])(
    "allows %s", async (url) => expect(await allows(url)).toBe(true));

  it.each([
    "http://mcp.example.com/", "https://user:pass@mcp.example.com/", "https://localhost/", "https://localhost../",
    "https://127.0.0.1/", "https://2130706433/", "https://10.0.0.1/", "https://169.254.169.254/", "https://192.168.1.1/",
    "https://[::1]/", "https://[fd00::1]/", "https://[fe80::1]/", "https://[::ffff:10.0.0.1]/", "https://[::ffff:0:a00:1]/",
    "https://[2001:db8::1]/", "https://metadata.google.internal/", "https://printer.local/", "https://intranet/",
    "https://10-0-0-1.nip.io/"
  ])("blocks %s", async (url) => expect(await allows(url)).toBe(false));

  it("applies allowlists and explicit exceptions", async () => {
    expect(await allows("https://mcp.example.com/", { allowedHosts: ["MCP.example.com"] })).toBe(true);
    expect(await allows("https://other.com/", { allowedHosts: ["mcp.example.com"] })).toBe(false);
    expect(await allows("https://other.com/", { allowedHosts: [] })).toBe(false);
    expect(await allows("https://a.example.com/", { allowedHostSuffixes: [".example.com"] })).toBe(true);
    expect(await allows("https://badexample.com/", { allowedHostSuffixes: ["example.com"] })).toBe(false);
    expect(await allows("https://localhost:8443/", { allowLoopback: true })).toBe(true);
    expect(await allows("https://10.0.0.1/", { allowLoopback: true })).toBe(false);
    expect(await allows("https://mcp.corp/", { allowedPrivateHosts: ["mcp.corp"] })).toBe(true);
    expect(await allows("https://mcp.example.com/", { policy: (_url, purpose) => purpose !== "server" })).toBe(false);
    expect(() => createMcpDestinationPolicy({ allowedHosts: ["https://example.com"] })).toThrow(/allowedHosts/);
  });

  it("checks resolved addresses and fails closed", async () => {
    const url = "https://mcp.example.com/";
    expect(await allows(url, { resolveHost: async () => ["93.184.216.34", "2606:4700::1111"] })).toBe(true);
    expect(await allows(url, { resolveHost: () => ["93.184.216.34", "10.0.0.5"] })).toBe(false);
    expect(await allows(url, { resolveHost: () => ["::ffff:127.0.0.1"] })).toBe(false);
    expect(await allows(url, { resolveHost: () => ["not-an-ip"] })).toBe(false);
    expect(await allows(url, { resolveHost: () => [] })).toBe(false);
    expect(await allows(url, { resolveHost: () => { throw new Error("dns"); } })).toBe(false);
  });

  it("stops the MCP client before fetching", async () => {
    const fetcher = vi.fn();
    const client = createMcpHttpClient({ url: "https://10.0.0.1/mcp", fetch: fetcher as never, destinationPolicy: createMcpDestinationPolicy() });
    await expect(client.initialize()).rejects.toMatchObject({ code: "DESTINATION_REJECTED" });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
