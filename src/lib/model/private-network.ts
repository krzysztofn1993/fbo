// The guard that keeps the financial data in the home network: while only the
// local model exists (data level A), the model must run on an address of this
// machine or of the home network, and must not be an Ollama model that sends
// its work to Ollama's cloud.
//
// The host of `MODEL_BASE_URL` is resolved before any request to the model,
// and every address it resolves to must be loopback, private (RFC 1918),
// link-local, or an IPv6 unique local or loopback address. A VPN address is
// not the home network: the shared range 100.64.0.0/10 (used by VPN meshes)
// is refused like any public address, and no setting allows it.
//
// Loaded by plain `node` scripts and tests, so it imports only packages and
// relative `.ts` paths. The lookup is a parameter, so tests need no DNS.

import { promises as dns } from "node:dns";
import { BlockList, isIP } from "node:net";

import type { ModelConfig } from "./config.ts";

export type ModelLocationProblem = "model-not-local" | "model-cloud-tag";

/** The model is outside the home network, or is an Ollama cloud model. */
export class ModelLocationError extends Error {
  readonly code: ModelLocationProblem;

  constructor(code: ModelLocationProblem) {
    super(
      code === "model-cloud-tag"
        ? "MODEL_NAME names an Ollama cloud model; only a local model may read the data."
        : "MODEL_BASE_URL is not an address of this machine or of the home network.",
    );
    this.name = "ModelLocationError";
    this.code = code;
  }
}

/** Every address a host name resolves to. */
export type HostLookup = (host: string) => Promise<string[]>;

const systemLookup: HostLookup = async (host) => {
  const addresses = await dns.lookup(host, { all: true, verbatim: true });
  return addresses.map(({ address }) => address);
};

const LOCAL_NETWORKS = new BlockList();
LOCAL_NETWORKS.addSubnet("127.0.0.0", 8, "ipv4"); // loopback
LOCAL_NETWORKS.addSubnet("10.0.0.0", 8, "ipv4"); // RFC 1918
LOCAL_NETWORKS.addSubnet("172.16.0.0", 12, "ipv4"); // RFC 1918
LOCAL_NETWORKS.addSubnet("192.168.0.0", 16, "ipv4"); // RFC 1918
LOCAL_NETWORKS.addSubnet("169.254.0.0", 16, "ipv4"); // link-local
LOCAL_NETWORKS.addAddress("::1", "ipv6"); // loopback
LOCAL_NETWORKS.addSubnet("fc00::", 7, "ipv6"); // unique local
LOCAL_NETWORKS.addSubnet("fe80::", 10, "ipv6"); // link-local

/**
 * Whether `address` (an IP address) is loopback, RFC 1918, link-local, or an
 * IPv6 unique local or loopback address. An IPv4 address written as IPv6
 * (`::ffff:10.0.0.1`) counts as its IPv4 address.
 */
export function isLocalAddress(address: string): boolean {
  // A link-local IPv6 address may carry its interface (`fe80::1%eth0`).
  const plain = address.replace(/%.*$/, "");
  const family = isIP(plain);
  if (family === 0) {
    return false;
  }
  return LOCAL_NETWORKS.check(plain, family === 4 ? "ipv4" : "ipv6");
}

/** An Ollama model that runs in Ollama's cloud: its name or tag ends in `cloud`. */
export function hasCloudTag(model: string): boolean {
  return /[-:]cloud$/i.test(model.trim());
}

/**
 * Throws `ModelLocationError` when `model` is an Ollama cloud model
 * (`model-cloud-tag`) or when the host of `baseUrl` resolves to any address
 * outside the home network (`model-not-local`). A host that does not resolve
 * throws the lookup's own error, which `classifyModelError` maps to an
 * unavailable model. Sends nothing to the model.
 */
export async function assertLocalModel(
  config: Pick<ModelConfig, "baseUrl" | "model">,
  lookup: HostLookup = systemLookup,
): Promise<void> {
  if (hasCloudTag(config.model)) {
    throw new ModelLocationError("model-cloud-tag");
  }
  // An IPv6 host keeps its brackets in `hostname`.
  const host = new URL(config.baseUrl).hostname.replace(/^\[(.*)\]$/, "$1");
  const addresses = isIP(host) === 0 ? await lookup(host) : [host];
  if (addresses.length === 0 || !addresses.every(isLocalAddress)) {
    throw new ModelLocationError("model-not-local");
  }
}
