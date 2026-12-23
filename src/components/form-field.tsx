// The pieces the forms of the catalog and of a transaction share: a labeled
// field with its refusal and note, the IDs that tie them together, a choice of
// one of a few as a switch, the spinner of a pending button, and the handler
// that keeps a native list's choice after a refused save.

import { Loader2 } from "lucide-react";
import { type ChangeEvent, type ReactNode, useId, useState } from "react";

import { FieldError } from "@/components/transactions/split-editor";
import { Label } from "@/components/ui/label";
import { Term } from "@/components/ui/term";
import type { TermKey } from "@/i18n/pl";
import { cn } from "@/lib/utils";

/**
 * The spinner at the start of a button while its form is sent; outside a
 * button `className` gives it its size.
 */
export function Spinner({ className }: { className?: string } = {}) {
  return (
    <Loader2
      aria-hidden="true"
      data-icon="inline-start"
      className={cn("animate-spin motion-reduce:animate-none", className)}
    />
  );
}

/**
 * React resets a form after its action to the defaults of its fields, and a
 * list keeps the option it was first shown with as its default: the default
 * follows the choice, so a refused save keeps what was chosen.
 */
export function keepChoice(event: ChangeEvent<HTMLSelectElement>): void {
  for (const option of event.currentTarget.options) {
    option.defaultSelected = option.selected;
  }
}

/**
 * One of two values as radio buttons drawn as one switch, the chosen one
 * filled. Works without JavaScript. React resets a form after its action to
 * the defaults of its fields, and writes those defaults again from the props
 * at every render, so the switch keeps the choice itself and gives it as the
 * default: a refused save keeps what was chosen. Another `defaultValue`, as
 * after a save, replaces the choice.
 */
export function SwitchField<Value extends string>({
  legend,
  name,
  options,
  defaultValue,
  error = null,
  onValueChange,
}: {
  legend: string;
  name: string;
  options: readonly { value: Value; label: string }[];
  defaultValue: Value | null;
  error?: string | null;
  onValueChange?: (value: Value) => void;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  const [choice, setChoice] = useState({ value: defaultValue, given: defaultValue });
  if (choice.given !== defaultValue) {
    setChoice({ value: defaultValue, given: defaultValue });
  }
  return (
    <fieldset
      className="flex min-w-0 flex-col gap-2"
      aria-describedby={error !== null ? errorId : undefined}
    >
      <legend className="mb-2 text-sm leading-none font-medium">{legend}</legend>
      <div
        className={cn(
          "grid h-11 w-full grid-cols-2 gap-1 rounded-lg border border-input p-1 md:h-10 dark:bg-input/30",
          error !== null && "border-destructive ring-3 ring-destructive/20",
        )}
      >
        {options.map(({ value, label }) => (
          <label
            key={value}
            className="flex cursor-pointer items-center justify-center rounded-md px-3 text-base text-muted-foreground transition-colors select-none hover:text-foreground has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50 md:text-sm"
          >
            <input
              type="radio"
              name={name}
              value={value}
              defaultChecked={choice.value === value}
              onChange={() => {
                setChoice({ value, given: defaultValue });
                onValueChange?.(value);
              }}
              className="sr-only"
            />
            {label}
          </label>
        ))}
      </div>
      {error !== null && <FieldError id={errorId}>{error}</FieldError>}
    </fieldset>
  );
}

/** The IDs of a field: its control, its refusal and its note. */
export function useFieldIds(error: string | null, note: boolean) {
  const id = useId();
  const errorId = `${id}-error`;
  const noteId = `${id}-note`;
  const describedBy =
    [error !== null ? errorId : null, note ? noteId : null].filter((part) => part !== null).join(" ") ||
    undefined;
  return { id, errorId, noteId, describedBy };
}

/**
 * A field with its label, its refusal and a note under it; the control gets
 * its ID and the IDs that describe it. `className` replaces the column layout
 * of the field, for one that spans the columns of its form. A label that is a
 * term of the app's own (`term`) is the trigger of its explanation; the label
 * sits next to the control, so the term never becomes the labelled control.
 */
export function Field({
  label,
  term,
  error,
  note,
  className,
  children,
}: {
  label: string;
  term?: TermKey;
  error: string | null;
  note?: ReactNode;
  className?: string;
  children: (control: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode;
}) {
  const { id, errorId, noteId, describedBy } = useFieldIds(error, note !== undefined);
  return (
    <div className={className ?? "flex min-w-0 flex-col gap-2"}>
      <Label htmlFor={id}>{term === undefined ? label : <Term term={term}>{label}</Term>}</Label>
      {children({ id, describedBy, invalid: error !== null })}
      {error !== null && <FieldError id={errorId}>{error}</FieldError>}
      {note !== undefined && (
        <p id={noteId} className="text-sm text-muted-foreground">
          {note}
        </p>
      )}
    </div>
  );
}
