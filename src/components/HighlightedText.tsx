import React from 'react';

interface HighlightedTextProps {
  text: string;
  terms: string[];
  className?: string;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const HighlightedText: React.FC<HighlightedTextProps> = ({
  text,
  terms,
  className = '',
}) => {
  const seenLower = new Set<string>();
  const cleanTerms = terms
    .map((t) => t.trim())
    .filter((t) => t.length >= 1)
    .sort((a, b) => b.length - a.length)
    .filter((t) => {
      const lower = t.toLowerCase();
      if (seenLower.has(lower)) return false;
      seenLower.add(lower);
      return true;
    });

  if (!text || cleanTerms.length === 0) {
    return <span className={className}>{text}</span>;
  }

  const pattern = new RegExp(`(${cleanTerms.map(escapeRegExp).join('|')})`, 'gi');
  const parts = text.split(pattern);

  return (
    <span className={className}>
      {parts.map((part, idx) => {
        const lowerPart = part.toLowerCase();
        const isMatch =
          part.length > 0 && cleanTerms.some((term) => lowerPart === term.toLowerCase());
        return isMatch ? (
          <mark
            key={idx}
            className="audit-highlight bg-yellow-200 text-slate-900 px-0.5 rounded-[2px] font-semibold"
          >
            {part}
          </mark>
        ) : (
          <React.Fragment key={idx}>{part}</React.Fragment>
        );
      })}
    </span>
  );
};
