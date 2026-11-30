import type { Metadata } from "next";

import { NotFoundContent } from "@/components/not-found-content";

// Any address that no other route matches. Without this route an unknown
// address would end in the root not-found page, outside the app shell; here
// it shows the same content as src/app/(app)/not-found.tsx, inside the shell.
// Static routes such as /login still take precedence.
//
// The page renders the content itself instead of calling notFound(), so the
// server sends the shell and the not-found text as HTML and the response
// answers 200, like the details of a missing transaction. notFound() would
// not get there: thrown while the shell is prerendered, it keeps a 404 but
// sends Next's empty error document, which shows nothing until JavaScript
// has rendered it; thrown at request time, inside <Suspense>, the shell
// arrives as HTML but the not-found text is still drawn only in the browser.

export const metadata: Metadata = { robots: { index: false } };

export default function MissingPage() {
  return <NotFoundContent />;
}
