import { ConfigurationError } from "./errors.js";
import type { McpDestinationPolicy } from "./mcp-http-common.js";
import { isLoopbackHostname, isPrivateNetworkHostname } from "./url-security.js";

export interface McpDestinationPolicyOptions {
  /** When set, only these exact hosts (and `allowedHostSuffixes`) are accepted. */
  allowedHosts?: readonly string[];
  /** Accepted domains, matching the domain itself and its subdomains. */
  allowedHostSuffixes?: readonly string[];
  /** Accept `localhost`, `127.0.0.0/8`, and `::1`. Defaults to false. */
  allowLoopback?: boolean;
  /**
   * Exact hosts exempt from the private-network check, for an internal MCP
   * server. They still have to pass any allowlist and `policy`.
   */
  allowedPrivateHosts?: readonly string[];
  /**
   * Resolves a DNS name to IP addresses, for example with
   * `dns.lookup(host, { all: true })`. Every address must be public; an empty
   * answer or a failure rejects the destination. This does not pin the address
   * used by `fetch`, so keep network egress controls against DNS rebinding.
   */
  resolveHost?(hostname: string): readonly string[] | Promise<readonly string[]>;
  /** Additional policy evaluated after these checks. */
  policy?: McpDestinationPolicy;
}

const internalSuffixes = ["local", "internal", "localdomain", "intranet", "lan", "corp", "home", "home.arpa", "private"];

const normalize = (hostname: string) => {
  const value = hostname.trim().toLowerCase().replace(/^\[/, "").replace(/\]$/, "");
  let end = value.length;
  while (end > 0 && value[end - 1] === ".") end -= 1;
  return value.slice(0, end);
};

const matchesDomain = (hostname: string, domain: string) => hostname === domain || hostname.endsWith(`.${domain}`);

const ipv4 = (value: string): number[] | undefined => {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) return undefined;
  const octets = value.split(".").map(Number);
  return octets.every((octet) => octet <= 255) ? octets : undefined;
};

const isLiteral = (hostname: string) => hostname.includes(":") || ipv4(hostname) !== undefined;

/** Canonicalizes an IP literal through the URL parser, or returns undefined. */
const canonicalAddress = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const normalized = normalize(value);
  const zone = normalized.indexOf("%");
  const address = zone === -1 ? normalized : normalized.slice(0, zone);
  if (!isLiteral(address) || /[^0-9a-f:.]/.test(address)) return undefined;
  try {
    return normalize(new URL(`https://${address.includes(":") ? `[${address}]` : address}`).hostname);
  } catch {
    return undefined;
  }
};

const isReservedAddress = (address: string) => {
  const octets = ipv4(address);
  if (octets) {
    const [a, b, c] = octets;
    return (a === 192 && b === 88 && c === 99) || (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113);
  }
  // Only global unicast 2000::/3 and the well-known NAT64 prefix are public.
  if (address.startsWith("64:ff9b::")) return false;
  if (!/^[23][0-9a-f]{3}:/.test(address)) return true;
  const [first, second] = address.split(":");
  const group = Number.parseInt(second || "0", 16);
  // IETF protocol assignments 2001::/23 and documentation ranges.
  return (first === "2001" && (group < 0x200 || group === 0xdb8)) || (first === "3fff" && group < 0x1000);
};

const isBlockedAddress = (address: string) => isPrivateNetworkHostname(address) || isReservedAddress(address);

const isBlockedHost = (hostname: string) => {
  if (isLiteral(hostname)) return isBlockedAddress(hostname);
  return !hostname.includes(".") ||
    internalSuffixes.some((suffix) => matchesDomain(hostname, suffix)) ||
    isPrivateNetworkHostname(hostname) ||
    isPrivateNetworkHostname(hostname.replace(/-/g, "."));
};

const hostList = (values: readonly string[] | undefined, name: string, suffix = false): string[] => {
  if (values === undefined) return [];
  if (!Array.isArray(values)) throw new ConfigurationError(`"${name}" must be an array of host names.`);
  return values.map((value) => {
    const host = typeof value === "string" ? normalize(suffix ? value.replace(/^(\*?\.)/, "") : value) : "";
    if (!host || /[\s/?#@*\\]/.test(host) || (host.includes(":") && !canonicalAddress(host))) {
      throw new ConfigurationError(`"${name}" must contain host names without scheme, port, or path.`);
    }
    try {
      return normalize(new URL(`https://${host.includes(":") ? `[${host}]` : host}`).hostname);
    } catch (error) {
      throw new ConfigurationError(`"${name}" contains an invalid host name.`, { cause: error });
    }
  });
};

/**
 * Creates an opt-in `destinationPolicy` for MCP HTTP and OAuth that rejects
 * private, loopback, link-local, metadata, and internal hosts.
 */
export const createMcpDestinationPolicy = (options: McpDestinationPolicyOptions = {}): McpDestinationPolicy => {
  const allowedHosts = new Set(hostList(options.allowedHosts, "allowedHosts"));
  const suffixes = hostList(options.allowedHostSuffixes, "allowedHostSuffixes", true);
  const restricted = options.allowedHosts !== undefined || options.allowedHostSuffixes !== undefined;
  const privateHosts = new Set(hostList(options.allowedPrivateHosts, "allowedPrivateHosts"));
  const allowLoopback = options.allowLoopback === true;
  const { resolveHost, policy } = options;

  return async (url, purpose) => {
    if (url.protocol !== "https:" || url.username || url.password) return false;
    const hostname = normalize(url.hostname);
    if (!hostname) return false;
    if (restricted && !allowedHosts.has(hostname) && !suffixes.some((suffix) => matchesDomain(hostname, suffix))) {
      return false;
    }
    if (!privateHosts.has(hostname)) {
      const loopbackHost = allowLoopback && isLoopbackHostname(hostname);
      if (!loopbackHost && isBlockedHost(hostname)) return false;
      if (resolveHost && !isLiteral(hostname)) {
        let answers: readonly string[];
        try {
          answers = await resolveHost(hostname);
        } catch {
          return false;
        }
        if (!Array.isArray(answers) || answers.length === 0) return false;
        for (const answer of answers) {
          const address = canonicalAddress(answer);
          if (!address) return false;
          if (allowLoopback && isLoopbackHostname(address)) continue;
          if (loopbackHost || isBlockedAddress(address)) return false;
        }
      }
    }
    return policy ? (await policy(new URL(url.href), purpose)) === true : true;
  };
};
