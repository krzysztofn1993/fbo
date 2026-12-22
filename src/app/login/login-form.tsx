"use client";

import { Loader2 } from "lucide-react";
import { type FormEvent, useActionState, useId } from "react";

import { useAnswerToast } from "@/components/answer-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Answer } from "@/lib/answer-toast";
import { login } from "@/lib/auth/actions";
import type { LoginState } from "@/lib/auth/actions";

const initialState: LoginState = {};

/** The toast of a sign-in that failed; one that went through leaves the page. */
function loginAnswer(state: LoginState): Answer | null {
  return state.error === undefined ? null : { tone: "error", message: state.error };
}

export function LoginForm() {
  const [state, formAction, pending] = useActionState(login, initialState);
  useAnswerToast(loginAnswer(state), state);

  return <LoginFormView state={state} pending={pending} action={formAction} />;
}

/**
 * The sign-in form with made-up states for the kitchen sink (a refusal shows
 * only as the name typed, since it is said in a toast). It never submits: the
 * fields keep what is typed, and the button does nothing.
 */
export function LoginFormPreview({ state, pending }: { state: LoginState; pending: boolean }) {
  return (
    <LoginFormView
      state={state}
      pending={pending}
      onSubmit={(event) => {
        event.preventDefault();
      }}
    />
  );
}

type LoginFormViewProps = {
  state: LoginState;
  pending: boolean;
  action?: (formData: FormData) => void;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
};

// The error, said in a toast, names neither field: the server sends one
// message for a wrong username and a wrong password, so neither field is
// marked invalid either.
function LoginFormView({ state, pending, action, onSubmit }: LoginFormViewProps) {
  // Several forms can share a page (the kitchen sink), so the IDs are unique.
  const id = useId();
  const usernameId = `${id}-username`;
  const passwordId = `${id}-password`;

  return (
    <form action={action} onSubmit={onSubmit} aria-busy={pending} className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor={usernameId}>Nazwa użytkownika</Label>
        <Input
          id={usernameId}
          name="username"
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          defaultValue={state.username}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={passwordId}>Hasło</Label>
        <Input
          id={passwordId}
          name="password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={256}
        />
      </div>
      <Button type="submit" size="lg" disabled={pending} className="mt-3 w-full">
        {pending && (
          <Loader2
            aria-hidden="true"
            data-icon="inline-start"
            className="animate-spin motion-reduce:animate-none"
          />
        )}
        {pending ? "Logowanie…" : "Zaloguj się"}
      </Button>
    </form>
  );
}
