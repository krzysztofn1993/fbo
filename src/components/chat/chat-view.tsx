"use client";

// The conversation of the chat page, kept in this browser tab only and never
// stored. A question is posted to `/api/chat` with the earlier questions and
// answers; the answer comes back as a stream of events, one line of JSON each,
// which are applied to its turn as they arrive (`src/lib/chat/ndjson.ts`,
// `conversation.ts`). A response that is no stream is the sign-in page after
// an expired session. "Przerwij" stops the request, "Nowa rozmowa" stops it
// and clears the conversation. Enter sends the question, Shift+Enter adds a
// line. An answer that stored a proposal refreshes the server parts of the
// page once it ends, so the menu counts the new open proposal. The view takes
// its state as props, so the kitchen sink shows each state with made-up turns.

import { Eraser, SendHorizontal, Square } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";

import { Field } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { chatTexts } from "@/i18n/pl";
import {
  applyChatEvent,
  type ChatTurn,
  chatRequest,
  endTurn,
  finishTurn,
  startTurn,
} from "@/lib/chat/conversation";
import { CHAT_QUESTION_MAX_LENGTH } from "@/lib/chat/limits";
import { isChatStream, readChatEvents } from "@/lib/chat/ndjson";

import { ChatMessage } from "./chat-message";
import { ChatEmptyConversation } from "./chat-states";

const CHAT_ENDPOINT = "/api/chat";

/** Whether a response that is no stream came from the sign-in page, after an expired session. */
function isSignInResponse(response: Response): boolean {
  return (
    response.redirected ||
    response.status === 401 ||
    response.status === 403 ||
    (response.headers.get("content-type") ?? "").includes("text/html")
  );
}

type ChatViewProps = {
  turns: readonly ChatTurn[];
  draft: string;
  pending: boolean;
  /** Unfolds "Jak policzono" of every answer at first, for the kitchen sink. */
  evidenceOpen?: boolean;
  /** Unfolds the SQL of every query at first, for the kitchen sink. */
  sqlOpen?: boolean;
  fieldRef?: RefObject<HTMLTextAreaElement | null>;
  onDraftChange: (draft: string) => void;
  onSend: (question: string) => void;
  onAbort: () => void;
  onReset: () => void;
};

function ChatConversationView({
  turns,
  draft,
  pending,
  evidenceOpen,
  sqlOpen,
  fieldRef,
  onDraftChange,
  onSend,
  onAbort,
  onReset,
}: ChatViewProps) {
  const question = draft.trim();
  const canSend = !pending && question !== "";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canSend) {
      onSend(question);
    }
  }

  function sendOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  function chooseExample(example: string) {
    onDraftChange(example);
    fieldRef?.current?.focus();
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {turns.length === 0 ? (
        <ChatEmptyConversation onExample={chooseExample} />
      ) : (
        <ol aria-label={chatTexts.conversationName} className="flex min-w-0 flex-col gap-6">
          {turns.map((turn) => (
            <ChatMessage
              key={turn.id}
              turn={turn}
              evidenceOpen={evidenceOpen}
              sqlOpen={sqlOpen}
            />
          ))}
        </ol>
      )}
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Field label={chatTexts.questionLabel} error={null} note={chatTexts.questionNote}>
          {({ id, describedBy }) => (
            <Textarea
              ref={fieldRef}
              id={id}
              aria-describedby={describedBy}
              name="question"
              rows={2}
              maxLength={CHAT_QUESTION_MAX_LENGTH}
              value={draft}
              onChange={(event) => onDraftChange(event.target.value)}
              onKeyDown={sendOnEnter}
            />
          )}
        </Field>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={!canSend}>
            <SendHorizontal aria-hidden="true" data-icon="inline-start" />
            {chatTexts.send}
          </Button>
          {pending && (
            <Button type="button" variant="outline" onClick={onAbort}>
              <Square aria-hidden="true" data-icon="inline-start" />
              {chatTexts.abort}
            </Button>
          )}
          {turns.length > 0 && (
            <Button type="button" variant="ghost" onClick={onReset}>
              <Eraser aria-hidden="true" data-icon="inline-start" />
              {chatTexts.newConversation}
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

/** The chat: the conversation of this tab and the field of the next question. */
export function ChatView() {
  const [turns, setTurns] = useState<readonly ChatTurn[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const request = useRef<AbortController | null>(null);
  const nextId = useRef(1);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const router = useRouter();

  // A request still running when the page is left is stopped.
  useEffect(() => () => request.current?.abort(), []);

  async function send(question: string) {
    const controller = new AbortController();
    request.current = controller;
    const id = nextId.current;
    nextId.current += 1;
    const body = chatRequest(turns, question);
    const update = (change: (turn: ChatTurn) => ChatTurn) =>
      setTurns((current) => current.map((turn) => (turn.id === id ? change(turn) : turn)));

    setTurns((current) => [...current, startTurn(id, question, turns)]);
    setDraft("");
    setPending(true);
    try {
      const response = await fetch(CHAT_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
        signal: controller.signal,
      });
      if (!isChatStream(response.headers.get("content-type")) || response.body === null) {
        update((turn) => endTurn(turn, isSignInResponse(response) ? "session-expired" : "failed"));
        return;
      }
      let proposed = false;
      for await (const event of readChatEvents(response.body)) {
        proposed ||= event.type === "proposal";
        update((turn) => applyChatEvent(turn, event));
      }
      update(finishTurn);
      if (proposed) {
        // The menu counts the open proposals; the conversation stays.
        router.refresh();
      }
    } catch {
      update((turn) => endTurn(turn, controller.signal.aborted ? "aborted" : "failed"));
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(false);
      }
    }
  }

  function abort() {
    request.current?.abort();
  }

  function reset() {
    request.current?.abort();
    request.current = null;
    setPending(false);
    setTurns([]);
    setDraft("");
  }

  return (
    <ChatConversationView
      turns={turns}
      draft={draft}
      pending={pending}
      fieldRef={fieldRef}
      onDraftChange={setDraft}
      onSend={(question) => void send(question)}
      onAbort={abort}
      onReset={reset}
    />
  );
}

const ignore = () => {};

/** The chat in a given state, for the kitchen sink: nothing is sent. */
export function ChatViewPreview({
  turns,
  draft = "",
  evidenceOpen = true,
  sqlOpen = false,
}: {
  turns: readonly ChatTurn[];
  draft?: string;
  evidenceOpen?: boolean;
  sqlOpen?: boolean;
}) {
  return (
    <ChatConversationView
      turns={turns}
      draft={draft}
      pending={turns.some((turn) => turn.status === "pending")}
      evidenceOpen={evidenceOpen}
      sqlOpen={sqlOpen}
      onDraftChange={ignore}
      onSend={ignore}
      onAbort={ignore}
      onReset={ignore}
    />
  );
}
