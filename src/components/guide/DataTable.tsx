import type { ReactNode } from 'react';
import { RichText } from './RichText';

export type Column = { label: string; className?: string };

/** Themed table: header in tableHead, zebra rows, bold first column. Cells are Rich text. */
export function DataTable({
  columns,
  rows,
  caption,
  groupRows,
  rowIds,
}: {
  columns: Array<string | Column>;
  rows: string[][];
  caption?: string | null;
  /** Optional group header rows inserted before the given row index. */
  groupRows?: Map<number, string>;
  /** Optional DOM ids per row (navigation targets). */
  rowIds?: string[];
}) {
  const cols = columns.map((c) => (typeof c === 'string' ? { label: c } : c));
  const body: ReactNode[] = [];
  rows.forEach((row, r) => {
    const group = groupRows?.get(r);
    if (group) {
      body.push(
        <tr key={`g${r}`} className="g-group">
          <td colSpan={cols.length}>{group}</td>
        </tr>,
      );
    }
    body.push(
      <tr key={r} id={rowIds?.[r]}>
        {cols.map((_, c) => (
          <td key={c}>
            <RichText text={row[c] ?? ''} />
          </td>
        ))}
      </tr>,
    );
  });
  return (
    <>
      <div className="g-table-wrap">
        <table className="g-table">
          <thead>
            <tr>
              {cols.map((c, i) => (
                <th key={i} className={c.className}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{body}</tbody>
        </table>
      </div>
      {caption ? (
        <p className="g-caption">
          <RichText text={caption} />
        </p>
      ) : null}
    </>
  );
}
