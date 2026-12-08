// Reads the category layout file: the order of the root categories and of the
// subcategories under each, which root categories take labels instead of
// subcategories, where the built-in refunds go and which old subcategories
// they gather as labels, the accounts to rename or merge, the people the
// accounts belong to, and which old expense subcategories plan refunds in the
// budgets. The file is prepared
// once, outside the repository, from the budget spreadsheet, and is a second
// input of the one-time migration.
//
// Format:
//   { "roots": [ { "name": string, "legacyName"?: string, "type"?: "labeled",
//                  "children"?: string[] }
//              | { "builtin": "refunds", "name"?: string,
//                  "fromSubcategories": { "legacyRoot": string,
//                    "entries": (string | { "legacyName": string, "label": string })[] } } ],
//     "accounts"?: [ { "name": string, "legacyNames": string[], "person"?: string } ],
//     "people"?: string[],
//     "budget"?: { "plannedRefunds": [ { "legacyRoot": string, "legacyName": string,
//                                        "label": string } ] } }
//
// A root entry with "legacyName" matches the old root category of that name
// and gives it "name" instead, which renames it during the migration. The one
// "builtin" entry stands for the built-in refunds category of the new
// database: its place among the roots is the place of the refunds, "name"
// renames them, and each of its entries names an old subcategory of the old
// root category "legacyRoot" whose parts and old classification results move
// into the refunds with a label, the old name as the file spells it or the
// "label" the entry gives, with a capital first letter. Two entries may give
// one label, but in one spelling only. An
// account entry matches the old active accounts named in "legacyNames" and
// makes them one account named "name": one old name renames an account,
// several merge accounts, and an entry whose "name" is its one old name only
// gives the account its person. "people" lists the people the migration
// creates; "person" names the person of an account, one of "people" or a
// person the database already has (such as the starter person). An account
// without a person gets the oldest person of the database. People are compared
// like the other names: regardless of case and surrounding whitespace.
// "budget.plannedRefunds" names old subcategories of expense (by the old name
// of their root and their own old name, matched like the names of
// categories) whose negative budget items are refunds the old budget planned:
// each becomes planned income in the built-in refunds with "label", with a
// capital first letter.
//
// Each field is checked by its own Zod schema, so one bad field does not hide
// the problems of the others and every problem is reported at once.
//
// Loaded by the `legacy:migrate` script under plain `node`, so it imports only
// packages and relative `.ts` paths and uses only erasable syntax.

import { readFile } from "node:fs/promises";

import { z } from "zod";

import { labelKey } from "../catalog/labels.ts";
import { LABEL_MAX_LENGTH, normalizeLabel } from "../transactions/classification-approval.ts";

/** A name after `normalizeCategoryName`; only such names are compared. */
const NormalizedNameSchema = z
  .string()
  .transform((name) => name.trim().replace(/\s+/g, " ").toLocaleLowerCase("pl"))
  .brand<"NormalizedName">();
export type NormalizedName = z.infer<typeof NormalizedNameSchema>;

export type LayoutRoot = {
  /** Spelling from the spreadsheet; the name the new category gets. */
  name: string;
  /** Name of the old root category this entry matches when it differs from `name`. */
  legacyName?: string;
  labeled: boolean;
  /** Subcategory names in spreadsheet order; always empty for a labeled root. */
  children: string[];
};

/** An old subcategory the built-in refunds gather, and the label its parts get. */
export type LayoutGathered = {
  /** Name of the old subcategory, matched like the names of categories. */
  legacyName: string;
  /** The label as the file spells it, trimmed; the old name when the entry gives none. */
  label: string;
};

/** The built-in refunds as the "builtin" entry of the file places them. */
export type LayoutBuiltin = {
  role: "refunds";
  /** The name the built-in category gets, when the entry renames it. */
  name?: string;
  /**
   * The place among the roots: the number of other entries of `roots` before
   * it in the file, so it goes before `roots[before]`.
   */
  before: number;
  /** The old root category whose subcategories it gathers, by its old name. */
  legacyRoot: string;
  /** In file order; at least one. */
  gathered: LayoutGathered[];
};

