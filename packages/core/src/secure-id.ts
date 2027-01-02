export const createSecureId = (prefix: string): string => {
  if (typeof globalThis.crypto?.randomUUID !== "function") {
    throw new Error("Secure IDs require a runtime with the Web Crypto randomUUID API.");
  }
  return `${prefix}_${globalThis.crypto.randomUUID()}`;
};

export const getWebCrypto = (): Crypto => {
  if (typeof globalThis.crypto?.getRandomValues !== "function" || typeof globalThis.crypto.subtle?.digest !== "function") {
    throw new Error("Secure random values and digests require a runtime with the Web Crypto API.");
  }
  return globalThis.crypto;
};
