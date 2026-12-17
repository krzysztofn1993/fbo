import { describe, expect, it } from "vitest";

import {
  DEFAULT_MODEL_TEMPERATURE,
  DEFAULT_MODEL_TIMEOUT_MS,
  readModelConfig,
} from "@/lib/model/config";

const VALID_ENV = {
  MODEL_BASE_URL: "http://192.168.1.20:11434",
  MODEL_NAME: "model-1:8b",
};

function problemOf(env: Record<string, string | undefined>): { problem: string; variables: string[] } {
  const result = readModelConfig(env);
  if (result.ok) {
    throw new Error("expected a problem");
  }
  return { problem: result.problem, variables: result.variables };
}

function disabledOf(env: Record<string, string | undefined>): boolean {
  const result = readModelConfig(env);
  if (result.ok) {
    throw new Error("expected a problem");
  }
  return result.disabled;
}

describe("readModelConfig", () => {
  it("returns the setting with the default timeout and temperature and no key", () => {
    expect(readModelConfig(VALID_ENV)).toEqual({
      ok: true,
      baseUrl: "http://192.168.1.20:11434",
      model: "model-1:8b",
      timeoutMs: DEFAULT_MODEL_TIMEOUT_MS,
      temperature: DEFAULT_MODEL_TEMPERATURE,
    });
    expect(DEFAULT_MODEL_TIMEOUT_MS).toBe(120_000);
    expect(DEFAULT_MODEL_TEMPERATURE).toBe(0.2);
  });

  it.each([
    ["0", 0],
    ["2", 2],
    ["1.5", 1.5],
    [" 0.7 ", 0.7],
    ["", DEFAULT_MODEL_TEMPERATURE],
    ["  ", DEFAULT_MODEL_TEMPERATURE],
  ])("takes the temperature %o as %o", (value, temperature) => {
    expect(readModelConfig({ ...VALID_ENV, MODEL_TEMPERATURE: value })).toMatchObject({
      ok: true,
      temperature,
    });
  });

  it("takes a key and a timeout when given, and a blank key or timeout as unset", () => {
    expect(
      readModelConfig({ ...VALID_ENV, MODEL_API_KEY: "test-only-key", MODEL_TIMEOUT_MS: "30000" }),
    ).toMatchObject({ ok: true, apiKey: "test-only-key", timeoutMs: 30_000 });

    const blank = readModelConfig({ ...VALID_ENV, MODEL_API_KEY: " ", MODEL_TIMEOUT_MS: "" });
    expect(blank).toMatchObject({ ok: true, timeoutMs: DEFAULT_MODEL_TIMEOUT_MS });
    expect(blank).not.toHaveProperty("apiKey");
  });

  it.each([
    [{ MODEL_BASE_URL: undefined }, "MODEL_BASE_URL is not set."],
    [{ MODEL_BASE_URL: "  " }, "MODEL_BASE_URL is not set."],
    [{ MODEL_BASE_URL: "not a url" }, "MODEL_BASE_URL is not a valid URL."],
    [{ MODEL_BASE_URL: "ftp://192.168.1.20/" }, "MODEL_BASE_URL must start with http:// or https://."],
    [{ MODEL_NAME: undefined }, "MODEL_NAME is not set."],
    [{ MODEL_NAME: " " }, "MODEL_NAME is not set."],
    [{ MODEL_TIMEOUT_MS: "0" }, "MODEL_TIMEOUT_MS must be from 1000 to 600000."],
    [{ MODEL_TIMEOUT_MS: "999" }, "MODEL_TIMEOUT_MS must be from 1000 to 600000."],
    [{ MODEL_TIMEOUT_MS: "600001" }, "MODEL_TIMEOUT_MS must be from 1000 to 600000."],
    [{ MODEL_TIMEOUT_MS: "1.5" }, "MODEL_TIMEOUT_MS must be a whole number of milliseconds."],
    [{ MODEL_TIMEOUT_MS: "-1000" }, "MODEL_TIMEOUT_MS must be a whole number of milliseconds."],
    [{ MODEL_TEMPERATURE: "0,2" }, "MODEL_TEMPERATURE must be a number with a dot, such as 0.2."],
    [{ MODEL_TEMPERATURE: "abc" }, "MODEL_TEMPERATURE must be a number with a dot, such as 0.2."],
    [{ MODEL_TEMPERATURE: ".5" }, "MODEL_TEMPERATURE must be a number with a dot, such as 0.2."],
    [{ MODEL_TEMPERATURE: "1e-1" }, "MODEL_TEMPERATURE must be a number with a dot, such as 0.2."],
    [{ MODEL_TEMPERATURE: "-0.1" }, "MODEL_TEMPERATURE must be from 0 to 2."],
    [{ MODEL_TEMPERATURE: "2.1" }, "MODEL_TEMPERATURE must be from 0 to 2."],
    [{ MODEL_TEMPERATURE: "3" }, "MODEL_TEMPERATURE must be from 0 to 2."],
  ])("names the variable of %o", (change, problem) => {
    const variable = problem.split(" ")[0];
    expect(problemOf({ ...VALID_ENV, MODEL_API_KEY: "test-only-key", ...change })).toEqual({
      problem,
      variables: [variable],
    });
  });

  it("names every variable with a problem, never a value", () => {
    const secret = "test-only-secret-value";
    const result = problemOf({ MODEL_API_KEY: secret, MODEL_TIMEOUT_MS: "0", MODEL_TEMPERATURE: "3" });
    expect(result.variables).toEqual([
      "MODEL_BASE_URL",
      "MODEL_NAME",
      "MODEL_TIMEOUT_MS",
      "MODEL_TEMPERATURE",
    ]);
    expect(result.problem).not.toContain(secret);

    const url = "ftp://user:test-only-password@192.168.1.20/";
    expect(problemOf({ ...VALID_ENV, MODEL_BASE_URL: url }).problem).not.toContain("test-only");
  });

  it("tells a model turned off from one set up wrong", () => {
    // Off: neither the address nor the name, whatever else is set.
    expect(disabledOf({})).toBe(true);
    expect(disabledOf({ MODEL_BASE_URL: " ", MODEL_NAME: "" })).toBe(true);
    expect(disabledOf({ MODEL_API_KEY: "test-only-key", MODEL_TIMEOUT_MS: "0" })).toBe(true);
    expect(disabledOf({ MODEL_TEMPERATURE: "3" })).toBe(true);
    expect(readModelConfig({})).toMatchObject({
      ok: false,
      disabled: true,
      variables: ["MODEL_BASE_URL", "MODEL_NAME"],
    });
    // Set up wrong: one of the two, or both with another problem.
    expect(disabledOf({ MODEL_BASE_URL: VALID_ENV.MODEL_BASE_URL })).toBe(false);
    expect(disabledOf({ MODEL_NAME: VALID_ENV.MODEL_NAME })).toBe(false);
    expect(disabledOf({ ...VALID_ENV, MODEL_BASE_URL: "not a url" })).toBe(false);
    expect(disabledOf({ ...VALID_ENV, MODEL_TIMEOUT_MS: "0" })).toBe(false);
    expect(disabledOf({ ...VALID_ENV, MODEL_TEMPERATURE: "3" })).toBe(false);
  });
});