export type LayoutAccount = {
  /** Name of the new account. */
  name: string;
  /** Names of the old accounts it replaces; at least one. */
  legacyNames: string[];
  /** Name of the person of the account, when the entry gives one. */
  person?: string;
};

/** An old expense subcategory whose negative budget items are planned refunds. */
export type LayoutPlannedRefund = {
  /** Old name of its root category. */
  legacyRoot: string;
  /** Its own old name. */
  legacyName: string;
  /** The label in the built-in refunds, trimmed, with a capital first letter. */
  label: string;
};

/** What the "budget" field of the file says about the old budgets. */
export type LayoutBudget = {
  /** In file order. */
  plannedRefunds: LayoutPlannedRefund[];
};

export type CategoryLayout = {
  /** The root entries but the "builtin" one, in file order. */
  roots: LayoutRoot[];
  /** Present only when the file has a "builtin" entry. */
  builtin?: LayoutBuiltin;
  /** Present only when the file has an "accounts" array. */
  accounts?: LayoutAccount[];
  /** The people to create; present only when the file has a "people" array. */
  people?: string[];
  /** Present only when the file has a "budget" object. */
  budget?: LayoutBudget;
};

export type CategoryLayoutResult =
  | { ok: true; layout: CategoryLayout }
  | { ok: false; problems: string[] };

/** A name in the file: a string with something other than whitespace. */
const NameSchema = z.string().refine((value) => value.trim() !== "");

/** Any JSON object, but not an array; its fields are checked one by one. */
const EntrySchema = z.record(z.string(), z.unknown());

const LAYOUT_FIELDS = {
  roots: z.array(z.unknown()),
  accounts: z.array(z.unknown()).optional(),
  people: z.array(z.unknown()).optional(),
  budget: z.record(z.string(), z.unknown()).optional(),
};

const BUDGET_FIELDS = {
  plannedRefunds: z.array(z.unknown()),
};

const PLANNED_REFUND_FIELDS = {
  legacyRoot: NameSchema,
  legacyName: NameSchema,
  label: NameSchema,
};

const ROOT_FIELDS = {
  name: NameSchema,
  legacyName: NameSchema.optional(),
  type: z.literal("labeled").optional(),
  children: z.array(z.unknown()).optional(),
};

const BUILTIN_FIELDS = {
  builtin: z.literal("refunds"),
  name: NameSchema.optional(),
  fromSubcategories: z.record(z.string(), z.unknown()),
};

/** Fields of a root entry that a "builtin" entry cannot have. */
const NOT_BUILTIN_FIELDS = ["legacyName", "type", "children"] as const;

const GATHER_FIELDS = {
  legacyRoot: NameSchema,
  entries: z.array(z.unknown()).min(1),
};

const GATHERED_FIELDS = {
  legacyName: NameSchema,
  label: NameSchema,
};

const ACCOUNT_FIELDS = {
  name: NameSchema,
  legacyNames: z.array(z.unknown()).min(1),
  person: NameSchema.optional(),
};

function unknownFields(entry: Record<string, unknown>, fields: object): string[] {
  return Object.keys(entry).filter((key) => !Object.hasOwn(fields, key));
}

/**
 * The one name normalization of the migration: trims, collapses inner
 * whitespace to a single space and lowercases with Polish rules. Used both to
 * merge old categories and to match them with the layout file.
 */
export function normalizeCategoryName(name: string): NormalizedName {
  return NormalizedNameSchema.parse(name);
}

