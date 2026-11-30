import { notFound } from "next/navigation";

// Any address that no other route matches. Without this route an unknown
// address would end in the root not-found page, outside the app shell; here
// it ends in src/app/(app)/not-found.tsx, inside it. Static routes such as
// /login still take precedence.

// The page only ever throws notFound(), so there is no UI to validate for
// instant navigation; without this the dev server reports the throw as an
// error that prevented the segment from rendering.
export const instant = false;

export default function MissingPage(): never {
  notFound();
}
