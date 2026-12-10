// Plain-text preview (txt, md, json, xml, log). Rendered as React text inside
// <pre>, so markup in the file is shown, never interpreted.
export default function TextPreview({ bytes }: { bytes: ArrayBuffer }) {
  const text = new TextDecoder('utf-8').decode(bytes);
  return (
    <pre className="h-full overflow-auto p-4 text-xs leading-relaxed font-mono whitespace-pre-wrap break-words text-ink-100">{text}</pre>
  );
}
