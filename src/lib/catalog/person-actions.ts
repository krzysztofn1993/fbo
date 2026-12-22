"use server";

// The people as Server Actions, for the forms of the people pages: adding a
// person, renaming one and deleting one no account has. Each takes the
// session first, then the database, the form parsed, the write of
// `person-write.ts` and a Polish message. A write that changed something
// refreshes every page, since the name of a person shows on the accounts and
// in the history. Renaming and deleting go back to the list of people, with a
// toast that says what was done (`setRedirectNotice`); adding stays on it with
// a message and an empty form for the next one.
//
// The ID of the person is bound by the form (`action.bind(null, id)`); like
// every other argument it comes from the browser and is parsed here. Nothing
// from the form is logged.
//
// A write that fails (the database down, a query error) is answered like a
// refused one, with a message next to the form, which keeps the typed name;
// nothing is written, because the write runs in one database transaction.

import "server-only";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { verifySession } from "@/lib/auth/dal";
import {
  type PersonActionState,
  personCreatedState,
  personErrorState,
} from "@/lib/catalog/person-action-state";
import { createPerson, deletePerson, renamePerson } from "@/lib/catalog/person-write";
import { getPerson } from "@/lib/catalog/queries";
import { getDb } from "@/lib/db/client";
import { PersonIdSchema } from "@/lib/ids";
import { setRedirectNotice } from "@/lib/redirect-notice-server";
import { tryWrite } from "@/lib/write-attempt";

// A missing field or a file in place of the text is an empty name, which the
// write refuses with its message.
const NameFormSchema = z.object({ name: z.string().catch("") });

function readName(formData: FormData): string {
  return NameFormSchema.parse({ name: formData.get("name") }).name;
}

const PERSON_WRITE_FAILED = "Writing a person failed:";

/** The name of a person shows on several pages, so all of them are refreshed. */
function refreshPages(): void {
  revalidatePath("/", "layout");
}

/** Adds a person. Field: `name`. An error sends the typed name back. */
export async function createPersonAction(
  _prev: PersonActionState,
  formData: FormData,
): Promise<PersonActionState> {
  await verifySession();

  const name = readName(formData);
  const db = getDb();
  if (!db.ok) {
    return personErrorState("database-not-configured", name);
  }
  const result = await tryWrite(() => createPerson(db.db, { name }), PERSON_WRITE_FAILED);
  if (result === null) {
    return personErrorState("write-failed", name);
  }
  if (!result.ok) {
    return personErrorState(result.reason, name);
  }
  refreshPages();
  return personCreatedState(name.trim());
}

/**
 * Renames the person `personId` and goes back to the list of people. Field:
 * `name`. The same name writes nothing and goes back too.
 */
export async function renamePersonAction(
  personId: string,
  _prev: PersonActionState,
  formData: FormData,
): Promise<PersonActionState> {
  await verifySession();

  const name = readName(formData);
  const id = PersonIdSchema.safeParse(personId);
  if (!id.success) {
    return personErrorState("not-found", name);
  }
  const db = getDb();
  if (!db.ok) {
    return personErrorState("database-not-configured", name);
  }
  const result = await tryWrite(
    () => renamePerson(db.db, { id: id.data, name }),
    PERSON_WRITE_FAILED,
  );
  if (result === null) {
    return personErrorState("write-failed", name);
  }
  if (!result.ok) {
    return personErrorState(result.reason, name);
  }
  if (result.changed) {
    refreshPages();
  }
  await setRedirectNotice(
    result.changed ? { kind: "person-saved", name: name.trim() } : { kind: "unchanged" },
  );
  redirect("/people");
}

/**
 * Deletes the person `personId`, when no account has it, and goes back to the
 * list. The form has no fields, so the state and the form data are not read.
 */
export async function deletePersonAction(personId: string): Promise<PersonActionState> {
  await verifySession();

  const id = PersonIdSchema.safeParse(personId);
  if (!id.success) {
    return personErrorState("not-found");
  }
  const db = getDb();
  if (!db.ok) {
    return personErrorState("database-not-configured");
  }
  // Its name for the toast, read before it is gone.
  const found = await tryWrite(
    async () => ({ person: await getPerson(db.db, id.data) }),
    PERSON_WRITE_FAILED,
  );
  if (found === null) {
    return personErrorState("write-failed");
  }
  if (found.person === null) {
    return personErrorState("not-found");
  }
  const { name } = found.person;
  const result = await tryWrite(() => deletePerson(db.db, { id: id.data }), PERSON_WRITE_FAILED);
  if (result === null) {
    return personErrorState("write-failed");
  }
  if (!result.ok) {
    return personErrorState(result.reason);
  }
  refreshPages();
  await setRedirectNotice({ kind: "person-deleted", name });
  redirect("/people");
}
