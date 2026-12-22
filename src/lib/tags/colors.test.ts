import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { TagIdSchema } from "@/lib/ids";
import {
  canTakeTagColor,
  nextTagColor,
  noTagColorFree,
  TAG_COLORS,
  type TagColor,
  tagColorChoices,
} from "@/lib/tags/colors";

const CSS = readFileSync(fileURLToPath(new URL("../../app/globals.css", import.meta.url)), "utf8");

type Triple = [number, number, number];

/** The oklch tokens of the block `selector { … }`, by name, as OKLab. */
function tokensOf(selector: string): Map<string, Triple> {
  const start = CSS.indexOf(`\n${selector} {`);
  const block = CSS.slice(start, CSS.indexOf("\n}", start));
  return new Map(
    [...block.matchAll(/--([\w-]+): oklch\(([\d.]+) ([\d.]+) ([\d.]+)\);/g)].map(
      ([, name, lightness, chroma, hue]) => {
        const angle = (Number(hue) * Math.PI) / 180;
        return [
          name,
          [
            Number(lightness),
            Number(chroma) * Math.cos(angle),
            Number(chroma) * Math.sin(angle),
          ],
        ];
      },
    ),
  );
}

/** OKLab as linear sRGB (the matrices of the CSS Color 4 specification). */
function linearRgb([lightness, a, b]: Triple): Triple {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

function luminance(color: Triple): number {
  const [red, green, blue] = linearRgb(color);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** The contrast ratio of WCAG. */
function contrast(first: Triple, second: Triple): number {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

function distance(first: Triple, second: Triple): number {
  return Math.hypot(...first.map((value, index) => value - second[index]));
}

const THEME = tokensOf(".dark");

function token(name: string): Triple {
  const value = THEME.get(name);
  if (value === undefined) {
    throw new Error(`globals.css has no oklch token --${name} in .dark`);
  }
  return value;
}

const tokenName = (color: TagColor) => color.replace("_", "-");
const PALETTE = TAG_COLORS.map((color) => ({ color, value: token(tokenName(color)) }));

describe("the palette of the tags", () => {
  it("has a token for each of its sixteen colours, the same in both themes, published to Tailwind", () => {
    expect(TAG_COLORS).toHaveLength(16);
    const names = [...TAG_COLORS.map(tokenName), "tag-foreground"];
    for (const selector of [":root", ".dark"]) {
      const tokens = [...tokensOf(selector)].filter(([name]) => name.startsWith("tag-"));
      expect(tokens.map(([name]) => name), selector).toEqual(names);
      expect(tokens, selector).toEqual(names.map((name) => [name, token(name)]));
    }
    for (const name of names) {
      expect(CSS).toContain(`--color-${name}: var(--${name});`);
    }
  });

  it("holds only colours an sRGB screen can show", () => {
    for (const { color, value } of PALETTE) {
      for (const channel of linearRgb(value)) {
        expect(channel, color).toBeGreaterThanOrEqual(-0.001);
        expect(channel, color).toBeLessThanOrEqual(1.001);
      }
    }
  });

  it("keeps every two colours apart", () => {
    PALETTE.forEach((first, index) => {
      for (const second of PALETTE.slice(index + 1)) {
        expect(
          distance(first.value, second.value),
          `${first.color} and ${second.color}`,
        ).toBeGreaterThanOrEqual(0.12);
      }
    });
  });

  it("carries its text and stands out of a card and a popover", () => {
    for (const { color, value } of PALETTE) {
      expect(contrast(value, token("tag-foreground")), color).toBeGreaterThanOrEqual(4.5);
      expect(contrast(value, token("card")), color).toBeGreaterThanOrEqual(3);
      expect(contrast(value, token("popover")), color).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("nextTagColor", () => {
  /** Every colour used `count` times, but those of `other`. */
  const used = (count: number, other: Partial<Record<TagColor, number>> = {}) =>
    new Map(TAG_COLORS.map((color) => [color, other[color] ?? count]));

  it("gives the first free colour in the order of the palette", () => {
    expect(nextTagColor(new Map())).toBe("tag_1");
    expect(nextTagColor(new Map([["tag_1", 1]]))).toBe("tag_2");
    // A colour freed by a deleted tag comes back before the later ones.
    expect(nextTagColor(new Map([["tag_1", 1], ["tag_3", 2]]))).toBe("tag_2");
    expect(nextTagColor(used(1, { tag_16: 0 }))).toBe("tag_16");
  });

  it("gives the least used colour once all are taken, on a tie the first of the palette", () => {
    expect(nextTagColor(used(1))).toBe("tag_1");
    expect(nextTagColor(used(2, { tag_9: 1 }))).toBe("tag_9");
    expect(nextTagColor(used(3, { tag_12: 2, tag_5: 2 }))).toBe("tag_5");
  });
});

describe("canTakeTagColor", () => {
  it("lets only a free colour be taken while there is one, and any once none is", () => {
    const free = new Set(TAG_COLORS.slice(0, -1));
    expect(TAG_COLORS.filter((color) => canTakeTagColor(free, color))).toEqual(["tag_16"]);
    expect(TAG_COLORS.every((color) => canTakeTagColor(new Set(TAG_COLORS), color))).toBe(true);
  });
});

describe("noTagColorFree", () => {
  it("is false for a palette with free colours, also when no tag has any", () => {
    expect(noTagColorFree(new Set())).toBe(false);
    expect(noTagColorFree(new Set(TAG_COLORS.slice(1)))).toBe(false);
    expect(noTagColorFree(new Set(TAG_COLORS))).toBe(true);
  });
});

describe("tagColorChoices", () => {
  const tag = (n: number, name: string, color: TagColor) => ({
    id: TagIdSchema.parse(`01900000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`),
    name,
    color,
  });
  const own = tag(50, "wyjazd A", "tag_1");

  it("names the other tags of a taken colour, which cannot be chosen while one is free", () => {
    const choices = tagColorChoices(own, [
      own,
      tag(51, "wyjazd B", "tag_2"),
      tag(52, "remont", "tag_2"),
    ]);
    expect(choices.map((choice) => choice.color)).toEqual(TAG_COLORS);
    expect(choices.slice(0, 3)).toEqual([
      { color: "tag_1", takenBy: [], available: true },
      { color: "tag_2", takenBy: ["wyjazd B", "remont"], available: false },
      { color: "tag_3", takenBy: [], available: true },
    ]);
  });

  it("keeps the colour of the tag itself available when another tag has it too", () => {
    expect(tagColorChoices(own, [own, tag(51, "wyjazd B", "tag_1")])[0]).toEqual({
      color: "tag_1",
      takenBy: ["wyjazd B"],
      available: true,
    });
  });

  it("makes every colour available once none is free, its own among the taken ones", () => {
    const others = TAG_COLORS.slice(1).map((color, index) => tag(index + 1, color, color));
    const choices = tagColorChoices(own, [own, ...others]);
    expect(choices.every((choice) => choice.available)).toBe(true);
    expect(choices[1].takenBy).toEqual(["tag_2"]);
  });
});
