import { Fragment, type ReactNode } from 'react';
import { parseRich, type RichNode } from '@/lib/richtext';

function renderNodes(nodes: RichNode[]): ReactNode[] {
  return nodes.map((n, i) => {
    switch (n.type) {
      case 'text':
        return <Fragment key={i}>{n.text}</Fragment>;
      case 'b':
        return <strong key={i}>{renderNodes(n.children)}</strong>;
      case 'i':
        return <em key={i}>{renderNodes(n.children)}</em>;
      case 'sub':
        return <sub key={i}>{renderNodes(n.children)}</sub>;
      case 'sup':
        return <sup key={i}>{renderNodes(n.children)}</sup>;
    }
  });
}

/** Renders the tiny markup subset (**b**, *i*, _{sub}, ^{sup}) as React elements. Never raw HTML. */
export function RichText({ text }: { text: string }) {
  return <>{renderNodes(parseRich(text))}</>;
}
