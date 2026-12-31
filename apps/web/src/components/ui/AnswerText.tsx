import { Fragment, type ReactNode } from 'react';

const BULLET = /^\s*[*•-]\s+/;

// **bold** is the only inline mark the assistant uses.
const inline = (text: string): ReactNode => text.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : <Fragment key={i}>{part}</Fragment>));

// An AI answer as text, with its "* item" lines shown as a real list. React escapes everything, so the
// model's output can never add markup of its own.
export function AnswerText({ text }: { text: string }) {
  const blocks: { bullets: boolean; lines: string[] }[] = [];
  for (const line of text.split('\n')) {
    const bullets = BULLET.test(line);
    const last = blocks[blocks.length - 1];
    if (last?.bullets === bullets) last.lines.push(line);
    // A blank line between two items does not end the list.
    else if (last?.bullets && !line.trim()) continue;
    else blocks.push({ bullets, lines: [line] });
  }
  return (
    <div className="space-y-2">
      {blocks.map((b, i) => (b.bullets ? (
        <ul key={i} className="list-disc pl-5 space-y-1">
          {b.lines.map((line, j) => <li key={j}>{inline(line.replace(BULLET, ''))}</li>)}
        </ul>
      ) : (
        <p key={i} className="whitespace-pre-wrap">{inline(b.lines.join('\n').trim())}</p>
      )))}
    </div>
  );
}
