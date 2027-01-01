import { randomUUID, webcrypto } from "node:crypto";

export const createSecureId = (prefix: string): string => `${prefix}_${randomUUID()}`;

export const getWebCrypto = (): Crypto => webcrypto as unknown as Crypto;
