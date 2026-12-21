// The category tree: each root category in a row with its kind, the labeled
// and built-in marks and the number of subcategories, and its subcategories
// indented under it, folding away. Every row has its order buttons and the
// menu of its pages. Takes the data as props and reads nothing, so the
// kitchen sink can show it with made-up categories and order buttons that
// never submit.

import { FolderTree, Lock, Tags } from "lucide-react";

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Term, TermBadge } from "@/components/ui/term";
import {
  builtinCategoryName,
  categoryKindNames,
  categoryTypeNames,
  subcategoryCountName,
} from "@/i18n/pl";
import type { CategoryNode, CategoryTreeRoot } from "@/lib/catalog/queries";

import { CategoryGroup } from "./category-group";
import {
  CategoryActionsMenu,
  CategoryOrderButtons,
  CategoryOrderButtonsPreview,
} from "./category-row-actions";

function RootHeader({ root }: { root: CategoryTreeRoot }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="fbo-label text-base font-semibold">
          {/* The name of the built-in category, whatever it is called, explains it:
              a button, which the fold of the row leaves to itself. */}
          {root.builtinRole === "refunds" ? (
            <Term term="builtinRefunds">{root.name}</Term>
          ) : (
            root.name
          )}
        </h2>
        {root.builtinRole !== null && (
          <TermBadge term="builtinCategory" variant="secondary">
            <Lock aria-hidden="true" />
            {builtinCategoryName}
          </TermBadge>
        )}
        {root.type === "labeled" && (
          <TermBadge term="categoryType.labeled" variant="outline">
            <Tags aria-hidden="true" />
            {categoryTypeNames.labeled}
          </TermBadge>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        <Term term={`categoryKind.${root.kind}`}>{categoryKindNames[root.kind]}</Term> ·{" "}
        {subcategoryCountName(root.children.length)}
      </p>
    </div>
  );
}

/** The order buttons and the menu of one row. */
function RowActions({
  category,
  index,
  count,
  root,
  preview,
}: {
  category: CategoryNode;
  /** Its place among its siblings, and how many there are. */
  index: number;
  count: number;
  /** A root with its subcategories and built-in role; null for a subcategory. */
  root: CategoryTreeRoot | null;
  preview: boolean;
}) {
  // A subcategory may always move and merge; a root as long as it is not built
  // in and has no subcategories, and to move, has no labels (it stays a root).
  const fixedRoot = root !== null && (root.builtinRole !== null || root.children.length > 0);
  const OrderButtons = preview ? CategoryOrderButtonsPreview : CategoryOrderButtons;
  return (
    <>
      <OrderButtons
        id={category.id}
        name={category.name}
        first={index === 0}
        last={index === count - 1}
      />
      <CategoryActionsMenu
        id={category.id}
        name={category.name}
        takesSubcategories={root !== null && category.type === "standard"}
        labeled={category.type === "labeled"}
        movable={!fixedRoot && category.type === "standard"}
        mergeable={!fixedRoot}
      />
    </>
  );
}

/**
 * Root categories and their subcategories, in the order they are given.
 * `preview` gives order buttons that never submit, for the kitchen sink.
 */
export function CategoryTree({
  tree,
  preview = false,
}: {
  tree: readonly CategoryTreeRoot[];
  preview?: boolean;
}) {
  return (
    <ul aria-label="Drzewo kategorii" className="flex flex-col gap-3">
      {tree.map((root, rootIndex) => (
        <li key={root.id}>
          <CategoryGroup
            name={root.name}
            header={<RootHeader root={root} />}
            actions={
              <RowActions
                category={root}
                index={rootIndex}
                count={tree.length}
                root={root}
                preview={preview}
              />
            }
          >
            {root.children.length > 0 ? (
              <ul aria-label={`Podkategorie: ${root.name}`} className="ml-4 md:ml-7">
                {root.children.map((child, index) => (
                  <li
                    key={child.id}
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-l py-2 pr-2 pl-4"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="fbo-label text-sm font-medium">{child.name}</span>
                      <span className="text-xs text-muted-foreground">
                        <Term term={`categoryKind.${child.kind}`}>
                          {categoryKindNames[child.kind]}
                        </Term>
                      </span>
                    </div>
                    <div className="ml-auto flex items-center gap-1">
                      <RowActions
                        category={child}
                        index={index}
                        count={root.children.length}
                        root={null}
                        preview={preview}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            ) : undefined}
          </CategoryGroup>
        </li>
      ))}
    </ul>
  );
}

export function NoCategories() {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FolderTree aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>Nie ma jeszcze żadnych kategorii</EmptyTitle>
        <EmptyDescription>
          Dodaj pierwszą kategorię główną albo przenieś kategorie ze starej wersji poleceniem{" "}
          <code>npm run legacy:migrate</code>.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** The shape of the tree while it loads: three roots, two with subcategories. */
export function CategoryTreeSkeleton() {
  return (
    <div aria-busy="true" aria-label="Ładowanie kategorii" className="flex flex-col gap-3">
      {[2, 0, 1].map((subcategories, index) => (
        <div key={index}>
          <div className="flex items-center justify-between gap-4 rounded-lg border bg-secondary p-4">
            <div className="flex flex-col gap-2">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-4 w-32" />
            </div>
            {subcategories > 0 && <Skeleton className="h-11 w-24 md:h-10" />}
          </div>
          {subcategories > 0 && (
            <div className="ml-4 md:ml-7">
              {Array.from({ length: subcategories }, (_, child) => (
                <div key={child} className="flex flex-col gap-1.5 border-b border-l px-4 py-3">
                  <Skeleton className="h-4 w-36" />
                  <Skeleton className="h-3 w-16" />
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
