// Made-up tags for the kitchen sink: one of each colour of the palette, named
// as its colour; a name of the longest length; the tags of the field and of the
// card "Tagi" of a transaction, with a refused name; rows of the list with
// none, one and many tags; the filter by two tags; rows of a trip in two
// currencies; the tags of the page "Tagi" with the states of its forms; and the
// confirmation of a change of the tags of many transactions.

import { tagColorNames } from "@/i18n/pl";
import { TagIdSchema, TransactionIdSchema } from "@/lib/ids";
import type { BulkTagChoice, SelectionTag } from "@/lib/tags/bulk-tags";
import { TAG_COLORS, type TagColor } from "@/lib/tags/colors";
import type { TagSummary, TagWithCount } from "@/lib/tags/queries";
import {
  type BulkTagsActionState,
  bulkTagsErrorState,
  type TagFormActionState,
  tagFormErrorState,
  type TransactionTagsActionState,
  transactionTagsErrorState,
} from "@/lib/tags/tag-action-state";
import { tagsFilter, type TransactionFilters } from "@/lib/transactions/filters";
import type { TransactionListItem } from "@/lib/transactions/queries";

const tag = (n: number, name: string, color: TagColor): TagSummary => ({
  id: TagIdSchema.parse(`01900000-0000-7000-8000-0000000f10${String(n).padStart(2, "0")}`),
  name,
  color,
});

/** The whole palette, in its order. */
export const samplePaletteTags: TagSummary[] = TAG_COLORS.map((color, index) =>
  tag(index + 1, tagColorNames[color], color),
);

/** A name of 60 characters, the most a tag may have. */
export const sampleLongTag = tag(
  20,
  "wyjazd z nazwą na sześćdziesiąt znaków, która się zawija ABC",
  "tag_5",
);

const tripA = tag(21, "wyjazd A", "tag_1");
const tripB = tag(22, "wyjazd B 2026", "tag_2");
const repair = tag(23, "remont", "tag_3");

/** Every tag the field knows. */
export const sampleAllTags: TagSummary[] = [
  repair,
  tripA,
  tripB,
  sampleLongTag,
  tag(24, "wakacje", "tag_4"),
];

/** The tags of a transaction with several, one of them with the long name. */
export const sampleTransactionTags: TagSummary[] = [repair, tripA, tripB, sampleLongTag];

/** The tags of a transaction whose name of another tag was refused. */
export const sampleRefusedTags: TagSummary[] = [tripA];
export const sampleRefusedTagState: TransactionTagsActionState =
  transactionTagsErrorState("name-too-long");

const row = (
  n: number,
  description: string,
  tags: TagSummary[],
  fields: Partial<TransactionListItem> = {},
): TransactionListItem => ({
  id: TransactionIdSchema.parse(
    `01900000-0000-7000-8000-0000000f11${String(n).padStart(2, "0")}`,
  ),
  bookingDate: `2026-03-${String(20 - n).padStart(2, "0")}`,
  description,
  amountMinor: -10n * BigInt(n) - 1000n,
  accountName: "bank 1",
  currency: "PLN",
  state: "approved",
  version: `17735000000001${String(n).padStart(2, "0")}`,
  quickApproval: null,
  parts: [{ categoryName: "Podkategoria 1", parentCategoryName: "Kategoria B" }],
  hasPossibleDuplicate: false,
  categorySuggestion: null,
  reportingScopeOverride: null,
  hasComment: false,
  tags,
  ...fields,
});

/** Rows of the list without tags, with one, and with many next to the marks of a row. */
export const sampleTaggedItems: TransactionListItem[] = [
  row(1, "Zakupy bez tagów", []),
  row(2, "Bilety na pociąg", [tripA]),
  row(3, "Nocleg", sampleTransactionTags, {
    hasComment: true,
    hasPossibleDuplicate: true,
    reportingScopeOverride: "business",
  }),
];

/** The list filtered by two tags. */
export const sampleTagFilters: TransactionFilters = { tags: tagsFilter([tripA.id, tripB.id]) };

/** Rows of a trip in two currencies, with a refund in one and expenses only in the other. */
export const sampleTwoCurrencyItems: TransactionListItem[] = [
  row(4, "Zwrot za nocleg", [tripA], { amountMinor: 45000n }),
  row(5, "Nocleg", [tripA], { amountMinor: -123456n }),
  row(6, "Obiad", [tripA], {
    amountMinor: -4200n,
    accountName: "Ćwiczebne konto",
    currency: "EUR",
  }),
];

/** The page "Tagi": a tag of no transaction, of one, of a few and of many. */
export const samplePageTags: TagWithCount[] = [
  { ...repair, transactionCount: 0 },
  { ...tripB, transactionCount: 1 },
  { ...tripA, transactionCount: 3 },
  { ...sampleLongTag, transactionCount: 30 },
];

/** The tag whose page is shown, its colour free colours stand next to. */
export const sampleEditedTag: TagSummary = tripA;

/** Every colour taken, one of them by two tags and another by three more. */
export const sampleTagsOfEveryColor: TagSummary[] = [
  ...samplePaletteTags,
  tag(25, "remont łazienki", "tag_2"),
  tag(26, "rower", "tag_3"),
  tag(27, "ogród", "tag_3"),
  tag(28, "prezenty", "tag_3"),
];

export const sampleNameTakenState: TagFormActionState = tagFormErrorState("name-taken", {
  name: "Wyjazd b 2026",
});
export const sampleColorTakenState: TagFormActionState = tagFormErrorState("color-taken");

/** Every tag with the number of 3 chosen transactions that have it. */
export const sampleSelectionTags: SelectionTag[] = [
  { ...repair, selectedCount: 0 },
  { ...tripA, selectedCount: 1 },
  { ...tripB, selectedCount: 3 },
  { ...sampleLongTag, selectedCount: 0 },
];

/** Two tags there are and a new one, to put on. */
export const sampleAddedTags: BulkTagChoice = {
  tagIds: [tripA.id, sampleLongTag.id],
  newNames: ["wyjazd C"],
};

/** Two tags to take off. */
export const sampleRemovedTags: BulkTagChoice = { tagIds: [tripA.id, tripB.id], newNames: [] };

export const sampleTagGoneState: BulkTagsActionState = bulkTagsErrorState("tag-not-found");
