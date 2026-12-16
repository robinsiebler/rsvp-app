const sanitizeHtml = require('sanitize-html');

// Allow-list for the rich-text description editor. Covers everything the
// admin toolbar can produce (bold/italic/underline, bullet/numbered lists,
// left/center/right alignment via inline style, and links) and nothing else.
const OPTIONS = {
  allowedTags: ['p', 'br', 'div', 'span', 'strong', 'b', 'em', 'i', 'u', 'ul', 'ol', 'li', 'a'],
  allowedAttributes: {
    a: ['href', 'target', 'rel'],
    p: ['style'],
    div: ['style'],
    span: ['style'],
    li: ['style'],
    ul: ['style'],
    ol: ['style']
  },
  allowedStyles: {
    '*': {
      'text-align': [/^left$/, /^right$/, /^center$/, /^justify$/]
    }
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  transformTags: {
    a: sanitizeHtml.simpleTransform('a', { target: '_blank', rel: 'noopener' })
  }
};

function cleanDescriptionHtml(dirty) {
  return sanitizeHtml(dirty || '', OPTIONS).trim();
}

// Plain-text fallback for the non-HTML part of emails: turn block-level
// breaks into newlines, then strip every remaining tag.
function htmlToPlainText(html) {
  if (!html) return '';
  const withBreaks = html
    .replace(/<\/(p|div|li)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n');
  const stripped = sanitizeHtml(withBreaks, { allowedTags: [], allowedAttributes: {} })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
  return stripped.replace(/\n{3,}/g, '\n\n').trim();
}

module.exports = { cleanDescriptionHtml, htmlToPlainText };