/** Parses and checks the layout file contents; reports every problem found. */
export function parseCategoryLayout(text: string): CategoryLayoutResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, problems: ["The category layout file is not valid JSON."] };
  }

  const file = EntrySchema.safeParse(data);
  const rootEntries = file.success ? LAYOUT_FIELDS.roots.safeParse(file.data.roots) : undefined;
  if (!file.success || !rootEntries?.success) {
    return {
      ok: false,
      problems: ['The category layout file must be an object with a "roots" array.'],
    };
  }

  const problems: string[] = [];
  for (const key of unknownFields(file.data, LAYOUT_FIELDS)) {
    problems.push(`The category layout file has an unknown field "${key}".`);
  }
  const roots: LayoutRoot[] = [];
  const rootNames = new Map<NormalizedName, number>();
  // Normalized old name each entry matches → index of the first such entry.
  const matchedNames = new Map<NormalizedName, number>();
  let builtin: LayoutBuiltin | undefined;
  let builtinIndex: number | undefined;

  rootEntries.data.forEach((value, index) => {
    const where = `roots[${index}]`;
    const entry = EntrySchema.safeParse(value);
    if (!entry.success) {
      problems.push(`${where} must be an object.`);
      return;
    }
    if (entry.data.builtin !== undefined) {
      if (builtinIndex !== undefined) {
        problems.push(`${where} is a second "builtin" entry; roots[${builtinIndex}] is the first.`);
        return;
      }
      builtinIndex = index;
      builtin = parseBuiltin(entry.data, where, roots.length, problems);
      const given = BUILTIN_FIELDS.name.safeParse(entry.data.name);
      const name = given.success ? given.data : undefined;
      if (name !== undefined) {
        const normalized = normalizeCategoryName(name);
        const previous = rootNames.get(normalized);
        if (previous === undefined) {
          rootNames.set(normalized, index);
        } else {
          problems.push(`${where} "${name}" repeats the name of roots[${previous}].`);
        }
      }
      return;
    }
    for (const key of unknownFields(entry.data, ROOT_FIELDS)) {
      problems.push(`${where} has an unknown field "${key}".`);
    }

    const name = ROOT_FIELDS.name.safeParse(entry.data.name);
    if (!name.success) {
      problems.push(`${where}.name must be a non-empty string.`);
      return;
    }
    const label = `${where} "${name.data}"`;

    const legacyName = ROOT_FIELDS.legacyName.safeParse(entry.data.legacyName);
    if (!legacyName.success) {
      problems.push(`${label}: "legacyName" must be a non-empty string when present.`);
    }
    const oldName = legacyName.success ? legacyName.data : undefined;

    const type = ROOT_FIELDS.type.safeParse(entry.data.type);
    if (!type.success) {
      problems.push(`${label}: "type" must be "labeled" when present.`);
    }
    const labeled = type.success && type.data === "labeled";
    if (labeled && entry.data.children !== undefined) {
      problems.push(`${label} is labeled, so it cannot have "children".`);
    }

    const normalized = normalizeCategoryName(name.data);
    const previous = rootNames.get(normalized);
    const matchedName = normalizeCategoryName(oldName ?? name.data);
    const earlier = matchedNames.get(matchedName);
    if (previous !== undefined) {
      problems.push(`${label} repeats the name of roots[${previous}].`);
    } else if (earlier !== undefined) {
      problems.push(`${label} matches the same old root category as roots[${earlier}].`);
    } else {
      rootNames.set(normalized, index);
      matchedNames.set(matchedName, index);
    }

    const childNames: string[] = [];
    const children = ROOT_FIELDS.children.safeParse(entry.data.children);
    if (!children.success) {
      problems.push(`${label}: "children" must be an array of names.`);
    } else {
      const seen = new Map<NormalizedName, number>();
      (children.data ?? []).forEach((value, childIndex) => {
        const child = NameSchema.safeParse(value);
        if (!child.success) {
          problems.push(`${label}: children[${childIndex}] must be a non-empty string.`);
          return;
        }
        const childNormalized = normalizeCategoryName(child.data);
        const first = seen.get(childNormalized);
        if (first !== undefined) {
          problems.push(
            `${label}: children[${childIndex}] "${child.data}" repeats the name of children[${first}].`,
          );
          return;
        }
        seen.set(childNormalized, childIndex);
        childNames.push(child.data);
      });
    }

    roots.push({
      name: name.data,
      ...(oldName === undefined ? {} : { legacyName: oldName }),
      labeled,
      children: labeled ? [] : childNames,
    });
  });

  const accounts =
    file.data.accounts === undefined ? undefined : parseAccounts(file.data.accounts, problems);
  const people =
    file.data.people === undefined ? undefined : parsePeople(file.data.people, problems);
  const budget =
    file.data.budget === undefined ? undefined : parseBudget(file.data.budget, problems);

  if (problems.length > 0) {
    return { ok: false, problems };
  }
  return {
    ok: true,
    layout: {
      roots,
      ...(builtin === undefined ? {} : { builtin }),
      ...(accounts === undefined ? {} : { accounts }),
      ...(people === undefined ? {} : { people }),
      ...(budget === undefined ? {} : { budget }),
    },
  };
}

