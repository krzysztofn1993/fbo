// The line about the local model on the rules page: off, set up wrong (with
// the variables to fix, never the address of the model), or when the model
// last answered and how many transactions wait for its next pass in the bank
// scheduler.

import { Cpu } from "lucide-react";

import { DateText } from "@/components/date-text";
import { modelStatusTexts } from "@/i18n/pl";

export type ModelStatus =
  | { state: "off" }
  | { state: "misconfigured"; variables: readonly string[] }
  | {
      state: "on";
      /** The day in Poland of the last answer of the model, ISO; null when it never answered. */
      lastAnswerOn: string | null;
      waiting: number;
    };

function StatusLine({ status }: { status: ModelStatus }) {
  switch (status.state) {
    case "off":
      return <span>{modelStatusTexts.off}</span>;
    case "misconfigured":
      return <span className="fbo-label">{modelStatusTexts.misconfigured(status.variables)}</span>;
    case "on":
      return (
        <span>
          {status.lastAnswerOn === null ? (
            modelStatusTexts.neverAnswered
          ) : (
            <>
              {modelStatusTexts.lastAnswer} <DateText value={status.lastAnswerOn} />
            </>
          )}
          {"; "}
          {modelStatusTexts.waiting(status.waiting)}
        </span>
      );
  }
}

export function ModelStatusLine({ status }: { status: ModelStatus }) {
  return (
    <section aria-label={modelStatusTexts.name} className="flex flex-col gap-1 text-sm">
      <p className="flex items-start gap-2">
        <Cpu aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <StatusLine status={status} />
      </p>
      <p className="text-muted-foreground">{modelStatusTexts.note}</p>
    </section>
  );
}
