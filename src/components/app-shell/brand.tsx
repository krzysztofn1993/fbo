/** The name of the app at the top of the sidebar and of the phone menu. */
export function Brand() {
  return (
    <div className="flex items-center gap-3">
      <span
        aria-hidden="true"
        className="flex size-8 items-center justify-center rounded-sm border border-sidebar-primary font-heading text-base font-semibold text-sidebar-primary"
      >
        F
      </span>
      <span className="flex flex-col">
        <span className="font-heading text-lg leading-tight font-semibold">FBO</span>
        <span className="text-xs text-muted-foreground">Finanse domowe</span>
      </span>
    </div>
  );
}
