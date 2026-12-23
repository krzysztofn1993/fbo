import { describe, expect, it } from "vitest";

import { TagIdSchema } from "@/lib/ids";
import { chosenForChange, offeredTags, type SelectionTag, withoutTag } from "@/lib/tags/bulk-tags";

const tag = (n: number, name: string, selectedCount: number): SelectionTag => ({
  id: TagIdSchema.parse(`01900000-0000-7000-8000-00000000000${n}`),
  name,
  color: "tag_1",
  selectedCount,
});

const repair = tag(1, "remont", 0);
const tripB = tag(2, "wyjazd B 2026", 1);
const tripA = tag(3, "wyjazd A", 2);
const tags = [repair, tripB, tripA];

describe("the tags a change offers", () => {
  it("are all to put on, and only those of the chosen transactions to take off", () => {
    expect(offeredTags("add", tags)).toEqual(tags);
    expect(offeredTags("remove", tags)).toEqual([tripB, tripA]);
  });
});

describe("the choice a change takes", () => {
  const choice = { tagIds: [tripB.id, repair.id, tripA.id], newNames: ["wyjazd C"] };

  it("is every chosen tag in Polish order and the new names, to put on", () => {
    expect(chosenForChange("add", choice, tags)).toEqual({
      tags: [repair, tripA, tripB],
      newNames: ["wyjazd C"],
    });
  });

  it("leaves out a tag no chosen transaction has and every new name, to take off", () => {
    expect(chosenForChange("remove", choice, tags)).toEqual({ tags: [tripA, tripB], newNames: [] });
  });

  it("leaves out a tag that is gone", () => {
    expect(chosenForChange("add", choice, [tripA]).tags).toEqual([tripA]);
  });

  it("takes a new name that a tag has by now as that tag, once", () => {
    const made = tag(4, "Wyjazd c", 1);
    const now = [...tags, made];
    expect(chosenForChange("add", choice, now)).toEqual({
      tags: [repair, tripA, tripB, made],
      newNames: [],
    });
    const both = { tagIds: [made.id], newNames: ["wyjazd C"] };
    expect(chosenForChange("add", both, now)).toEqual({ tags: [made], newNames: [] });
    expect(withoutTag(both, made)).toEqual({ tagIds: [], newNames: [] });
  });

  it("loses the tag or the new name taken out of it, and nothing else", () => {
    expect(withoutTag(choice, tripB)).toEqual({
      tagIds: [repair.id, tripA.id],
      newNames: ["wyjazd C"],
    });
    expect(withoutTag(choice, { name: "wyjazd C" })).toEqual({ ...choice, newNames: [] });
  });
});
