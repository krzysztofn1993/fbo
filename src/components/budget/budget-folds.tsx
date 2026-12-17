"use client";

// Which parts of the budget page are folded, with the button that folds and
// unfolds a part and the region that hides it.
//
// `BudgetFoldsProvider` starts from the keys the server read from the cookie
// (`src/lib/budget/folds.ts`), so the first render in the browser matches the
// server's HTML and nothing flashes. Each toggle writes the cookie from the
// browser when `remember` is set (the page), as one change on the cookie as
// it is then, so two tabs keep each other's choices; the kitchen sink shows
// folded samples without writing anything.
//
// A link to `#pula` (the balance forms of the pool, from the month overview)
// shows the pool unfolded for that visit only, without writing the cookie: the
// server cannot see the hash, so it is read here through
// `useSyncExternalStore`, `false` on the server and while hydrating, then the
// hash of the address. The first toggle of the pool ends that, starting from
// what is shown, and is written as any other, until Next hides the page.
//
// The pool and the read-only plan also render on the server, where React has
// no context: they never call `useBudgetFold` and place `FoldToggle`,
// `FoldNameToggle`, `FixedListsToggle`, `FoldRegion` and `FoldRow` around the
// parts they fold. Outside a provider every part is open and a toggle does nothing.

import { ChevronDown, ChevronRight, ChevronUp } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";

import { BUDGET_POOL_ID } from "@/components/month-overview/month-plan";
import { Button } from "@/components/ui/button";
import { TableRow } from "@/components/ui/table";
import { budgetFoldTexts } from "@/i18n/pl";
import {
  type BudgetFoldKey,
  budgetFoldsCookie,
  readBudgetFoldsCookie,
  toggleBudgetFold,
} from "@/lib/budget/folds";
import { cn } from "@/lib/utils";

type BudgetFolds = {
  isOpen: (key: BudgetFoldKey) => boolean;
  toggle: (key: BudgetFoldKey) => void;
};

const BudgetFoldsContext = createContext<BudgetFolds | null>(null);

const POOL_HASH = `#${BUDGET_POOL_ID}`;

