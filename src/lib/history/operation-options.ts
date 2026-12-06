// The options of the "Operacja" field of the history filters: one group per
// area that has kinds, in the order of `HISTORY_AREAS`, headed by the name of
// the area; first the whole area, then its kinds in the order of the enum. The
// values are those `parseHistoryFilters` reads from `kind`: `area:<area>` and
// `kind:<kind>`. The names come from the caller, since `src/lib/` does not
// import the translations. Imports only packages and relative `.ts` paths.

import { historyEntryKind } from "../db/schema.ts";
import type { SearchGroup } from "../search-options.ts";
import { HISTORY_AREAS, type HistoryArea } from "./areas.ts";
import type { HistoryEntryKind } from "./entries.ts";
import { historyKinds } from "./kinds.ts";

export type HistoryOperationNames = {
  areas: Readonly<Record<HistoryArea, string>>;
  kinds: Readonly<Record<HistoryEntryKind, string>>;
  /** The first option of a group, which chooses every kind of the area. */
  wholeArea: string;
};

/** The value of the "Operacja" field for every kind of `area`. */
export function areaOperationValue(area: HistoryArea): string {
  return `area:${area}`;
}

/** The value of the "Operacja" field for one kind. */
export function kindOperationValue(kind: HistoryEntryKind): string {
  return `kind:${kind}`;
}

/**
 * The groups of the "Operacja" field; an area without kinds has none. The
 * whole area is found by the name of the area, and the field shows that name
 * once it is chosen; a kind is found by its own name.
 */
export function historyOperationOptions(names: HistoryOperationNames): SearchGroup[] {
  return HISTORY_AREAS.flatMap((area) => {
    const kinds = historyEntryKind.enumValues.filter((kind) => historyKinds[kind].area === area);
    if (kinds.length === 0) {
      return [];
    }
    return [
      {
        heading: names.areas[area],
        options: [
          {
            value: areaOperationValue(area),
            label: names.wholeArea,
            searchText: names.areas[area],
            chosenLabel: names.areas[area],
          },
          ...kinds.map((kind) => ({ value: kindOperationValue(kind), label: names.kinds[kind] })),
        ],
      },
    ];
  });
}

/** The value of the "Operacja" field for the area or kind of the filters, or "" for neither. */
export function historyOperationValue(filters: {
  area?: HistoryArea;
  kind?: HistoryEntryKind;
}): string {
  if (filters.kind !== undefined) {
    return kindOperationValue(filters.kind);
  }
  return filters.area === undefined ? "" : areaOperationValue(filters.area);
}
