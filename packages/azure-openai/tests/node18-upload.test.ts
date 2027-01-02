import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createAzureOpenAI } from "../src/index.js";

// Hide the global File from adapter code, as on Node 18. Newer Node versions read
// that global inside FormData itself, so it is restored only for that call.
const original = Object.getOwnPropertyDescriptor(globalThis, "File")!;
beforeEach(() => {
  const set = FormData.prototype.set;
  vi.spyOn(FormData.prototype, "set").mockImplementation(function (this: FormData, ...args: Parameters<FormData["set"]>) {
    Object.defineProperty(globalThis, "File", original);
    try { return set.apply(this, args); } finally { Reflect.deleteProperty(globalThis, "File"); }
  });
  Reflect.deleteProperty(globalThis, "File");
  expect("File" in globalThis).toBe(false);
});
afterEach(() => {
  Object.defineProperty(globalThis, "File", original);
  vi.restoreAllMocks();
});

it.each([["sample.bin", "sample.bin"], [undefined, "audio"]])("uploads multipart data without a global File (filename %s)", async (filename, expected) => {
  const mediaType = "audio/wav";
  const bytes = Uint8Array.from([9, 1, 2, 8]).subarray(1, 3);
  const uploads: Array<{ name: string; type: string; bytes: number[] }> = [];
  const fetch = (async (_url: unknown, init?: RequestInit) => {
    const file = (init!.body as FormData).get("file") as Blob & { name: string };
    uploads.push({ name: file.name, type: file.type, bytes: [...new Uint8Array(await file.arrayBuffer())] });
    return Response.json({ text: "ok" });
  }) as typeof globalThis.fetch;
  const inputs = [bytes];
  for (const data of inputs) {
    await createAzureOpenAI({ apiKey: "test", endpoint: "https://example.openai.azure.com", fetch }).transcriptionModel!("gpt-4o-mini-transcribe").transcribe({ audio: { data, mediaType, filename } });
  }
  expect(uploads).toEqual(inputs.map(() => ({ name: expected, type: mediaType, bytes: [1, 2] })));
});
