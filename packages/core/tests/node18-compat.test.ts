import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocketServer } from "ws";

import { createMcpOAuthProvider, type McpOAuthTokens } from "../src/mcp-http.js";
import { openWebSocketConnection } from "../src/realtime.js";
import { openFallbackWebSocketConnection as browserFallback } from "../src/realtime-browser.js";
import { getWebCrypto as getPortableWebCrypto } from "../src/secure-id.js";

const saved = new Map<string, PropertyDescriptor | undefined>();
const removeGlobal = (name: string) => {
  saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Reflect.deleteProperty(globalThis, name);
  expect(name in globalThis).toBe(false);
};

afterEach(() => {
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
  }
  saved.clear();
  vi.doUnmock("#secure-id");
  vi.resetModules();
});

const authorize = async (create: typeof createMcpOAuthProvider) => {
  let stored: McpOAuthTokens | undefined;
  let verifier = "";
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
  const fetcher = (async (url, init) => {
    if (String(url).includes("oauth-protected-resource")) return json({ resource: "https://mcp.test/mcp", authorization_servers: ["https://auth.test"] });
    if (String(url).includes("oauth-authorization-server")) return json({ issuer: "https://auth.test", authorization_endpoint: "https://auth.test/authorize", token_endpoint: "https://auth.test/token", code_challenge_methods_supported: ["S256"] });
    verifier = new URLSearchParams(String(init?.body)).get("code_verifier") ?? "";
    return json({ access_token: "access", token_type: "Bearer" });
  }) as typeof fetch;
  const provider = create({
    resource: "https://mcp.test/mcp", issuer: "https://auth.test", clientId: "client",
    redirectUri: "http://127.0.0.1:8080/callback", destinationPolicy: () => true, fetch: fetcher,
    tokenStore: { load: async () => stored, save: async (tokens) => { stored = tokens; }, clear: async () => { stored = undefined; } }
  });
  const started = await provider.beginAuthorization();
  await provider.completeAuthorization(`http://127.0.0.1:8080/callback?code=code&state=${started.state}`);
  expect(stored?.accessToken).toBe("access");
  expect(verifier).toHaveLength(43);
  expect(started.state).toHaveLength(43);
  expect(started.state).not.toBe(verifier);
  expect(new URL(started.authorizationUrl).searchParams.get("code_challenge"))
    .toBe(createHash("sha256").update(verifier).digest("base64url"));
};

describe("MCP OAuth Web Crypto resolution", () => {
  it("completes S256 PKCE without global Web Crypto", async () => {
    removeGlobal("crypto");
    await authorize(createMcpOAuthProvider);
  });

  it("uses global Web Crypto on portable runtimes and fails without it", async () => {
    vi.resetModules();
    vi.doMock("#secure-id", () => import("../src/secure-id.js"));
    const portable = await import("../src/mcp-oauth.js");
    await authorize(portable.createMcpOAuthProvider);
    expect(getPortableWebCrypto()).toBe(globalThis.crypto);
    removeGlobal("crypto");
    expect(() => getPortableWebCrypto()).toThrow("Web Crypto");
  });
});

describe("WebSocket connections without headers or a global WebSocket", () => {
  it("falls back to ws and decodes JSON from text and binary frames", async () => {
    removeGlobal("WebSocket");
    const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await new Promise<void>((resolve) => server.once("listening", resolve));
    server.on("connection", (socket, request) => {
      socket.on("message", (data) => {
        socket.send(JSON.stringify({ url: request.url, received: JSON.parse(data.toString()) }));
        socket.send(Buffer.from(JSON.stringify({ setupComplete: {} })), { binary: true });
      });
    });
    try {
      const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/live?key=synthetic`;
      const connection = await openWebSocketConnection(url, {}, { timeoutMs: 5000 });
      expect(connection.recvFrame).toBeUndefined();
      await connection.sendJson({ setup: {} });
      expect(await connection.recvJson()).toEqual({ url: "/live?key=synthetic", received: { setup: {} } });
      expect(await connection.recvJson()).toEqual({ setupComplete: {} });
      const pending = connection.recvJson();
      await connection.close();
      expect(await pending).toBeUndefined();
    } finally {
      for (const client of server.clients) client.terminate();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("validates limits before opening the fallback transport", async () => {
    removeGlobal("WebSocket");
    await expect(openWebSocketConnection("ws://127.0.0.1:1", {}, { timeoutMs: 0 }))
      .rejects.toMatchObject({ name: "ConfigurationError" });
  });

  it("keeps the configuration error on runtimes without a fallback", async () => {
    await expect(browserFallback("wss://example.test", {})).rejects.toThrow("No global WebSocket implementation is available.");
  });
});
