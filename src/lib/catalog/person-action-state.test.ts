import { describe, expect, it } from "vitest";

import {
  initialPersonActionState,
  PERSON_IN_USE_MESSAGE,
  PERSON_NAME_TAKEN_MESSAGE,
  personCreatedState,
  personErrorState,
} from "@/lib/catalog/person-action-state";
import { checkPersonName, PERSON_NAME_MAX_LENGTH } from "@/lib/catalog/person-name";

describe("personErrorState", () => {
  it("marks the name for a refused name and sends it back", () => {
    expect(personErrorState("name-taken", "osoba A")).toEqual({
      status: "error",
      message: PERSON_NAME_TAKEN_MESSAGE,
      field: "name",
      name: "osoba A",
    });
    expect(personErrorState("name-required", " ")).toMatchObject({
      field: "name",
      message: "Podaj nazwę osoby.",
    });
    expect(personErrorState("name-too-long")).toEqual({
      status: "error",
      message: `Nazwa może mieć najwyżej ${PERSON_NAME_MAX_LENGTH} znaków.`,
      field: "name",
    });
  });

  it("names no field for a problem of the person or of the write", () => {
    for (const problem of ["not-found", "in-use", "database-not-configured", "write-failed"] as const) {
      expect(personErrorState(problem), problem).not.toHaveProperty("field");
    }
    expect(personErrorState("in-use")).toEqual({ status: "error", message: PERSON_IN_USE_MESSAGE });
  });

  it("sends back at most one character past the limit", () => {
    const state = personErrorState("name-too-long", "x".repeat(5000));
    expect(state.status === "error" ? state.name : undefined).toHaveLength(
      PERSON_NAME_MAX_LENGTH + 1,
    );
  });
});

describe("the other states", () => {
  it("start idle and name the added person", () => {
    expect(initialPersonActionState).toEqual({ status: "idle" });
    expect(personCreatedState("osoba A")).toEqual({
      status: "saved",
      message: "Dodano osobę „osoba A”.",
    });
  });
});

describe("checkPersonName", () => {
  it("trims the name and refuses an empty one and one past the limit", () => {
    expect(checkPersonName("  osoba A ")).toEqual({ ok: true, name: "osoba A" });
    expect(checkPersonName(" \t ")).toEqual({ ok: false, reason: "name-required" });
    expect(checkPersonName("x".repeat(PERSON_NAME_MAX_LENGTH))).toMatchObject({ ok: true });
    expect(checkPersonName("x".repeat(PERSON_NAME_MAX_LENGTH + 1))).toEqual({
      ok: false,
      reason: "name-too-long",
    });
  });
});
