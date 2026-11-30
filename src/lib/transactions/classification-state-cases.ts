// The cases of the classification state rule, shared by the unit test of
// `classificationState` and the parity test of its SQL twin, so that a new
// case covers both definitions at once. Made-up amounts only.
//
// Imports nothing but relative `.ts` paths, like the rule it describes.

import type { ClassificationState, ClassifiedPart } from "./classification-state.ts";

export type ClassificationStateCase = {
  name: string;
  amountMinor: bigint;
  parts: ClassifiedPart[];
  expected: ClassificationState;
};

const large = 2n ** 62n;

export const CLASSIFICATION_STATE_CASES: readonly ClassificationStateCase[] = [
  {
    name: "is unclassified without parts",
    amountMinor: -1250n,
    parts: [],
    expected: "unclassified",
  },
  {
    name: "is unclassified without parts, even for a zero amount",
    amountMinor: 0n,
    parts: [],
    expected: "unclassified",
  },
  {
    name: "is approved when its one approved part matches the amount",
    amountMinor: -1250n,
    parts: [{ amountMinor: -1250n, approved: true }],
    expected: "approved",
  },
  {
    name: "is approved when every part is approved and the parts sum to the amount",
    amountMinor: 4000n,
    parts: [
      { amountMinor: 2500n, approved: true },
      { amountMinor: 1500n, approved: true },
    ],
    expected: "approved",
  },
  {
    name: "needs review when a single part is not approved",
    amountMinor: -1250n,
    parts: [{ amountMinor: -1250n, approved: false }],
    expected: "needs_review",
  },
  {
    name: "needs review when an approved part does not match the amount",
    amountMinor: -1250n,
    parts: [{ amountMinor: -1249n, approved: true }],
    expected: "needs_review",
  },
  {
    name: "needs review when approved parts sum to more than the amount",
    amountMinor: 4000n,
    parts: [
      { amountMinor: 2500n, approved: true },
      { amountMinor: 1600n, approved: true },
    ],
    expected: "needs_review",
  },
  {
    name: "compares signs: a negative amount is not matched by a positive part",
    amountMinor: -1250n,
    parts: [{ amountMinor: 1250n, approved: true }],
    expected: "needs_review",
  },
  {
    name: "compares signs: negative parts match a negative amount",
    amountMinor: -1250n,
    parts: [
      { amountMinor: -1000n, approved: true },
      { amountMinor: -250n, approved: true },
    ],
    expected: "approved",
  },
  {
    name: "needs review when one of several parts is not approved",
    amountMinor: -3000n,
    parts: [
      { amountMinor: -1000n, approved: true },
      { amountMinor: -1000n, approved: false },
      { amountMinor: -1000n, approved: true },
    ],
    expected: "needs_review",
  },
  {
    name: "is approved beyond the safe integer range when the sum is exact",
    amountMinor: large + 1n,
    parts: [
      { amountMinor: large, approved: true },
      { amountMinor: 1n, approved: true },
    ],
    expected: "approved",
  },
  {
    name: "needs review beyond the safe integer range when the sum is off by one",
    amountMinor: large,
    parts: [
      { amountMinor: large, approved: true },
      { amountMinor: 1n, approved: true },
    ],
    expected: "needs_review",
  },
];
