// `GET /api/model-suggestions?transaction=<id>`: whether the app is asking
// the model about one transaction right now (`pending`), its question failed
// a moment ago (`failed`), or neither (`none`), from the memory of this
// process (`model-in-flight.ts`). The card of a suggestion on the details of
// the transaction polls it while it shows the mark. A Route Handler, not a
// Server Action: actions run one at a time per client, so a poll would hold
// up "Zatwierdź podpowiedź".
//
// The session is checked first; without one the browser is sent to `/login`
// (a 307 that `fetch` follows), which the card takes for no answer and stops.
// An address without a valid ID gets a 400 without a body. It reads no
// database and never caches.

import type { NextRequest } from "next/server";
import { z } from "zod";

import { verifySession } from "@/lib/auth/dal";
import { modelSuggestionState } from "@/lib/category-suggestions/model-in-flight";
import type { ModelSuggestionStateResponse } from "@/lib/category-suggestions/model-poll";
import { TransactionIdSchema } from "@/lib/ids";

const QuerySchema = z.object({ transaction: TransactionIdSchema });

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest): Promise<Response> {
  await verifySession();

  const parsed = QuerySchema.safeParse({
    transaction: request.nextUrl.searchParams.get("transaction") ?? undefined,
  });
  if (!parsed.success) {
    return new Response(null, { status: 400, headers: NO_STORE });
  }
  const body: ModelSuggestionStateResponse = {
    state: modelSuggestionState(parsed.data.transaction, Date.now()),
  };
  return Response.json(body, { headers: NO_STORE });
}
