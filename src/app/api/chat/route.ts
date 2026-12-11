// The one entry point to the model: `POST /api/chat` answers one question of
// the chat page as a stream of events, one line of JSON each
// (`src/lib/chat/ndjson.ts`). A Route Handler, not a Server Action: actions
// run one at a time per client, so a long answer would hold up every other
// action of the tab.
//
// - The session is checked first; without one the browser is sent to
//   `/login` (a 307 that `fetch` follows), which the page recognises as no
//   stream at all.
// - A body that is no question within the limits gets a 400 in JSON.
// - Otherwise the stream starts with `accepted`. The checks of the
//   configuration come before the first call of the model, and each failure
//   ends the stream with its `error` event: the database and the model
//   setting (`not-configured`), the pool of the chat role (`not-configured`),
//   the rights of the chat role (`chat-role-unsafe`, or `chat-role-missing`
//   when it cannot sign in or read the views of `chat`) and the place of the model (`model-not-local`,
//   `model-cloud-tag`). The answer loop emits the rest.
// - The answer waits for the model of this process (`modelQueue`) and then
//   for the advisory lock of the model (`createGpuGate` on the pool of the
//   owner, not of the chat role), which the bank scheduler takes for each of
//   its questions to the model; meanwhile the page hears `busy`.
// - When the page stops reading (a new conversation, "Przerwij", a closed
//   tab), the stream's `cancel` aborts the answer, its wait for the lock, its
//   model request and its query.
//
// Nothing of the question, the queries or the answer is logged; a failure
// only by its code.

import pg from "pg";

import { verifySession } from "@/lib/auth/dal";
import { getChatPool } from "@/lib/chat/chat-db";
import {
  type ChatErrorCode,
  type ChatEvent,
  type ChatRequest,
  ChatRequestSchema,
} from "@/lib/chat/events";
import { answerQuestion } from "@/lib/chat/loop";
import { CHAT_STREAM_CONTENT_TYPE, encodeChatEvent } from "@/lib/chat/ndjson";
import {
  assertChatRoleIsSafe,
  ChatRoleMissingRightsError,
  ChatRoleUnsafeError,
} from "@/lib/chat/sql-runner";
import { getDb } from "@/lib/db/client";
import { createModelClient } from "@/lib/model/client";
import { readModelConfig } from "@/lib/model/config";
import { classifyModelError } from "@/lib/model/errors";
import { createGpuGate } from "@/lib/model/gpu-lock";
import { assertLocalModel, ModelLocationError } from "@/lib/model/private-network";

/** Why the chat role could not be checked: it cannot sign in, or something else failed. */
function roleCheckFailure(error: unknown): ChatErrorCode {
  if (error instanceof ChatRoleUnsafeError) {
    return "chat-role-unsafe";
  }
  if (error instanceof ChatRoleMissingRightsError) {
    return "chat-role-missing";
  }
  // Class 28: the role does not exist or its password is refused; 3D000: no such database.
  if (error instanceof pg.DatabaseError && (error.code?.startsWith("28") || error.code === "3D000")) {
    return "chat-role-missing";
  }
  return "failed";
}

/** Why the model may not be asked: outside the home network, a cloud model, or not reachable. */
function modelLocationFailure(error: unknown): ChatErrorCode {
  if (error instanceof ModelLocationError) {
    return error.code;
  }
  const code = classifyModelError(error);
  return code === "model-failed" ? "failed" : code;
}

function refused(code: ChatErrorCode): ChatEvent {
  console.error(`Chat question refused: ${code}`);
  return { type: "error", code };
}

/** The events of the answer to `request`: `accepted`, the checks, then the answer loop. */
async function* answerEvents(
  request: ChatRequest,
  signal: AbortSignal,
): AsyncGenerator<ChatEvent> {
  yield { type: "accepted" };

  const db = getDb();
  const config = readModelConfig();
  if (!db.ok || !config.ok) {
    yield refused("not-configured");
    return;
  }
  const chat = getChatPool();
  if (!chat.ok) {
    yield refused("not-configured");
    return;
  }
  try {
    await assertChatRoleIsSafe(chat.pool);
  } catch (error) {
    yield refused(roleCheckFailure(error));
    return;
  }
  try {
    await assertLocalModel(config);
  } catch (error) {
    yield refused(modelLocationFailure(error));
    return;
  }
  if (signal.aborted) {
    return;
  }

  yield* answerQuestion({
    client: createModelClient(config),
    chatPool: chat.pool,
    ownerDb: db.db,
    modelName: config.model,
    gate: createGpuGate(db.db.$client),
    history: request.history,
    question: request.question,
    signal,
  });
}

export async function POST(request: Request): Promise<Response> {
  await verifySession();

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = undefined;
  }
  const parsed = ChatRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "invalid-request" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const controller = new AbortController();
  const events = answerEvents(parsed.data, controller.signal);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async pull(output) {
      try {
        const { value, done } = await events.next();
        if (done) {
          output.close();
        } else {
          output.enqueue(encoder.encode(encodeChatEvent(value)));
        }
      } catch {
        // The loop never throws; a check that did is reported by its code only.
        output.enqueue(encoder.encode(encodeChatEvent(refused("failed"))));
        output.close();
      }
    },
    async cancel() {
      controller.abort();
      await events.return(undefined);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": CHAT_STREAM_CONTENT_TYPE,
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
