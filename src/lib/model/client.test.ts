// The model client against a local HTTP server: a redirect from the model
// server is refused, never followed, since the home-network guard checked
// only the address of `MODEL_BASE_URL`.

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { createModelClient } from "@/lib/model/client";

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  );
});

async function listen(handler: Parameters<typeof createServer>[1]): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("createModelClient", () => {
  it("refuses a redirect of the model server and sends nothing to its target", async () => {
    let targetHits = 0;
    const target = await listen((_request, response) => {
      targetHits += 1;
      response.writeHead(500).end();
    });
    const model = await listen((_request, response) => {
      response.writeHead(307, { Location: `${target}/v1/messages` }).end();
    });

    const client = createModelClient({ baseUrl: model, model: "fake", timeoutMs: 5_000 });
    const turn = async () => {
      for await (const event of client.streamTurn({
        system: "",
        messages: [{ role: "user", content: "pytanie" }],
        tools: [],
        maxTokens: 16,
      })) {
        void event;
      }
    };

    await expect(turn()).rejects.toThrow();
    expect(targetHits).toBe(0);
  });
});
