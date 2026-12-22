import type { Metadata } from "next";

import { Brand } from "@/components/app-shell/brand";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { appName } from "@/i18n/pl";

import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: `Logowanie — ${appName}` };

// Reads nothing from the request, so the whole page is part of the static
// shell; Proxy sends a signed-in visitor on to the start page. Outside the app
// shell: there is nothing to navigate to before signing in.
export default function LoginPage() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <Brand />
        <Card>
          <CardHeader>
            <h1 className="font-heading text-page-title font-semibold">Logowanie</h1>
            <CardDescription>Zaloguj się kontem administratora.</CardDescription>
          </CardHeader>
          <CardContent>
            <LoginForm />
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
