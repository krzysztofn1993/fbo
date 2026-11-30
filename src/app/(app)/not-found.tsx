import { NotFoundContent } from "@/components/not-found-content";

// Catches notFound() from every page of the app shell and, through the
// catch-all route next to it, every unknown address. Only a signed-in user
// gets this far (Proxy sends everyone else to /login), so the page keeps the
// shell and its menu.
export default function NotFound() {
  return <NotFoundContent />;
}
