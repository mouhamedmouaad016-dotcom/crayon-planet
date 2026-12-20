import { extractUrls } from '../lib/text';

// يعرض نص الوصف كما هو (مع فواصل الأسطر) لكن يحوّل أي رابط فيه إلى رابط
// قابل للضغط. لا نستخدم dangerouslySetInnerHTML: النص يمر عبر React كنص
// آمن، والروابط تُبنى كعناصر <a> حقيقية فقط.
export default function LinkifiedText({ text, className }) {
  const clean = String(text ?? '');
  const urls = extractUrls(clean);
  if (!urls.length) return <p className={className}>{clean}</p>;

  const parts = [];
  let rest = clean;
  let key = 0;
  for (const url of urls) {
    const idx = rest.indexOf(url);
    if (idx === -1) continue;
    if (idx > 0) parts.push(<span key={key++}>{rest.slice(0, idx)}</span>);
    parts.push(
      <a
        key={key++}
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        dir="ltr"
        className="text-brand-blue font-bold underline break-all"
      >
        {url}
      </a>
    );
    rest = rest.slice(idx + url.length);
  }
  if (rest) parts.push(<span key={key++}>{rest}</span>);

  return <p className={className}>{parts}</p>;
}
