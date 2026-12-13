// The automatic downloads from banks (FR-008), as a process of its own that
// runs all the time next to the app: it waits for the next hour of
// `SYNC_SLOTS` (8:00, 15:30 and 23:00 in Poland), downloads every active
// connection in turn (`runScheduledSync`: trigger `scheduled`, no headers
// about the user present, no retry after a 429), runs the suggestions of
// categories from the rules and the history for every transaction once
// (`runScheduledHour`), then, when the model is set up, asks the model about
// the transactions nothing else caught (`runScheduledModelPass`: one question
// at a time under the advisory lock of the model shared with the chat, with a
// pause between two), and waits again. An hour it missed (the process was
// down or a run took long) is not made up for. `--once` downloads once at
// once and ends.
//
// Needs DATABASE_URL and the ENABLE_BANKING_* variables of the app (the key
// file stays outside the repository). A missing or invalid variable ends the
// process with a non-zero code and a message on stderr that names the
// variable, never its value, before it connects to the database. The model
// setting (MODEL_*) is optional: without MODEL_BASE_URL and MODEL_NAME the
// model is off (`model: off`), and a setting with a problem names its
// variables in the log while the downloads go on.
//
// Logs on stdout only times, the number of connections, the numbers of each
// download, the numbers of the suggestions and of the model pass and codes of
// errors: never a description, an amount, a name of a bank, an ID, the
// address of the model or a message of the bank, the model or the database.
// SIGTERM or SIGINT (Ctrl+C) ends the process after the current run, ends the
// model pass at once by its signal, and closes the pool; a second one ends it
// at once. With `--once` the exit code is non-zero when a download ended in
// an error of the app or the database; a failure of the suggestions or of the
// model only logs its code.
//
// Run by plain `node` (type stripping): erasable syntax and relative imports
// with the `.ts` extension only.

import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";

import { configuredBankProvider } from "../src/lib/banking/configured-provider.ts";
import { nextSyncSlot } from "../src/lib/banking/schedule.ts";
import {
  runScheduledHour,
  type ScheduledHour,
  type ScheduledSyncItem,
} from "../src/lib/banking/scheduled-sync.ts";
import {
  runScheduledModelPass,
  type ScheduledModelPass,
} from "../src/lib/category-suggestions/model-pass.ts";
import {
  type SuggestionRunResult,
  suggestionsFailed,
} from "../src/lib/category-suggestions/new-transactions.ts";
import { readDatabaseUrl } from "../src/lib/db/config.ts";
import { loggableErrorCode } from "../src/lib/error-code.ts";
import { createModelClient } from "../src/lib/model/client.ts";
import { readModelConfig } from "../src/lib/model/config.ts";
import { createGpuGate } from "../src/lib/model/gpu-lock.ts";
import { modelQueue } from "../src/lib/model/queue.ts";

/** The longest single wait: the clock is read again after it, so a suspended machine catches up. */
const MAX_WAIT_MS = 60_000;

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function log(message: string): void {
  process.stdout.write(`${new Date().toISOString()} ${message}\n`);
}

function logError(message: string): void {
  process.stderr.write(`${new Date().toISOString()} ${message}\n`);
}

/** The numbers of one download, `outcome key=value…`. */
function describeItem(item: ScheduledSyncItem): string {
  const { result } = item;
  const counts = result.counts;
  return [
    result.outcome,
    `fetched=${counts.fetched}`,
    `inserted=${counts.inserted}`,
    `already_present=${counts.alreadyPresent}`,
    `already_decided=${counts.alreadyDecided}`,
    `held=${counts.held}`,
    `new_held=${counts.newHeld}`,
    `counterparties_filled=${counts.counterpartiesFilled}`,
    `skipped=${Object.values(counts.skipped).reduce((sum, count) => sum + count, 0)}`,
    ...(result.errorCode !== undefined ? [`code=${result.errorCode}`] : []),
    ...(item.error !== undefined ? [`error=${loggableErrorCode(item.error)}`] : []),
  ].join(" ");
}

/** The numbers of the run of the suggestions, `key=value…`, or its code when it failed. */
function describeSuggestions(result: SuggestionRunResult): string {
  if (suggestionsFailed(result)) {
    return `failed code=${result.code}`;
  }
  return [
    `created=${result.created}`,
    `replaced=${result.replaced}`,
    `withdrawn=${result.withdrawn}`,
    `overridden=${result.overridden}`,
    `refreshed=${result.refreshed}`,
    `unchanged=${result.unchanged}`,
    `conflicts=${result.conflicts}`,
    `skipped_changed=${result.skippedChanged}`,
  ].join(" ");
}