/** Checks the "budget" object; problems go to `problems`. */
function parseBudget(value: unknown, problems: string[]): LayoutBudget {
  const entry = LAYOUT_FIELDS.budget.safeParse(value);
  if (!entry.success || entry.data === undefined) {
    problems.push('"budget" must be an object.');
    return { plannedRefunds: [] };
  }
  for (const key of unknownFields(entry.data, BUDGET_FIELDS)) {
    problems.push(`"budget" has an unknown field "${key}".`);
  }
  const entries = BUDGET_FIELDS.plannedRefunds.safeParse(entry.data.plannedRefunds);
  if (!entries.success) {
    problems.push('"budget.plannedRefunds" must be an array.');
    return { plannedRefunds: [] };
  }

  const plannedRefunds: LayoutPlannedRefund[] = [];
  // Normalized old root and subcategory names → index of the first entry.
  const seen = new Map<string, number>();
  entries.data.forEach((value, index) => {
    const where = `budget.plannedRefunds[${index}]`;
    const item = EntrySchema.safeParse(value);
    if (!item.success) {
      problems.push(`${where} must be an object.`);
      return;
    }
    for (const key of unknownFields(item.data, PLANNED_REFUND_FIELDS)) {
      problems.push(`${where} has an unknown field "${key}".`);
    }
    const legacyRoot = PLANNED_REFUND_FIELDS.legacyRoot.safeParse(item.data.legacyRoot);
    const legacyName = PLANNED_REFUND_FIELDS.legacyName.safeParse(item.data.legacyName);
    const label = PLANNED_REFUND_FIELDS.label.safeParse(item.data.label);
    if (!legacyRoot.success) {
      problems.push(`${where}.legacyRoot must be a non-empty string.`);
    }
    if (!legacyName.success) {
      problems.push(`${where}.legacyName must be a non-empty string.`);
    }
    if (!label.success) {
      problems.push(`${where}.label must be a non-empty string.`);
    }
    if (!legacyRoot.success || !legacyName.success || !label.success) {
      return;
    }
    const normalized = normalizeLabel("labeled", label.data);
    if (!normalized.ok) {
      problems.push(`${where} gives a label longer than ${LABEL_MAX_LENGTH} characters.`);
      return;
    }
    const key = `${normalizeCategoryName(legacyRoot.data)}\u0000${normalizeCategoryName(legacyName.data)}`;
    const first = seen.get(key);
    if (first !== undefined) {
      problems.push(
        `${where} "${legacyRoot.data} / ${legacyName.data}" repeats the old subcategory of ` +
          `budget.plannedRefunds[${first}].`,
      );
      return;
    }
    seen.set(key, index);
    plannedRefunds.push({
      legacyRoot: legacyRoot.data,
      legacyName: legacyName.data,
      label: normalized.label ?? label.data.trim(),
    });
  });
  return { plannedRefunds };
}

/**
 * Checks the "builtin" entry `entry` at `where`, which goes before
 * `roots[before]`; problems go to `problems`, and an entry with any gives
 * undefined.
 */
