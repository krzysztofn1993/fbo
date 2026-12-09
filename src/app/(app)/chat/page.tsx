import { Suspense } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { ChatNotConfigured, ChatSkeleton } from "@/components/chat/chat-states";
import { ChatView } from "@/components/chat/chat-view";
import { DatabaseNotConfigured } from "@/components/database-not-configured";
import { chatTexts } from "@/i18n/pl";
import { verifySession } from "@/lib/auth/dal";
import { readDatabaseUrl } from "@/lib/db/config";
import { getDb } from "@/lib/db/client";
import { readModelConfig } from "@/lib/model/config";

export default function ChatPage() {
  return (
    <>
      <PageHeader title={chatTexts.title} description={chatTexts.description} />
      {/* The session and the configuration are read at request time, inside this boundary. */}
      <Suspense fallback={<ChatSkeleton />}>
        <Chat />
      </Suspense>
    </>
  );
}

/**
 * The variables the chat still needs: those of the model setting with a
 * problem, and `CHAT_DATABASE_URL` when it is missing or invalid. Only names,
 * never values. The rights of the chat role and the place of the model are
 * checked with each question.
 */
function missingChatVariables(): string[] {
  const model = readModelConfig();
  return [
    ...(model.ok ? [] : model.variables),
    ...(readDatabaseUrl("CHAT_DATABASE_URL").ok ? [] : ["CHAT_DATABASE_URL"]),
  ];
}

async function Chat() {
  await verifySession();

  if (!getDb().ok) {
    return <DatabaseNotConfigured />;
  }
  const missing = missingChatVariables();
  if (missing.length > 0) {
    return <ChatNotConfigured variables={missing} />;
  }
  return <ChatView />;
}
