import type { AuditSubItem } from '../types/audit';
import { clampString, convertRichTableTokensToReadableText } from './hwpxParser';

export function cleanTextForAi(raw: string): string {
  return convertRichTableTokensToReadableText(raw || '')
    .replace(/\[주\d+\]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function buildCaseSections(params: {
  legalBasis: string;
  findingDetails: string;
  subItems?: AuditSubItem[];
}) {
  return params.subItems && params.subItems.length > 0
    ? params.subItems.map((sub) => ({
        subtitle: sub.subtitle,
        legalBasis: cleanTextForAi(sub.legalBasis),
        findingDetails: cleanTextForAi(sub.findingDetails),
      }))
    : [
        {
          legalBasis: cleanTextForAi(params.legalBasis),
          findingDetails: cleanTextForAi(params.findingDetails),
        },
      ];
}

export async function fetchAiSummaryForCase(params: {
  title: string;
  legalBasis: string;
  findingDetails: string;
  subItems?: AuditSubItem[];
}): Promise<string> {
  const sections = buildCaseSections(params);
  const hasContent = sections.some(
    (s) => s.legalBasis.length > 0 || s.findingDetails.length > 0
  );
  if (!hasContent) {
    return '';
  }

  const res = await fetch('/api/summarize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: params.title,
      sections,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    summary?: string;
    error?: string;
  };

  if (!res.ok || !data.summary) {
    throw new Error(
      data.error || 'AI 핵심요약을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'
    );
  }

  return clampString(data.summary.trim(), 1000);
}

export interface BatchSummaryTarget {
  id: string;
  title: string;
  legalBasis: string;
  findingDetails: string;
  subItems?: AuditSubItem[];
}

export async function fetchAiSummariesBatch(
  targets: BatchSummaryTarget[],
  onProgress?: (done: number, total: number) => void
): Promise<{
  summaries: Map<string, string>;
  errorMessage: string | null;
}> {
  const validTargets = targets
    .map((t) => ({
      id: t.id,
      title: t.title,
      sections: buildCaseSections(t),
    }))
    .filter((t) =>
      t.sections.some((s) => s.legalBasis.length > 0 || s.findingDetails.length > 0)
    );

  const summaries = new Map<string, string>();
  if (validTargets.length === 0) {
    return { summaries, errorMessage: null };
  }

  const chunkSize = 6;
  let done = 0;
  let lastError: string | null = null;

  for (let i = 0; i < validTargets.length; i += chunkSize) {
    if (i > 0) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }

    const chunk = validTargets.slice(i, i + chunkSize);
    try {
      const res = await fetch('/api/summarize-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cases: chunk }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        summaries?: Array<{ id: string; summary: string }>;
        error?: string;
      };

      if (!res.ok || !Array.isArray(data.summaries)) {
        lastError =
          data.error || 'AI 핵심요약 일괄 생성 중 오류가 발생했습니다.';
      } else {
        for (const item of data.summaries) {
          if (item.id && item.summary) {
            summaries.set(item.id, clampString(item.summary.trim(), 1000));
          }
        }
      }
    } catch (err) {
      lastError =
        err instanceof Error
          ? err.message
          : 'AI 핵심요약 요청 중 네트워크 오류가 발생했습니다.';
    } finally {
      done = Math.min(validTargets.length, i + chunk.length);
      onProgress?.(done, validTargets.length);
    }
  }

  return { summaries, errorMessage: lastError };
}
