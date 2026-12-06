// The state the people actions of `person-actions.ts` give their forms, and
// the Polish message for each outcome. Apart from that module because a
// "use server" file may export async functions only, while a form needs the
// initial state too; and so the messages can be tested without a request.
//
// Loaded by the unit tests and by the browser, so it imports only relative
// `.ts` paths, and from the write module only a type.

import { PERSON_NAME_MAX_LENGTH, type PersonNameProblem } from "./person-name.ts";
import type { DeletePersonResult } from "./person-write.ts";

export type PersonActionState =
  | { status: "idle" }
  | { status: "saved"; message: string }
  | {
      status: "error";
      message: string;
      /** Set when the name is what was refused, for `aria-invalid` and its description. */
      field?: "name";
      /**
       * The name as typed: React resets the fields of a form after its action,
       * so the form shows it again from here.
       */
      name?: string;
    };

export const initialPersonActionState: PersonActionState = { status: "idle" };

/**
 * Why an action did not write: a refusal of the write, no database
 * configured, or the write failing (the database down, a query error).
 */
export type PersonActionProblem =
  | PersonNameProblem
  | Extract<DeletePersonResult, { ok: false }>["reason"]
  | "database-not-configured"
  | "write-failed";

export const PERSON_NAME_REQUIRED_MESSAGE = "Podaj nazwę osoby.";
export const PERSON_NAME_TOO_LONG_MESSAGE = `Nazwa może mieć najwyżej ${PERSON_NAME_MAX_LENGTH} znaków.`;
export const PERSON_NAME_TAKEN_MESSAGE = "Jest już osoba o tej nazwie.";
export const PERSON_NOT_FOUND_MESSAGE = "Nie ma już tej osoby.";
export const PERSON_IN_USE_MESSAGE =
  "Osoba jest przypisana do kont albo transakcji, więc nie można jej usunąć. Usunąć można osobę bez kont i bez transakcji z osobą ustawioną ręcznie.";
/** The text of <DatabaseNotConfigured>. */
export const DATABASE_NOT_CONFIGURED_MESSAGE = "Baza danych nie jest skonfigurowana.";
export const WRITE_FAILED_MESSAGE = "Nie udało się zapisać. Spróbuj ponownie.";

/**
 * The longest name sent back: one character past the limit is enough to show
 * a name that is too long, and a request with a far longer one does not get it
 * all back.
 */
const ECHOED_NAME_MAX_LENGTH = PERSON_NAME_MAX_LENGTH + 1;

function describeProblem(problem: PersonActionProblem): { message: string; field?: "name" } {
  switch (problem) {
    case "name-required":
      return { message: PERSON_NAME_REQUIRED_MESSAGE, field: "name" };
    case "name-too-long":
      return { message: PERSON_NAME_TOO_LONG_MESSAGE, field: "name" };
    case "name-taken":
      return { message: PERSON_NAME_TAKEN_MESSAGE, field: "name" };
    case "not-found":
      return { message: PERSON_NOT_FOUND_MESSAGE };
    case "in-use":
      return { message: PERSON_IN_USE_MESSAGE };
    case "database-not-configured":
      return { message: DATABASE_NOT_CONFIGURED_MESSAGE };
    case "write-failed":
      return { message: WRITE_FAILED_MESSAGE };
  }
}

/**
 * The error state of an action for this problem. `name` is the name typed in
 * the form, sent back as it was (cut after `ECHOED_NAME_MAX_LENGTH`).
 */
export function personErrorState(problem: PersonActionProblem, name?: string): PersonActionState {
  const { message, field } = describeProblem(problem);
  return {
    status: "error",
    message,
    ...(field !== undefined ? { field } : {}),
    ...(name !== undefined ? { name: name.slice(0, ECHOED_NAME_MAX_LENGTH) } : {}),
  };
}

/** The state after a person was added, which empties the form for the next one. */
export function personCreatedState(name: string): PersonActionState {
  return { status: "saved", message: `Dodano osobę „${name}”.` };
}
