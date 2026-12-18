import Link from "next/link";
import type { ReactNode } from "react";

import { Term } from "@/components/ui/term";
import type { TermKey } from "@/i18n/pl";

type PageHeaderProps = {
  /** The page title, the only <h1> of the page. */
  title: string;
  /** For a title that is a name of the app's own: the title as the term that explains it. */
  titleTerm?: TermKey;
  /** One line under the title: what the page is for. */
  description?: ReactNode;
  /** A link one level up, for pages below a section (e.g. one transaction). */
  back?: { href: string; label: string };
  /** Page-level actions, at the right on wide screens. */
  actions?: ReactNode;
};

/** The top of every page in the app shell: the title in the heading font. */
export function PageHeader({ title, titleTerm, description, back, actions }: PageHeaderProps) {
  return (
    <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <div className="flex min-w-0 flex-col gap-2">
        {back !== undefined && (
          <Link
            href={back.href}
            // The touch target of a button: 44 px on a phone, 40 px from md.
            className="inline-flex min-h-11 w-fit items-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline md:min-h-10"
          >
            {back.label}
          </Link>
        )}
        <h1 className="font-heading text-page-title font-semibold">
          {titleTerm === undefined ? title : <Term term={titleTerm}>{title}</Term>}
        </h1>
        {description !== undefined && (
          <p className="text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {actions !== undefined && <div className="flex flex-wrap gap-3">{actions}</div>}
    </header>
  );
}
