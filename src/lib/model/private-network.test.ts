import { describe, expect, it, vi } from "vitest";

import {
  assertLocalModel,
  type HostLookup,
  isLocalAddress,
  ModelLocationError,
} from "@/lib/model/private-network";

/** A lookup that resolves every name to `addresses` and remembers the names. */
function lookupTo(addresses: string[]): HostLookup & { mock: { calls: string[][] } } {
  return vi.fn(async () => addresses);
}

async function problemOf(
  baseUrl: string,
  lookup: HostLookup,
  model = "model-1:8b",
): Promise<string | null> {
  try {
    await assertLocalModel({ baseUrl, model }, lookup);
    return null;
  } catch (error) {
    if (error instanceof ModelLocationError) {
      return error.code;
    }
    throw error;
  }
}

describe("isLocalAddress", () => {
  it.each([
    "127.0.0.1",
    "127.20.0.5",
    "10.0.0.1",
    "10.255.255.254",
    "172.16.0.1",
    "172.31.255.254",
    "192.168.1.20",
    "169.254.10.1",
    "::1",
    "fd12:3456:789a::1",
    "fc00::1",
    "fe80::1",
    "fe80::1%eth0",
    "::ffff:192.168.1.20",
    "::ffff:a00:1",
  ])("accepts %s", (address) => {
    expect(isLocalAddress(address)).toBe(true);
  });

  it.each([
    "8.8.8.8",
    "172.15.255.255",
    "172.32.0.1",
    "192.169.0.1",
    "100.64.0.1",
    "100.100.100.100",
    "100.127.255.254",
    "0.0.0.0",
    "2001:db8::1",
    "2606:4700::1111",
    "::ffff:8.8.8.8",
    "::",
    "not-an-address",
  ])("refuses %s", (address) => {
    expect(isLocalAddress(address)).toBe(false);
  });
});

describe("assertLocalModel", () => {
  it("accepts a private or loopback address without a lookup", async () => {
    const lookup = lookupTo([]);
    expect(await problemOf("http://192.168.1.20:11434", lookup)).toBeNull();
    expect(await problemOf("http://127.0.0.1:11434/", lookup)).toBeNull();
    expect(await problemOf("http://[fd00::20]:11434", lookup)).toBeNull();
    expect(await problemOf("http://[::1]:11434", lookup)).toBeNull();
    expect(lookup.mock.calls).toEqual([]);
  });

  it("refuses a public address and the VPN range 100.64.0.0/10", async () => {
    const lookup = lookupTo([]);
    expect(await problemOf("https://8.8.8.8/", lookup)).toBe("model-not-local");
    expect(await problemOf("http://100.64.0.1:11434", lookup)).toBe("model-not-local");
    expect(await problemOf("http://100.101.102.103:11434", lookup)).toBe("model-not-local");
    expect(await problemOf("http://[2001:db8::1]:11434", lookup)).toBe("model-not-local");
  });

  it("resolves a name and needs every address of it to be local", async () => {
    expect(await problemOf("http://gpu-host.lan:11434", lookupTo(["192.168.1.20"]))).toBeNull();
    expect(await problemOf("http://localhost:11434", lookupTo(["::1", "127.0.0.1"]))).toBeNull();

    const lookup = lookupTo(["93.184.215.14"]);
    expect(await problemOf("https://example.com", lookup)).toBe("model-not-local");
    expect(lookup.mock.calls).toEqual([["example.com"]]);

    expect(
      await problemOf("http://gpu-host.lan:11434", lookupTo(["192.168.1.20", "100.64.1.2"])),
    ).toBe("model-not-local");
    expect(await problemOf("http://gpu-host.lan:11434", lookupTo([]))).toBe("model-not-local");
  });

  it("refuses an Ollama cloud model before any lookup", async () => {
    const lookup = lookupTo(["192.168.1.20"]);
    expect(await problemOf("http://gpu-host.lan:11434", lookup, "model-1:120b-cloud")).toBe(
      "model-cloud-tag",
    );
    expect(await problemOf("http://gpu-host.lan:11434", lookup, "model-1:cloud")).toBe(
      "model-cloud-tag",
    );
    expect(lookup.mock.calls).toEqual([]);
    expect(await problemOf("http://gpu-host.lan:11434", lookup, "cloudy-model:8b")).toBeNull();
  });

  it("passes on the error of a name that does not resolve", async () => {
    const failure = Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
    await expect(
      assertLocalModel({ baseUrl: "http://missing.lan", model: "model-1" }, async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
  });
});
