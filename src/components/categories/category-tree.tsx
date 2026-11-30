// The category tree: each root category in a row with its kind, the labeled
// mark and the number of subcategories, and its subcategories indented under
// it, folding away. Takes the data as props and reads nothing, so the kitchen
// sink can show it with made-up categories.

import { FolderTree, Tags } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { categoryKindNames, categoryTypeNames, subcategoryCountName } from "@/i18n/pl";
import type { RootCategoryNode } from "@/lib/catalog/queries";

import { CategoryGroup } from "./category-group";

function RootHeader({ root }: { root: RootCategoryNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="fbo-label text-base font-semibold">{root.name}</h2>
        {root.type === "labeled" && (
          <Badge variant="outline">
            <Tags aria-hidden="true" />
            {categoryTypeNames.labeled}
          </Badge>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        {categoryKindNames[root.kind]} · {subcategoryCountName(root.children.length)}
      </p>
    </div>
  );
}

/** Root categories and their subcategories, in the order they are given. */
export function CategoryTree({ tree }: { tree: readonly RootCategoryNode[] }) {
  return (
    <ul aria-label="Drzewo kategorii" className="flex flex-col gap-3">
      {tree.map((root) => (
        <li key={root.id}>
          <CategoryGroup name={root.name} header={<RootHeader root={root} />}>
            {root.children.length > 0 ? (
              <ul aria-label={`Podkategorie: ${root.name}`} className="ml-4 md:ml-7">
                {root.children.map((child) => (
                  <li key={child.id} className="flex flex-col gap-0.5 border-b border-l px-4 py-3">
                    <span className="fbo-label text-sm font-medium">{child.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {categoryKindNames[child.kind]}
                    </span>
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
          Przenieś je ze starej wersji poleceniem <code>npm run legacy:migrate</code>.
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