function parseBuiltin(
  entry: Record<string, unknown>,
  where: string,
  before: number,
  problems: string[],
): LayoutBuiltin | undefined {
  const count = problems.length;
  const role = BUILTIN_FIELDS.builtin.safeParse(entry.builtin);
  if (!role.success) {
    problems.push(`${where}: "builtin" must be "refunds".`);
    return undefined;
  }
  const label = `${where} (built-in "refunds")`;
  for (const key of unknownFields(entry, BUILTIN_FIELDS)) {
    problems.push(
      (NOT_BUILTIN_FIELDS as readonly string[]).includes(key)
        ? `${label} cannot have "${key}": the built-in category is no old root category.`
        : `${label} has an unknown field "${key}".`,
    );
  }
  const name = BUILTIN_FIELDS.name.safeParse(entry.name);
  if (!name.success) {
    problems.push(`${label}: "name" must be a non-empty string when present.`);
  }

  const from = BUILTIN_FIELDS.fromSubcategories.safeParse(entry.fromSubcategories);
  if (!from.success) {
    problems.push(`${label}: "fromSubcategories" must be an object.`);
    return undefined;
  }
  const at = `${label}: fromSubcategories`;
  for (const key of unknownFields(from.data, GATHER_FIELDS)) {
    problems.push(`${at} has an unknown field "${key}".`);
  }
  const legacyRoot = GATHER_FIELDS.legacyRoot.safeParse(from.data.legacyRoot);
  if (!legacyRoot.success) {
    problems.push(`${at}.legacyRoot must be a non-empty string.`);
  }
  const entries = GATHER_FIELDS.entries.safeParse(from.data.entries);
  if (!entries.success) {
    problems.push(`${at}.entries must be a non-empty array.`);
    return undefined;
  }

  const gathered: LayoutGathered[] = [];
  // Normalized old name → index of its entry; label key → its spelling and entry.
  const oldNames = new Map<NormalizedName, number>();
  const labels = new Map<string, { label: string; index: number }>();
  entries.data.forEach((value, index) => {
    const item = `${at}.entries[${index}]`;
    let legacyName: string;
    let given: string;
    if (typeof value === "string") {
      const parsed = GATHERED_FIELDS.legacyName.safeParse(value);
      if (!parsed.success) {
        problems.push(`${item} must be a non-empty string or an object.`);
        return;
      }
      legacyName = parsed.data;
      given = parsed.data;
    } else {
      const object = EntrySchema.safeParse(value);
      if (!object.success) {
        problems.push(`${item} must be a non-empty string or an object.`);
        return;
      }
      for (const key of unknownFields(object.data, GATHERED_FIELDS)) {
        problems.push(`${item} has an unknown field "${key}".`);
      }
      const parsedName = GATHERED_FIELDS.legacyName.safeParse(object.data.legacyName);
      const parsedLabel = GATHERED_FIELDS.label.safeParse(object.data.label);
      if (!parsedName.success) {
        problems.push(`${item}.legacyName must be a non-empty string.`);
      }
      if (!parsedLabel.success) {
        problems.push(`${item}.label must be a non-empty string.`);
      }
      if (!parsedName.success || !parsedLabel.success) {
        return;
      }
      legacyName = parsedName.data;
      given = parsedLabel.data;
    }
    if (given.trim().length > LABEL_MAX_LENGTH) {
      problems.push(`${item} gives a label longer than ${LABEL_MAX_LENGTH} characters.`);
      return;
    }

    const oldName = normalizeCategoryName(legacyName);
    const first = oldNames.get(oldName);
    if (first !== undefined) {
      problems.push(`${item} "${legacyName}" repeats the old subcategory of entries[${first}].`);
      return;
    }
    oldNames.set(oldName, index);
    const spelling = given.trim();
    const other = labels.get(labelKey(spelling));
    if (other !== undefined && other.label !== spelling) {
      problems.push(
        `${item} spells the label "${spelling}", but entries[${other.index}] spells it ` +
          `"${other.label}"; give one label one spelling.`,
      );
      return;
    }
    labels.set(labelKey(spelling), other ?? { label: spelling, index });
    gathered.push({ legacyName, label: spelling });
  });

  if (problems.length > count || !legacyRoot.success || !name.success) {
    return undefined;
  }
  return {
    role: role.data,
    ...(name.data === undefined ? {} : { name: name.data }),
    before,
    legacyRoot: legacyRoot.data,
    gathered,
  };
}

