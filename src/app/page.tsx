export default function Home() {
  return (
    <main className="grid min-h-svh place-items-center bg-background p-4 sm:p-6">
      <section aria-labelledby="wordmark" className="w-full max-w-xl overflow-hidden rounded-panel border border-border bg-surface">
        <div className="bg-foreground px-8 py-16 text-surface sm:px-12 sm:py-20">
          <h1 id="wordmark" className="text-7xl leading-none font-bold tracking-[-0.075em] sm:text-8xl">
            verbl<span className="text-primary">.</span>
          </h1>
          <p className="mt-4 text-xl">Words into action.</p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-8 py-4 sm:px-12">
          <p className="text-sm font-medium">Project foundation</p>
          <a className="inline-flex min-h-11 items-center text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground" href="/api/v1/health">
            Application health
          </a>
        </div>
      </section>
    </main>
  );
}
