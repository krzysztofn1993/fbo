// The lookup of a control of a row of the transaction list by the position of
// the row on the page, for what moves the focus once a row has left the list:
// the quick approval (`quick-approval.tsx`) and the panel of the tags of a row
// (`src/components/tags/row-tags.tsx`). A control carries its position in an
// attribute of its kind. The table and the cards of a phone are both in the
// page with the same controls, one of them hidden, so only a shown one counts.

/** The attribute that holds the position, one per kind of control. */
export type RowControlAttribute = "data-quick-approval-index" | "data-row-tags-index";

/** The shown control of a kind at `index` within `container`, or null. */
export function controlAt(
  container: HTMLElement,
  attribute: RowControlAttribute,
  index: number,
): HTMLElement | null {
  const candidates = container.querySelectorAll<HTMLElement>(`[${attribute}="${index}"]`);
  return [...candidates].find((element) => element.getClientRects().length > 0) ?? null;
}

/**
 * The control at `index`, else at the nearest earlier position that has one:
 * two decisions sent one after the other leave the rows fewer than the second
 * remembered.
 */
export function nearestControl(
  container: HTMLElement,
  attribute: RowControlAttribute,
  index: number,
): HTMLElement | null {
  for (let position = index; position >= 0; position -= 1) {
    const control = controlAt(container, attribute, position);
    if (control !== null) {
      return control;
    }
  }
  return null;
}

/**
 * Whether the page has lost the focus, as a disabled button drops it while its
 * action runs and a control that left the page takes it along.
 */
export function focusLost(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}
