// The states of the chat page around the conversation: its skeleton, the chat
// not configured, an empty conversation with example questions, and why a
// question got no answer (with the expired session, which leads to the
// sign-in page). Every text comes from `src/i18n/pl.ts`.

import { CircleAlert, CircleSlash, LogIn, MessagesSquare, Settings } from "lucide-react";
import Link from "next/link";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { chatExampleQuestions, chatProblemTexts, chatTexts } from "@/i18n/pl";
import type { ChatTurnProblem } from "@/lib/chat/conversation";

/** The page while the session and the configuration are read. */
export function ChatSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label={chatTexts.title}>
      <Skeleton className="h-48 w-full rounded-xl" />
      <Skeleton className="h-32 w-full rounded-xl" />
    </div>
  );
}

/** The model or the chat database is not configured; names the variables to set. */
export function ChatNotConfigured({ variables }: { variables: readonly string[] }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Settings aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{chatTexts.notConfiguredTitle}</EmptyTitle>
        <EmptyDescription>{chatTexts.notConfiguredDescription}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <ul className="flex flex-col gap-1">
          {variables.map((variable) => (
            <li key={variable}>
              <code className="break-all">{variable}</code>
            </li>
          ))}
        </ul>
      </EmptyContent>
    </Empty>
  );
}

/** A conversation without questions, with example questions that fill in the field. */
export function ChatEmptyConversation({ onExample }: { onExample: (question: string) => void }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <MessagesSquare aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{chatTexts.emptyTitle}</EmptyTitle>
        <EmptyDescription>{chatTexts.emptyDescription}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <ul className="flex w-full flex-col gap-2">
          {chatExampleQuestions.map((question) => (
            <li key={question}>
              <Button
                type="button"
                variant="outline"
                className="h-auto min-h-11 w-full justify-start py-2 text-left whitespace-normal md:min-h-10"
                onClick={() => onExample(question)}
              >
                {question}
              </Button>
            </li>
          ))}
        </ul>
      </EmptyContent>
    </Empty>
  );
}

/** The session expired: the answer came as the sign-in page. */
export function ChatSessionExpired() {
  return (
    <Alert variant="destructive">
      <LogIn aria-hidden="true" />
      <AlertTitle>{chatTexts.sessionExpired}</AlertTitle>
      <AlertDescription>
        <Link href="/login">{chatTexts.signIn}</Link>
      </AlertDescription>
    </Alert>
  );
}

/** Why a question got no answer, or not all of it. */
export function ChatProblem({ problem }: { problem: ChatTurnProblem }) {
  if (problem === "session-expired") {
    return <ChatSessionExpired />;
  }
  if (problem === "aborted") {
    return (
      <Alert>
        <CircleSlash aria-hidden="true" />
        <AlertTitle>{chatProblemTexts.aborted}</AlertTitle>
      </Alert>
    );
  }
  return (
    <Alert variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertTitle>{chatProblemTexts[problem]}</AlertTitle>
    </Alert>
  );
}
