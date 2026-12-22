import { AppMark } from "@/components/app-shell/app-mark";
import { appCaption, appName } from "@/i18n/pl";

/** The logo and the name of the app at the top of the sidebar and of the phone menu. */
export function Brand() {
  return (
    <div className="flex items-center gap-3">
      <AppMark className="size-8 shrink-0 text-sidebar-primary" />
      <span className="flex flex-col">
        <span className="font-heading text-lg leading-tight font-semibold">{appName}</span>
        <span className="text-xs text-muted-foreground">{appCaption}</span>
      </span>
    </div>
  );
}