/** Checks the "people" array; problems go to `problems`. */
function parsePeople(value: unknown, problems: string[]): string[] {
  const entries = LAYOUT_FIELDS.people.safeParse(value);
  if (!entries.success) {
    problems.push('"people" must be an array of names.');
    return [];
  }
  const people: string[] = [];
  const seen = new Map<NormalizedName, number>();
  (entries.data ?? []).forEach((entry, index) => {
    const name = NameSchema.safeParse(entry);
    if (!name.success) {
      problems.push(`people[${index}] must be a non-empty string.`);
      return;
    }
    const key = normalizeCategoryName(name.data);
    const first = seen.get(key);
    if (first !== undefined) {
      problems.push(`people[${index}] "${name.data}" repeats the name of people[${first}].`);
      return;
    }
    seen.set(key, index);
    people.push(name.data);
  });
  return people;
}

/** Checks the "accounts" array; problems go to `problems`. */
function parseAccounts(value: unknown, problems: string[]): LayoutAccount[] {
  const accountEntries = LAYOUT_FIELDS.accounts.safeParse(value);
  if (!accountEntries.success) {
    problems.push('"accounts" must be an array.');
    return [];
  }

  const accounts: LayoutAccount[] = [];
  // Normalized new name / old name → index of the first entry that has it.
  const newNames = new Map<NormalizedName, number>();
  const oldNames = new Map<NormalizedName, number>();

  (accountEntries.data ?? []).forEach((value, index) => {
    const where = `accounts[${index}]`;
    const entry = EntrySchema.safeParse(value);
    if (!entry.success) {
      problems.push(`${where} must be an object.`);
      return;
    }
    for (const key of unknownFields(entry.data, ACCOUNT_FIELDS)) {
      problems.push(`${where} has an unknown field "${key}".`);
    }

    const name = ACCOUNT_FIELDS.name.safeParse(entry.data.name);
    if (!name.success) {
      problems.push(`${where}.name must be a non-empty string.`);
      return;
    }
    const label = `${where} "${name.data}"`;

    const normalized = normalizeCategoryName(name.data);
    const previous = newNames.get(normalized);
    if (previous !== undefined) {
      problems.push(`${label} repeats the name of accounts[${previous}].`);
    } else {
      newNames.set(normalized, index);
    }

    const person = ACCOUNT_FIELDS.person.safeParse(entry.data.person);
    if (!person.success) {
      problems.push(`${label}: "person" must be a non-empty string when present.`);
    }
    const personName = person.success ? person.data : undefined;

    const legacyNames = ACCOUNT_FIELDS.legacyNames.safeParse(entry.data.legacyNames);
    if (!legacyNames.success) {
      problems.push(`${label}: "legacyNames" must be a non-empty array of names.`);
      return;
    }
    const names: string[] = [];
    legacyNames.data.forEach((value, nameIndex) => {
      const legacyName = NameSchema.safeParse(value);
      if (!legacyName.success) {
        problems.push(`${label}: legacyNames[${nameIndex}] must be a non-empty string.`);
        return;
      }
      const key = normalizeCategoryName(legacyName.data);
      const first = oldNames.get(key);
      if (first === index) {
        problems.push(`${label} lists the old account "${legacyName.data}" twice.`);
        return;
      }
      if (first !== undefined) {
        problems.push(
          `${label} lists the old account "${legacyName.data}" that accounts[${first}] lists.`,
        );
        return;
      }
      oldNames.set(key, index);
      names.push(legacyName.data);
    });
    accounts.push({
      name: name.data,
      legacyNames: names,
      ...(personName === undefined ? {} : { person: personName }),
    });
  });

  return accounts;
}