function subscribeToHash(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function addressOpensPool(): boolean {
  return window.location.hash === POOL_HASH;
}

/** The server cannot see the hash; hydration starts from the same. */
function serverOpensPool(): boolean {
  return false;
}

export function BudgetFoldsProvider({
  folded: initial,
  remember,
  children,
}: {
  /** The keys folded to start with, oldest first. */
  folded: readonly BudgetFoldKey[];
  /** Whether a toggle writes the cookie: on the page, not in the kitchen sink. */
  remember: boolean;
  children: ReactNode;
}) {
  const [folded, setFolded] = useState<readonly BudgetFoldKey[]>(initial);
  // Whether the user toggled the pool since the page opened, which ends the
  // unfolding of a link to `#pula`.
  const [poolToggled, setPoolToggled] = useState(false);
  const hashOpensPool = useSyncExternalStore(subscribeToHash, addressOpensPool, serverOpensPool);
  // Next keeps a page left by client navigation hidden with its state
  // (`<Activity>`, `node_modules/next/dist/docs/01-app/02-guides/preserving-ui-state.md`):
  // once hidden, the page's visit is over, so a later link to `#pula` that
  // shows it again unfolds the pool as on a new visit.
  useLayoutEffect(() => () => setPoolToggled(false), []);

  function isOpen(key: BudgetFoldKey): boolean {
    if (key === "pool" && hashOpensPool && !poolToggled) {
      return true;
    }
    return !folded.includes(key);
  }

  function toggle(key: BudgetFoldKey) {
    // From what is shown: a pool opened by the link folds at the first click.
    const fold = isOpen(key);
    // A key folded again moves to the end, so the newest stay under the cap.
    setFolded(toggleBudgetFold(folded, key, fold));
    if (key === "pool") {
      setPoolToggled(true);
    }
    if (remember) {
      // The one change on the cookie as it is now, which another tab of the
      // budget may have written since this page read it.
      const stored = readBudgetFoldsCookie(document.cookie);
      document.cookie = budgetFoldsCookie(toggleBudgetFold(stored, key, fold), {
        secure: window.location.protocol === "https:",
      });
    }
  }

  return (
    <BudgetFoldsContext.Provider value={{ isOpen, toggle }}>{children}</BudgetFoldsContext.Provider>
  );
}

/** Whether a part is open, and the toggle that folds or unfolds it; open outside a provider. */
export function useBudgetFold(key: BudgetFoldKey): { open: boolean; toggle: () => void } {
  const folds = useContext(BudgetFoldsContext);
  if (folds === null) {
    return { open: true, toggle: () => {} };
  }
  return { open: folds.isOpen(key), toggle: () => folds.toggle(key) };
}

/**
 * The button that folds and unfolds a part: "Zwiń" or "Rozwiń", with the name
 * of the part for a screen reader. Of the touch size, and never a submit, as
 * it may sit inside the form of the editor.
 */
export function FoldToggle({
  foldKey,
  name,
  controls,
}: {
  foldKey: BudgetFoldKey;
  /** The name of the part, heard after the verb. */
  name: string;
  /** The ID of the region it shows and hides. */
  controls?: string;
}) {
  const { open, toggle } = useBudgetFold(foldKey);
  const Icon = open ? ChevronUp : ChevronDown;
  const verb = open ? budgetFoldTexts.collapse : budgetFoldTexts.expand;
  return (
    <Button
      type="button"
      variant="outline"
      // The card fill also while expanded: a part starts unfolded, and the
      // outline button's expanded fill is meant for an open menu.
      className="bg-card aria-expanded:bg-card"
      // The verb shown, then the name of the part: "Zwiń: Pula". A hidden
      // span would be read with a space before the colon.
      aria-label={`${verb}: ${name}`}
      aria-expanded={open}
      aria-controls={controls}
      onClick={toggle}
    >
      <Icon aria-hidden="true" data-icon="inline-start" />
      {verb}
    </Button>
  );
}

/**
 * The name of a root category group as the button that folds and unfolds its
 * rows, as the roots of the annual report: a ghost button whose text is the
 * name alone, so the row header or the heading that holds it still reads as
 * the name, with a chevron down while open and right while folded. Of the
 * touch height, and never a submit.
 */
export function FoldNameToggle({
  foldKey,
  name,
  controls,
}: {
  foldKey: BudgetFoldKey;
  name: string;
  /** The ID of the region of the rows it shows and hides. */
  controls: string;
}) {
  const { open, toggle } = useBudgetFold(foldKey);
  const Icon = open ? ChevronDown : ChevronRight;
  return (
    <Button
      type="button"
      variant="ghost"
      aria-expanded={open}
      aria-controls={controls}
      onClick={toggle}
      // The group says it is unfolded by the rows below it, not by a fill.
      className={cn(
        "-ml-2 h-auto min-h-11 justify-start px-2 py-1 text-left whitespace-normal",
        "aria-expanded:bg-transparent aria-expanded:hover:bg-muted md:h-auto md:min-h-10",
      )}
    >
      <Icon aria-hidden="true" data-icon="inline-start" />
      <span className="fbo-label">{name}</span>
    </Button>
  );
}

/**
 * The one button that shows or hides every list of fixed occurrences under the
 * rows of the plan: "Ukryj stałe pozycje pod wierszami" while they show,
 * "Pokaż stałe pozycje pod wierszami" while they are hidden.
 */
export function FixedListsToggle() {
  const { open, toggle } = useBudgetFold("fixed");
  const Icon = open ? ChevronUp : ChevronDown;
  return (
    <Button
      type="button"
      variant="outline"
      // The card fill also while expanded, as `FoldToggle`.
      className="bg-card aria-expanded:bg-card"
      aria-expanded={open}
      onClick={toggle}
    >
      <Icon aria-hidden="true" data-icon="inline-start" />
      {open ? budgetFoldTexts.hideFixed : budgetFoldTexts.showFixed}
    </Button>
  );
}

/**
 * What a part shows by its fold, around children rendered on the server: with
 * `show="open"` the element holds them while the part is open and is `hidden`
 * while it is folded (out of the tab order, its ID kept for `aria-controls`);
 * with `show="folded"` it renders them only while the part is folded (a line
 * of a folded header), and nothing otherwise.
 */
export function FoldRegion({
  foldKey,
  show = "open",
  id,
  className,
  children,
}: {
  foldKey: BudgetFoldKey;
  show?: "open" | "folded";
  id?: string;
  className?: string;
  children: ReactNode;
}) {
  const { open } = useBudgetFold(foldKey);
  if (show === "folded") {
    return open ? null : (
      <div id={id} className={className}>
        {children}
      </div>
    );
  }
  return (
    <div id={id} className={className} hidden={!open}>
      {children}
    </div>
  );
}

/**
 * A row of a table that is `hidden` while its part is folded, around cells
 * rendered on the server, as the rows of the annual report: the rows of a
 * root group stay in the body of its header, which heads them (`rowgroup`).
 */
export function FoldRow({
  foldKey,
  id,
  children,
}: {
  foldKey: BudgetFoldKey;
  /** For the `aria-controls` of the toggle, kept while hidden. */
  id: string;
  children: ReactNode;
}) {
  const { open } = useBudgetFold(foldKey);
  return (
    <TableRow id={id} hidden={!open}>
      {children}
    </TableRow>
  );
}
