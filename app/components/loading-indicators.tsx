export function LoadingDots() {
  return <span className="vivian-loading-dots" aria-hidden="true"><i /><i /><i /></span>;
}

export function InlineLoading({
  label,
  className = "",
  announce = true,
}: {
  label: string;
  className?: string;
  announce?: boolean;
}) {
  return (
    <p className={`vivian-inline-loading ${className}`} role={announce ? "status" : undefined}>
      <LoadingDots />
      <span>{label}</span>
    </p>
  );
}

export function LoadingPage({ label }: { label: string }) {
  return (
    <main className="vivian-loading-page">
      <h1>Vivian</h1>
      <InlineLoading label={label} />
    </main>
  );
}
