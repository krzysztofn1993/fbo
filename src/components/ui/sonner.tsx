"use client"

// The toaster of the whole app, mounted once in the root layout: the answers
// of saves shown on top of the page, at the bottom right (sonner puts them on
// the bottom edge, full width, below 600 px), at most three at a time, above
// sheets, popovers and the phone menu (sonner's own z-index). Fitted to the
// theme, dark only, so there is no theme provider.
//
// sonner injects its own unlayered <style> with light and dark colours on
// `[data-sonner-toast][data-styled=true]` and similar selectors, and an
// unlayered rule beats every utility of Tailwind's `utilities` layer whatever
// its specificity. The classes below that replace one of those properties
// therefore carry Tailwind's important modifier (`bg-success!`), which wins
// over any normal declaration, so no colour of sonner shows. Its own
// `prefers-reduced-motion` handling stays.

import type { JSX } from "react"
import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"
import { Toaster as Sonner } from "sonner"

import { toastTexts } from "@/i18n/pl"

function Toaster(): JSX.Element {
  return (
    <Sonner
      theme="dark"
      position="bottom-right"
      visibleToasts={3}
      // sonner sets a font family of its own on the list. A modal sheet turns
      // off the pointer for the whole page but itself, and sonner sets none of
      // its own, so the toasts take it back: a refusal answered in a sheet is
      // still closed with a tap (the sheet ignores a press on a toast).
      className="font-sans! pointer-events-auto!"
      containerAriaLabel={toastTexts.region}
      icons={{
        success: <CircleCheckIcon className="size-4" aria-hidden="true" />,
        info: <InfoIcon className="size-4" aria-hidden="true" />,
        warning: <TriangleAlertIcon className="size-4" aria-hidden="true" />,
        error: <OctagonXIcon className="size-4" aria-hidden="true" />,
        loading: <Loader2Icon className="size-4 animate-spin" aria-hidden="true" />,
        close: <XIcon className="size-4" aria-hidden="true" />,
      }}
      toastOptions={{
        closeButtonAriaLabel: toastTexts.close,
        classNames: {
          // The keyboard focus of a toast itself (sonner removes its outline).
          toast:
            "min-h-14 gap-2! rounded-lg! border-border! py-2! ps-4! pe-2! text-sm! shadow-lg! focus-visible:outline-3! focus-visible:outline-offset-3! focus-visible:outline-ring!",
          default: "bg-popover! text-popover-foreground!",
          success: "bg-success! text-success-foreground!",
          warning: "bg-warning! text-warning-foreground!",
          // The destructive colour is a fill with its own foreground.
          error: "bg-destructive! text-destructive-foreground!",
          // A 44 px touch target on a phone and 40 px from md, as the icon
          // button, in the flow at the end of the toast instead of sonner's
          // small circle over its corner, on the colours of its toast.
          closeButton:
            "static! order-last size-11! shrink-0 transform-none! rounded-md! border-0! bg-transparent! text-current! hover:bg-foreground/10! focus-visible:ring-3! focus-visible:ring-ring/50 md:size-10!",
        },
      }}
    />
  )
}

export { Toaster }
