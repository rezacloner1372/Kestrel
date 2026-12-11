export const APP_NAME = "Kestrel CRM";

/** Product name and the current phase, shown on the placeholder home page. */
export function AppTitle() {
  return (
    <header className="flex flex-col gap-2 text-center">
      <h1 className="text-3xl font-bold">{APP_NAME}</h1>
      <p className="text-zinc-600 dark:text-zinc-400" data-testid="phase">
        فاز ۱: گزارش سفارش و مشتری
      </p>
    </header>
  );
}
