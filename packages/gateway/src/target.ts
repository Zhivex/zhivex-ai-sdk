import type { GatewayModelTarget } from "./types.js";
// Custom IDs index plain config records, so inherited object keys are never valid.
export const isCustomProviderId = (id: string): boolean =>
  /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(id) && !(id in Object.prototype);
export const targetKey = (target: GatewayModelTarget<string>): string => JSON.stringify([target.provider, target.modelId, target.deploymentId ?? null]);
export const sameTarget = (a: GatewayModelTarget<string>, b: GatewayModelTarget<string>): boolean => targetKey(a) === targetKey(b);