/** The numbers of the model pass, `key=value…`, or why it did not run. */
function describeModelPass(pass: ScheduledModelPass): string {
  if (pass.state === "off") {
    return "off";
  }
  if (pass.state === "misconfigured") {
    return `not configured variables=${pass.variables.join(",")}`;
  }
  const { result } = pass;
  return [
    `candidates=${result.candidates}`,
    `asked=${result.asked}`,
    `suggested=${result.suggested}`,
    `no_suggestion=${result.noSuggestion}`,
    `invalid_answer=${result.invalidAnswer}`,
    `skipped_changed=${result.skippedChanged}`,
    ...(result.stopped === null ? [] : [`stopped code=${result.stopped}`]),
  ].join(" ");
}

function parseArguments(args: readonly string[]): { once: boolean } {
  const unknown = args.filter((arg) => arg !== "--once");
  if (unknown.length > 0) {
    fail(`Unknown argument: ${unknown[0]}. The only option is --once.`);
  }
  return { once: args.includes("--once") };
}

async function main(): Promise<void> {
  const { once } = parseArguments(process.argv.slice(2));

  // Every variable is checked before the database is touched.
  const database = readDatabaseUrl("DATABASE_URL");
  const bank = configuredBankProvider();
  const problems = [
    ...(database.ok ? [] : [database.problem]),
    ...(bank.ok || bank.missing.length === 0 ? [] : [`Missing: ${bank.missing.join(", ")}.`]),
    ...(bank.ok || bank.invalid.length === 0 ? [] : [`Invalid: ${bank.invalid.join(", ")}.`]),
  ];
  if (!database.ok || !bank.ok) {
    fail(`Cannot start the bank scheduler. ${problems.join(" ")}`);
  }
  const { provider } = bank;

  // The model is optional; its setting is read once, like the others.
  const modelConfig = readModelConfig();

  // One connection more than the downloads need: the advisory lock of the
  // model holds one for as long as one question to the model takes.
  const pool = new pg.Pool({ connectionString: database.url, max: 3 });
  // An idle connection that breaks must not end a process that runs for days.
  pool.on("error", (error) => logError(`database connection failed: ${loggableErrorCode(error)}`));
  const db = drizzle({ client: pool });

  let stopping = false;
  let wake: (() => void) | null = null;
  // Ends a model pass that runs when the process is asked to stop.
  const stopModel = new AbortController();
  const onSignal = (signal: NodeJS.Signals): void => {
    if (stopping) {
      logError(`${signal} again: stopping now`);
      process.exit(130);
    }
    stopping = true;
    log(`${signal}: stopping after the current run`);
    stopModel.abort();
    wake?.();
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);

  /**
   * Downloads every active connection once, then runs the suggestions and the
   * model pass; false when the run or a download failed unexpectedly (the
   * suggestions and the model do not count).
   */
  const runOnce = async (): Promise<boolean> => {
    log(`run started for ${new Date().toISOString()}`);
    let hour: ScheduledHour;
    try {
      hour = await runScheduledHour(db, provider);
    } catch (error) {
      logError(`run failed: error=${loggableErrorCode(error)}`);
      return false;
    }
    const { items } = hour;
    log(`run finished: ${items.length} connections`);
    items.forEach((item, index) => {
      log(`connection ${index + 1}/${items.length}: ${describeItem(item)}`);
    });
    log(`suggestions: ${describeSuggestions(hour.suggestions)}`);
    if (!stopping) {
      try {
        const model = await runScheduledModelPass(db, modelConfig, {
          queue: modelQueue,
          gate: createGpuGate(pool),
          signal: stopModel.signal,
          createClient: createModelClient,
        });
        log(`model: ${describeModelPass(model)}`);
      } catch (error) {
        logError(`model: failed code=${loggableErrorCode(error)}`);
      }
    }
    return items.every((item) => item.error === undefined);
  };

  /** Waits until `moment`, or until a signal asks to stop. */
  const waitUntil = async (moment: Date): Promise<void> => {
    while (!stopping && Date.now() < moment.getTime()) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(moment.getTime() - Date.now(), MAX_WAIT_MS));
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      wake = null;
    }
  };

  let succeeded = true;
  if (once) {
    succeeded = await runOnce();
  } else {
    while (!stopping) {
      const next = nextSyncSlot(new Date());
      log(`next run at ${next.toISOString()}`);
      await waitUntil(next);
      if (!stopping) {
        await runOnce();
      }
    }
  }
  await pool.end().catch(() => undefined);
  log("stopped");
  if (!succeeded) {
    process.exitCode = 1;
  }
}

await main();
