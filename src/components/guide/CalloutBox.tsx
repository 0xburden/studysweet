import { RichText } from './RichText';

/** Tinted box with a primary border and ✓ bullets. */
export function CalloutBox({ title, bullets }: { title: string; bullets: string[] }) {
  return (
    <aside className="g-callout">
      <h3>{title}</h3>
      <ul>
        {bullets.map((b, i) => (
          <li key={i}>
            <RichText text={b} />
          </li>
        ))}
      </ul>
    </aside>
  );
}
