import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

const badgeVariants = cva(
  "group/badge inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-sm border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3!",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a]:hover:bg-primary/80",
        secondary:
          "bg-secondary text-secondary-foreground [a]:hover:bg-secondary/80",
        destructive:
          "bg-destructive text-destructive-foreground [a]:hover:bg-destructive/90",
        outline:
          "border-border text-foreground [a]:hover:bg-muted [a]:hover:text-muted-foreground",
        ghost:
          "hover:bg-muted hover:text-muted-foreground dark:hover:bg-muted/50",
        link: "text-primary underline-offset-4 hover:underline",
        // Domain variants of the theme: the classification states and a
        // possible duplicate. Always with an icon and the full name, never
        // colour alone.
        unclassified:
          "border-dashed border-border bg-state-unclassified text-state-unclassified-foreground",
        needsReview:
          "border-border bg-state-needs-review text-state-needs-review-foreground",
        approved: "border-border bg-state-approved text-state-approved-foreground",
        warning: "border-border bg-warning text-warning-foreground",
        // The reporting scope of an account.
        info: "border-border bg-info text-info-foreground",
        // Where the opening balance of an account comes from: moved over
        // from the old version, entered by hand, computed (dashed: nothing
        // is stored), or none, which needs attention.
        balanceMigrated:
          "border-border bg-balance-migrated text-balance-migrated-foreground",
        balanceManual: "border-border bg-balance-manual text-balance-manual-foreground",
        balanceComputed:
          "border-dashed border-border bg-balance-computed text-balance-computed-foreground",
        balanceMissing: "border-dashed border-border bg-warning text-warning-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span"

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
