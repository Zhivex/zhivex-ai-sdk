// Covers APIs that Node.js 18.18 does not expose globally: crypto, File, and WebSocket.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { createAzureOpenAI } from "@zhivex-ai/azure-openai";
import { createMcpOAuthProvider } from "@zhivex-ai/core/mcp-http";
import { openWebSocketConnection } from "@zhivex-ai/core/provider";
import { createDeepSeek } from "@zhivex-ai/deepseek";
import { createGemini } from "@zhivex-ai/gemini";
import { createOpenAI } from "@zhivex-ai/openai";
import { createQwen } from "@zhivex-ai/qwen";
import { createXAI, XAI_SPEECH_TO_TEXT_MODEL } from "@zhivex-ai/xai";

const deadline = setTimeout(() => { console.error("Node 18 compatibility smoke timed out."); process.exit(1); }, 20_000);

// MCP OAuth PKCE.
{
  const resource = "https://mcp.test/mcp";
  const issuer = "https://auth.test";
  const redirectUri = "http://127.0.0.1:8080/callback";
  let stored;
  let verifier;
  const auth = createMcpOAuthProvider({
    resource, issuer, redirectUri, clientId: "client",
    destinationPolicy: () => true,
    tokenStore: { load: async () => stored, save: async (tokens) => { stored = tokens; }, clear: async () => { stored = undefined; } },
    fetch: async (url, init) => {
      if (String(url).includes("oauth-protected-resource")) return Response.json({ resource, authorization_servers: [issuer] });
      if (String(url).includes("oauth-authorization-server")) {
        return Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, code_challenge_methods_supported: ["S256"] });
      }
      verifier = new URLSearchParams(init.body).get("code_verifier");
      return Response.json({ access_token: "synthetic", token_type: "Bearer" });
    }
  });
  const started = await auth.beginAuthorization();
  await auth.completeAuthorization(`${redirectUri}?code=code&state=${started.state}`);
  assert.equal(verifier.length, 43);
  assert.equal(new URL(started.authorizationUrl).searchParams.get("code_challenge"), createHash("sha256").update(verifier).digest("base64url"));
  assert.equal(await auth.getAccessToken({ resource, abortSignal: new AbortController().signal }), "synthetic");
}

// Multipart uploads.
{
  const data = new Uint8Array([1, 2, 3]);
  const audio = { data, mediaType: "audio/wav", filename: "clip.wav" };
  const file = { data, mediaType: "image/png", filename: "image.png" };
  const cases = [
    ["openai", audio, (fetch) => createOpenAI({ apiKey: "synthetic", fetch }).transcriptionModel("gpt-4o-mini-transcribe").transcribe({ audio })],
    ["azure-openai", audio, (fetch) => createAzureOpenAI({ apiKey: "synthetic", endpoint: "https://example.openai.azure.com", fetch }).transcriptionModel("gpt-4o-mini-transcribe").transcribe({ audio })],
    ["xai", audio, (fetch) => createXAI({ apiKey: "synthetic", fetch }).transcriptionModel(XAI_SPEECH_TO_TEXT_MODEL).transcribe({ audio })],
    ["deepseek", file, (fetch) => createDeepSeek({ apiKey: "synthetic", fetch }).files.upload(file)],
    ["qwen", file, (fetch) => createQwen({ apiKey: "synthetic", fetch }).files.upload(file)]
  ];
  for (const [name, expected, run] of cases) {
    let uploaded;
    await run(async (_url, init) => {
      uploaded = init.body.get("file");
      return Response.json({ text: "ok", id: "file-api-1", bytes: 3, filename: expected.filename });
    });
    assert.ok(uploaded, `${name} sent no file`);
    assert.equal(uploaded.name, expected.filename, name);
    assert.equal(uploaded.type, expected.mediaType, name);
    assert.deepEqual(new Uint8Array(await uploaded.arrayBuffer()), data, name);
  }
}

// WebSocket without custom headers, against a minimal RFC 6455 server.
{
  const frame = (opcode, payload) => Buffer.concat([Buffer.from([0x80 | opcode, payload.length]), payload]);
  const sockets = new Set();
  const server = createServer();
  server.on("upgrade", (request, socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    const accept = createHash("sha1").update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    let replied = false;
    socket.on("data", (chunk) => {
      if ((chunk[0] & 0x0f) === 0x8) {
        socket.end(frame(0x8, Buffer.from([0x03, 0xe8])));
        return;
      }
      if (replied) return;
      replied = true;
      const reply = request.url.startsWith("/duplex") ? { event_type: "interaction.created", id: "synthetic" } : { setupComplete: {} };
      // Gemini Live delivers JSON in binary frames.
      socket.write(frame(0x2, Buffer.from(JSON.stringify(reply))));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `ws://127.0.0.1:${server.address().port}`;
  try {
    const connection = await openWebSocketConnection(`${base}/live`, {}, { timeoutMs: 5000 });
    await connection.sendJson({ setup: {} });
    assert.deepEqual(await connection.recvJson(), { setupComplete: {} });
    await connection.close();

    for (const [model, route] of [["gemini-3.1-flash-live-preview", "live"], ["gemini-live-duplex-1", "duplex"]]) {
      const gemini = createGemini({ apiKey: "synthetic", realtimeURL: `${base}/${route}`, allowUnsafeEndpoints: true });
      const session = await gemini.realtimeModel(model).connect({}, { timeoutMs: 5000 });
      await session.close();
    }
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  }
}

clearTimeout(deadline);
console.log("INSTALLED_NODE18_COMPAT_OK");
