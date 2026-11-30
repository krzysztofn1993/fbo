import { NotFoundContent } from "@/components/not-found-content";

// Catches notFound() from the pages of the app shell that have no
// not-found.tsx of their own (the details of a transaction have one, which
// leads back to the list); an unknown address ends in the catch-all route
// next to it, which shows the same content. Only a signed-in user gets this
// far (Proxy sends everyone else to /login), so the page keeps the shell and
// its menu.
export default function NotFound() {
  return <NotFoundContent />;
}
