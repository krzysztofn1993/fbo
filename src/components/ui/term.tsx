"use client"

// A term of the app's own as the trigger of its explanation, from the
// glossary in `src/i18n/pl.ts`, opened where the term is shown: by a tap on a
// phone, by keyboard focus and by mouse hover. Built on the Radix Popover,
// controlled here:
// - hover opens only for a mouse, after a short delay, and leaving closes it
//   after a grace time, in which a move into the panel keeps it open;
// - focus opens only from the keyboard (`:focus-visible`), so the focus a tap
//   gives the button does not open the panel just before the click of the
//   same tap closes it;
// - a click or tap toggles the panel and pins it, so a pinned panel stays open
//   when the mouse leaves;
// - Escape and a press outside close it (Radix), and neither the opening nor
//   the closing moves the focus, so a panel opened by hover while a text field
//   has the focus leaves the focus there, and the panel does not open again
//   from a focus it did not move.
// The accessible name of the button is the visible term only; the explanation
// is its description at all times, from the `aria-description` attribute of
// the button. Never a text node: a text inside the button would join the name
// of a field whose `<label>` holds it, and a hidden element next to it would
// join the text of every cell, row or card around the term. The touch target
// is at least 44 × 44 px from a centred invisible pseudo-element, never
// padding, so the text does not move. Where terms stand closer than that, a
// press on the text of a term opens that term (see `HIT_AREA`).

import * as React from "react"
import { Popover as PopoverPrimitive } from "radix-ui"

import { Badge } from "@/components/ui/badge"
import { termExplanation, type TermKey } from "@/i18n/pl"
import { cn } from "@/lib/utils"

/** How long a mouse rests on a term before its panel opens. */
const HOVER_OPEN_DELAY_MS = 200
/** How long a panel opened by hover stays after the mouse leaves, to reach it. */
const HOVER_CLOSE_DELAY_MS = 250

/** A variant of the badge a `TermBadge` draws. */
export type TermBadgeVariant = NonNullable<React.ComponentProps<typeof Badge>["variant"]>

type OpenedBy = "hover" | "focus" | "pin"

// The hit area is two invisible boxes in two layers shared by all terms:
// - `::after`, centred on the trigger, its own size but at least 44 × 44 px,
//   takes the presses around a short word or a badge. A line of text is lower
//   than that, so it reaches over the lines above and below;
// - `::before`, exactly the trigger, one layer higher (`z-1`), so a press on
//   the text of a term opens it, whatever term's larger box reaches over it.
// For this the trigger makes no stacking context: a `z-index` on it would lift
// its larger box over the text of an earlier term. One goes only on a term, or
// on a wrapper of one, with no other term within reach. The larger box lies in
// the order of the document: over a link that covers a card when the term
// comes after that link; a term before it is raised by its wrapper.
// The text itself is not raised: that changes its anti-aliasing.
const HIT_AREA =
  "relative cursor-help before:absolute before:inset-0 before:z-1 after:absolute after:top-1/2 after:left-1/2 after:size-full after:min-h-11 after:min-w-11 after:-translate-x-1/2 after:-translate-y-1/2"

/**
 * The look of the open panel: the explanation, then the line that depends on
 * the data in the muted colour. The popover draws it, and so can a page that
 * shows the open state in place (the kitchen sink). Narrower than a phone.
 */
function TermPanel({
  term,
  extra,
  className,
  ...props
}: { term: TermKey; extra?: string } & Omit<React.ComponentProps<"div">, "children">) {
  return (
    <div
      data-slot="term-panel"
      className={cn(
        "z-50 flex w-max max-w-72 flex-col gap-1 rounded-lg bg-popover p-2.5 text-left text-sm font-normal whitespace-normal text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden",
        className
      )}
      {...props}
    >
      <p>{termExplanation(term)}</p>
      {extra !== undefined && extra !== "" && <p className="text-muted-foreground">{extra}</p>}
    </div>
  )
}

