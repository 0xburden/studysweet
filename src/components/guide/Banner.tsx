export function Banner({ title, subtitle }: { title: string; subtitle?: string | null }) {
  return (
    <header className="g-banner">
      <h1>{title}</h1>
      {subtitle ? <p>{subtitle}</p> : null}
    </header>
  );
}
