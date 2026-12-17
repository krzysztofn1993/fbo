// The model setting of the instance, shared by the chat and the category
// suggestions: where the model runs, its name, an optional key, how long one
// model turn may take and the temperature of every request. The model speaks
// the Anthropic Messages format. The temperature is sent in every request; a
// server that refuses it (Anthropic's API since version 2026-10-21) is out of
// reach anyway, since the home-network guard refuses every public address.
//
// Nothing is read at import time. Problems name the variable only, never its
// value: the key is a secret, and the address says where the home computer
// is. Loaded by plain `node` scripts and tests, so it imports only packages
// and relative `.ts` paths.

import { z } from "zod";

import { type Env, NonBlankSchema } from "../env.ts";

/** The default time limit of one model turn, in milliseconds. */
export const DEFAULT_MODEL_TIMEOUT_MS = 120_000;
export const MIN_MODEL_TIMEOUT_MS = 1_000;
export const MAX_MODEL_TIMEOUT_MS = 600_000;

/** The default temperature of every model request. */
export const DEFAULT_MODEL_TEMPERATURE = 0.2;
export const MIN_MODEL_TEMPERATURE = 0;
export const MAX_MODEL_TEMPERATURE = 2;

export type ModelConfig = {
  /** The address the Messages API is under, such as `http://192.168.1.20:11434`. */
  baseUrl: string;
  model: string;
  /** Absent for a local model that needs none. */
  apiKey?: string;
  /** The time limit of one model turn, in milliseconds. */
  timeoutMs: number;
  /** Sent as `temperature` in every request. */
  temperature: number;
};

export type ModelConfigResult =
  | ({ ok: true } & ModelConfig)
  | {
      ok: false;
      /**
       * True when the model is turned off: `MODEL_BASE_URL` and `MODEL_NAME`
       * are both unset or blank. False when it is set up wrong. The chat
       * treats both alike; the bank scheduler runs no model pass when it is
       * off, and names the variables when it is set up wrong.
       */
      disabled: boolean;
      /** Every problem, each naming its variable, in the order of `MODEL_VARIABLES`. */
      problem: string;
      /** The variables with a problem. */
      variables: string[];
    };

export const MODEL_VARIABLES = [
  "MODEL_BASE_URL",
  "MODEL_NAME",
  "MODEL_API_KEY",
  "MODEL_TIMEOUT_MS",
  "MODEL_TEMPERATURE",
] as const;

type ModelVariable = (typeof MODEL_VARIABLES)[number];

const PROTOCOLS = new Set(["http:", "https:"]);

const isBlank = (value: string | undefined) => value === undefined || value.trim() === "";

// Each message follows the variable name; the first failed rule of a
// variable stops its other rules.
const BaseUrlSchema = z
  .string({ error: "is not set." })
  .refine((value) => value.trim() !== "", { error: "is not set.", abort: true })
  .refine((value) => URL.canParse(value), { error: "is not a valid URL.", abort: true })
  .refine((value) => PROTOCOLS.has(new URL(value).protocol), {
    error: "must start with http:// or https://.",
  });

const TimeoutSchema = z
  .string()
  .regex(/^\d+$/, { error: "must be a whole number of milliseconds.", abort: true })
  .transform(Number)
  .refine((value) => value >= MIN_MODEL_TIMEOUT_MS && value <= MAX_MODEL_TIMEOUT_MS, {
    error: `must be from ${MIN_MODEL_TIMEOUT_MS} to ${MAX_MODEL_TIMEOUT_MS}.`,
  });

// The optional minus lets a negative value reach the range rule, so it gets
// the range message rather than the one about the dot.
const TemperatureSchema = z
  .string()
  .regex(/^-?\d+(\.\d+)?$/, { error: "must be a number with a dot, such as 0.2.", abort: true })
  .transform(Number)
  .refine((value) => value >= MIN_MODEL_TEMPERATURE && value <= MAX_MODEL_TEMPERATURE, {
    error: `must be from ${MIN_MODEL_TEMPERATURE} to ${MAX_MODEL_TEMPERATURE}.`,
  });

/**
 * The model setting from `MODEL_BASE_URL` (an http or https URL),
 * `MODEL_NAME`, the optional `MODEL_API_KEY`, the optional
 * `MODEL_TIMEOUT_MS` (from 1 000 to 600 000, 120 000 when unset or blank) and
 * the optional `MODEL_TEMPERATURE` (a number with a dot from 0 to 2, 0.2 when
 * unset or blank), which the client sends in every request.
 * Without both `MODEL_BASE_URL` and `MODEL_NAME` the model is off
 * (`disabled`), which is its default.
 */
export function readModelConfig(env: Env = process.env): ModelConfigResult {
  const problems: { variable: ModelVariable; message: string }[] = [];

  const baseUrl = BaseUrlSchema.safeParse(env.MODEL_BASE_URL);
  if (!baseUrl.success) {
    problems.push({ variable: "MODEL_BASE_URL", message: baseUrl.error.issues[0].message });
  }

  const name = NonBlankSchema.safeParse(env.MODEL_NAME);
  if (!name.success) {
    problems.push({ variable: "MODEL_NAME", message: "is not set." });
  }

  let timeoutMs = DEFAULT_MODEL_TIMEOUT_MS;
  if (!isBlank(env.MODEL_TIMEOUT_MS)) {
    const timeout = TimeoutSchema.safeParse(env.MODEL_TIMEOUT_MS?.trim());
    if (timeout.success) {
      timeoutMs = timeout.data;
    } else {
      problems.push({ variable: "MODEL_TIMEOUT_MS", message: timeout.error.issues[0].message });
    }
  }

  let temperature = DEFAULT_MODEL_TEMPERATURE;
  if (!isBlank(env.MODEL_TEMPERATURE)) {
    const parsed = TemperatureSchema.safeParse(env.MODEL_TEMPERATURE?.trim());
    if (parsed.success) {
      temperature = parsed.data;
    } else {
      problems.push({ variable: "MODEL_TEMPERATURE", message: parsed.error.issues[0].message });
    }
  }

  if (!baseUrl.success || !name.success || problems.length > 0) {
    return {
      ok: false,
      disabled: isBlank(env.MODEL_BASE_URL) && isBlank(env.MODEL_NAME),
      problem: problems.map(({ variable, message }) => `${variable} ${message}`).join(" "),
      variables: problems.map(({ variable }) => variable),
    };
  }

  const apiKey = env.MODEL_API_KEY;
  return {
    ok: true,
    baseUrl: baseUrl.data,
    model: name.data,
    ...(apiKey === undefined || isBlank(apiKey) ? {} : { apiKey }),
    timeoutMs,
    temperature,
  };
}
