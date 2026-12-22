// Made-up tags for the kitchen sink: one of each colour of the palette, named
// as its colour; a name of the longest length; and the tags of the field and
// of the card "Tagi" of a transaction, with a refused name.

import { tagColorNames } from "@/i18n/pl";
import { TagIdSchema } from "@/lib/ids";
import { TAG_COLORS, type TagColor } from "@/lib/tags/colors";
import type { TagSummary } from "@/lib/tags/queries";
import {
  type TransactionTagsActionState,
  transactionTagsErrorState,
} from "@/lib/tags/tag-action-state";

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