/** The button of a term with its panel and its description. */
function TermTrigger({
  term,
  extra,
  className,
  children,
}: {
  term: TermKey
  extra?: string
  className?: string
  children: React.ReactNode
}) {
  const [open, setOpen] = React.useState(false)
  // What opened the panel: only a panel opened by hover closes when the mouse
  // leaves, and a click pins it until a second click, Escape or a press outside.
  const openedBy = React.useRef<OpenedBy | null>(null)
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const triggerId = React.useId()

  const clearTimer = React.useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current)
      timer.current = null
    }
  }, [])

  React.useEffect(() => clearTimer, [clearTimer])

  const show = React.useCallback(
    (by: OpenedBy) => {
      clearTimer()
      openedBy.current = by
      setOpen(true)
    },
    [clearTimer]
  )

  const close = React.useCallback(() => {
    clearTimer()
    openedBy.current = null
    setOpen(false)
  }, [clearTimer])

  const later = (delay: number, action: () => void) => {
    clearTimer()
    timer.current = setTimeout(() => {
      timer.current = null
      action()
    }, delay)
  }

  // On the trigger and on the panel, so a move from one to the other keeps it.
  const onPointerEnter = (event: React.PointerEvent) => {
    if (event.pointerType !== "mouse") return
    if (open) {
      clearTimer()
    } else {
      later(HOVER_OPEN_DELAY_MS, () => show("hover"))
    }
  }

  const onPointerLeave = (event: React.PointerEvent) => {
    if (event.pointerType !== "mouse") return
    if (!open) {
      clearTimer()
    } else if (openedBy.current === "hover") {
      later(HOVER_CLOSE_DELAY_MS, close)
    }
  }

  const description = extra ? `${termExplanation(term)} ${extra}` : termExplanation(term)

  return (
    <PopoverPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        // Only Escape and a press or focus outside reach here: the click of
        // the trigger is handled below.
        if (!next) close()
      }}
    >
      <PopoverPrimitive.Trigger
        id={triggerId}
        data-slot="term"
        aria-description={description}
        className={cn(HIT_AREA, className)}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
        onFocus={(event) => {
          if (!open && event.currentTarget.matches(":focus-visible")) show("focus")
        }}
        onClick={(event) => {
          // Skips the toggle of Radix: a click pins an open panel that is
          // not pinned yet (opened by hover or focus), and closes a pinned one.
          event.preventDefault()
          if (open && openedBy.current === "pin") {
            close()
          } else {
            show("pin")
          }
        }}
      >
        {children}
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          asChild
          side="top"
          sideOffset={4}
          collisionPadding={8}
          aria-labelledby={triggerId}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onPointerEnter={onPointerEnter}
          onPointerLeave={onPointerLeave}
        >
          <TermPanel
            term={term}
            extra={extra}
            className="origin-(--radix-popover-content-transform-origin) duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
          />
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}

/** A word of the app's own in text, dotted, as the trigger of its explanation. */
function Term({
  term,
  extra,
  className,
  children,
}: {
  term: TermKey
  extra?: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <TermTrigger
      term={term}
      extra={extra}
      className={cn(
        "inline-block rounded-sm text-start underline decoration-muted-foreground decoration-dotted underline-offset-4",
        className
      )}
    >
      {children}
    </TermTrigger>
  )
}

/** A badge as the trigger of its explanation: it looks as a badge, with a help cursor. */
function TermBadge({
  term,
  variant,
  extra,
  children,
}: {
  term: TermKey
  variant?: TermBadgeVariant
  extra?: string
  children: React.ReactNode
}) {
  return (
    <TermTrigger term={term} extra={extra} className="inline-flex w-fit shrink-0 rounded-sm text-start">
      <Badge variant={variant}>{children}</Badge>
    </TermTrigger>
  )
}

/** A sentence whose parts with a term are its triggers, the rest plain text. */
function TermSentence({ parts }: { parts: ReadonlyArray<{ text: string; term?: TermKey }> }) {
  return (
    <>
      {parts.map((part, index) =>
        part.term === undefined ? (
          <React.Fragment key={index}>{part.text}</React.Fragment>
        ) : (
          <Term key={index} term={part.term}>
            {part.text}
          </Term>
        )
      )}
    </>
  )
}

export { Term, TermBadge, TermPanel, TermSentence }
