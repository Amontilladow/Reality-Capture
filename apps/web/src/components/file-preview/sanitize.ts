import DOMPurify from 'dompurify';

// Uploaded files are untrusted. Anything turned into HTML (Markdown,
// spreadsheet tables) goes through DOMPurify, and every link that survives is
// forced to open in a new tab without access to this window.
const SAFE_HREF = /^(https?:|mailto:|#)/i;

export function hardenLinks(root: ParentNode) {
  root.querySelectorAll('a').forEach((a) => {
    const href = a.getAttribute('href') ?? '';
    if (!SAFE_HREF.test(href.trim())) {
      a.removeAttribute('href');
      return;
    }
    if (!href.startsWith('#')) {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    }
  });
  // Rendered documents may carry forms or embeds; none of them belong in a preview.
  root.querySelectorAll('script, iframe, object, embed, form').forEach((el) => el.remove());
}

export function sanitizeHtml(html: string): string {
  const clean = DOMPurify.sanitize(html, {
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe', 'object', 'embed'],
    FORBID_ATTR: ['style'],
  });
  const tpl = document.createElement('template');
  tpl.innerHTML = clean;
  hardenLinks(tpl.content);
  return tpl.innerHTML;
}