/** Reads and parses the layout file at `path`. */
export async function readCategoryLayoutFile(path: string): Promise<CategoryLayoutResult> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    const code = error instanceof Error && "code" in error ? ` (${String(error.code)})` : "";
    return { ok: false, problems: [`Cannot read the category layout file${code}.`] };
  }
  return parseCategoryLayout(text);
}

/** An account of the migration and the person its layout entry names, if any. */
export type AccountPerson = { account: string; person: string | null };

/** What the migration does about people, for the summary. */
export type PeopleReport = {
  /** People of "people" the migration creates, in file order. */
  created: string[];
  /** People of "people" the database already has, by their name there. */
  reused: string[];
  /** Accounts and the people the layout file gives them. */
  assigned: { account: string; person: string }[];
  /** Accounts the layout file gives no person, and the person they get instead. */
  defaulted: { account: string; person: string }[];
  /** People of "people" no account belongs to. */
  unused: string[];
};

export type PeopleResolution<Id> =
  | {
      ok: true;
      /** Names of the people to create, trimmed, in file order. */
      create: string[];
      /**
       * The person of each account, in the order of `accounts`: the ID of a
       * person the database has, or the name of one to create.
       */
      people: ({ existing: Id } | { create: string })[];
      report: PeopleReport;
    }
  | { ok: false; problems: string[] };

/**
 * Resolves the people of the layout file against the people the database
 * already has (`existing`, the oldest first): a person of "people" the
 * database has is not created again, an account gets the person its entry
 * names and, without one, the oldest person of the database. Reports a person
 * named by an account but neither in "people" nor in the database, and an
 * account without a person when the database has none.
 */
export function resolveLayoutPeople<Id>(input: {
  people: readonly string[];
  accounts: readonly AccountPerson[];
  existing: readonly { id: Id; name: string }[];
}): PeopleResolution<Id> {
  const existingByName = new Map<NormalizedName, { id: Id; name: string }>();
  for (const person of input.existing) {
    existingByName.set(normalizeCategoryName(person.name), person);
  }

  const create: string[] = [];
  const reused: string[] = [];
  const listed = new Map<NormalizedName, string>();
  for (const name of input.people) {
    const key = normalizeCategoryName(name);
    const known = existingByName.get(key);
    if (known === undefined) {
      create.push(name.trim());
      listed.set(key, name.trim());
    } else {
      reused.push(known.name);
      listed.set(key, known.name);
    }
  }

  const problems: string[] = [];
  const people: ({ existing: Id } | { create: string })[] = [];
  const assigned: { account: string; person: string }[] = [];
  const defaulted: { account: string; person: string }[] = [];
  const used = new Set<NormalizedName>();
  const fallback = input.existing[0];
  for (const { account, person } of input.accounts) {
    if (person === null) {
      if (fallback === undefined) {
        problems.push(
          `There is no person to assign account "${account}" to: the layout file gives it ` +
            "none and the database has no person.",
        );
        continue;
      }
      people.push({ existing: fallback.id });
      defaulted.push({ account, person: fallback.name });
      continue;
    }
    const key = normalizeCategoryName(person);
    const known = existingByName.get(key);
    const listedName = listed.get(key);
    if (known === undefined && listedName === undefined) {
      problems.push(
        `Layout account "${account}" names the person "${person}", who is neither in ` +
          '"people" nor in the database.',
      );
      continue;
    }
    used.add(key);
    people.push(known === undefined ? { create: listedName ?? person } : { existing: known.id });
    assigned.push({ account, person: known?.name ?? listedName ?? person });
  }

  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const unused = [...listed].filter(([key]) => !used.has(key)).map(([, name]) => name);
  return { ok: true, create, people, report: { created: create, reused, assigned, defaulted, unused } };
}
