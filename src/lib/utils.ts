import { createCn } from "cn/config";

/**
 * Joins class names and resolves Tailwind conflicts (the last class wins).
 * Import it from here, never from the `cn` package: this instance knows the
 * theme's own utilities, which the default one would misread. Without it,
 * `text-page-title` (a font size from `globals.css`) counts as a text colour
 * and is dropped next to `text-muted-foreground`.
 */
export const cn = createCn({
  extend: { classGroups: { "font-size": [{ text: ["page-title", "amount-lead"] }] } },
});
