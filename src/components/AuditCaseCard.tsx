import React from 'react';
import {
  ChevronDown,
  ChevronUp,
  Loader2,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import type { AuditCaseRecord } from '../types/audit';
import { HighlightedText } from './HighlightedText';
import { RichAuditContent } from './RichAuditContent';

interface AuditCaseCardProps {
  record: AuditCaseRecord;
  searchTerms: string[];
  isFavorite: boolean;
  isCollapsed: boolean;
  summaryText: string;
  isSummaryLoading: boolean;
  summaryError?: string;
  isSummaryVisible: boolean;
  onToggleFavorite: (id: string) => void;
  onToggleCollapse: (id: string) => void;
  onToggleAiSummary: (record: AuditCaseRecord) => void;
  onRetryAiSummary: (record: AuditCaseRecord) => void;
  onCloseAiSummary: (id: string) => void;
  onKeywordClick: (kw: string) => void;
}

export const AuditCaseCard: React.FC<AuditCaseCardProps> = ({
  record,
  searchTerms,
  isFavorite,
  isCollapsed,
  summaryText,
  isSummaryLoading,
  summaryError,
  isSummaryVisible,
  onToggleFavorite,
  onToggleCollapse,
  onToggleAiSummary,
  onRetryAiSummary,
  onCloseAiSummary,
  onKeywordClick,
}) => {
  const hasSubItems = record.subItems && record.subItems.length > 0;
  const hasFootnotes = record.footnotes && record.footnotes.length > 0;
  const displayFileName = (record.fileName || '').replace(/\.hwpx$/i, '');

  return (
    <article className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs hover:border-blue-900/40 transition-colors">
      {/* Card Header: Deep Navy Gradient Title Banner + Metadata + Actions */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 px-6 sm:px-7 py-5 bg-gradient-to-r from-[#0f1f45] via-[#173268] to-[#1e4489] text-white">
        <div className="space-y-2 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-blue-100/85 tabular-nums">
            <span className="font-mono font-semibold text-sky-200">
              [<HighlightedText text={record.caseNumber || '일련번호: -'} terms={searchTerms} />]
            </span>
            <span aria-hidden="true" className="text-blue-300/50">
              ·
            </span>
            <span className="font-semibold text-white">
              <HighlightedText text={record.category} terms={searchTerms} />
            </span>
            <span aria-hidden="true" className="text-blue-300/50">
              ·
            </span>
            <span>{record.auditYear}년</span>
            <span aria-hidden="true" className="text-blue-300/50">
              ·
            </span>
            <span className="truncate max-w-xs">
              <HighlightedText text={displayFileName} terms={searchTerms} />
            </span>
          </div>

          <h2 className="text-lg sm:text-xl font-semibold text-white tracking-[0.005em] leading-snug">
            <HighlightedText text={record.title} terms={searchTerms} />
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            aria-pressed={isFavorite}
            onClick={() => onToggleFavorite(record.id)}
            title={isFavorite ? '즐겨찾기에서 해제' : '즐겨찾기에 저장'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              isFavorite
                ? 'bg-amber-400/25 border-amber-300/70 text-amber-100 hover:bg-amber-400/35'
                : 'bg-white/10 border-white/20 text-white hover:bg-white/20'
            }`}
          >
            <Star
              className={`w-3.5 h-3.5 ${
                isFavorite ? 'fill-amber-300 text-amber-300' : 'text-amber-200'
              }`}
              aria-hidden="true"
            />
            <span>{isFavorite ? '저장됨' : '즐겨찾기'}</span>
          </button>

          <button
            type="button"
            disabled={isSummaryLoading}
            onClick={() => onToggleAiSummary(record)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 disabled:opacity-70 ${
              isSummaryVisible
                ? 'bg-sky-400/25 border-sky-200/60 text-white'
                : 'bg-white/10 border-white/20 text-white hover:bg-white/20'
            }`}
          >
            {isSummaryLoading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-200" />
                <span>요약 중...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5 text-sky-200" />
                <span>{isSummaryVisible ? '요약 닫기' : 'AI 핵심요약'}</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => onToggleCollapse(record.id)}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-white/10 border border-white/20 rounded-lg hover:bg-white/20 transition-colors whitespace-nowrap shrink-0"
          >
            {isCollapsed ? (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                <span>펼치기</span>
              </>
            ) : (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                <span>접기</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* AI Key Summary Strip */}
      {isSummaryVisible && (
        <div
          className={`px-6 sm:px-7 py-4 bg-blue-50/75 space-y-1.5 ${
            !isCollapsed ? 'border-b border-blue-100' : ''
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-950">
              <Sparkles className="w-3.5 h-3.5 text-blue-800" />
              <span>AI 핵심요약</span>
            </div>
            <button
              type="button"
              onClick={() => onCloseAiSummary(record.id)}
              aria-label="요약 닫기"
              className="p-1 text-slate-500 hover:text-slate-800 rounded hover:bg-blue-100/70 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {isSummaryLoading ? (
            <div className="space-y-1.5 py-0.5 animate-pulse">
              <div className="h-3.5 w-11/12 bg-blue-200/70 rounded" />
              <div className="h-3.5 w-3/4 bg-blue-200/50 rounded" />
            </div>
          ) : summaryError ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-red-700">
              <span>{summaryError}</span>
              <button
                type="button"
                onClick={() => onRetryAiSummary(record)}
                className="px-2.5 py-1 font-medium text-blue-900 bg-white border border-blue-200 rounded hover:bg-blue-50 transition-colors whitespace-nowrap"
              >
                다시 시도
              </button>
            </div>
          ) : (
            <p className="text-sm text-slate-800 leading-relaxed break-words">
              <HighlightedText text={summaryText} terms={searchTerms} />
            </p>
          )}
        </div>
      )}

      {/* Card Body */}
      {!isCollapsed && (
        <div className="p-6 sm:p-7 space-y-6">
          {hasSubItems ? (
            <div className="space-y-6">
              {record.subItems.map((sub, idx) => {
                const num = idx + 1;
                return (
                  <div
                    key={idx}
                    className={
                      idx > 0 ? 'pt-6 border-t border-slate-200 space-y-4' : 'space-y-4'
                    }
                  >
                    <h3 className="text-base font-semibold text-slate-900">
                      <span className="text-blue-900 tabular-nums mr-1.5">
                        소제목 {num}.
                      </span>
                      <HighlightedText text={sub.subtitle} terms={searchTerms} />
                    </h3>

                    <div className="space-y-4 pl-0 sm:pl-3">
                      <section className="space-y-2">
                        <h4 className="text-sm font-semibold text-slate-800">
                          가. 관계법령 및 판단기준
                        </h4>
                        <RichAuditContent
                          text={sub.legalBasis}
                          terms={searchTerms}
                        />
                      </section>

                      <section className="space-y-2 pt-3 border-t border-slate-100">
                        <h4 className="text-sm font-semibold text-slate-800">
                          나. 감사결과 확인된 문제점
                        </h4>
                        <RichAuditContent
                          text={sub.findingDetails}
                          terms={searchTerms}
                        />
                      </section>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-5">
              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  관계법령 및 판단기준
                </h3>
                <RichAuditContent
                  text={record.legalBasis}
                  terms={searchTerms}
                />
              </section>

              <section className="pt-5 border-t border-slate-100 space-y-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  감사결과 확인된 문제점
                </h3>
                <RichAuditContent
                  text={record.findingDetails}
                  terms={searchTerms}
                />
              </section>
            </div>
          )}

          {/* Footnotes (주석) */}
          {hasFootnotes && (
            <section className="pt-5 border-t border-slate-200 space-y-2 bg-slate-50/70 rounded-lg p-4">
              <h3 className="text-xs font-semibold text-slate-600">주석</h3>
              <ol className="space-y-2 text-sm text-slate-700 leading-7">
                {record.footnotes.map((fn, fIdx) => (
                  <li key={fIdx} className="flex items-start gap-2">
                    <span className="font-semibold text-blue-900 tabular-nums shrink-0">
                      {fn.marker}
                    </span>
                    <div className="min-w-0 flex-1">
                      <RichAuditContent text={fn.text} terms={searchTerms} />
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {/* Keywords Footer */}
          {record.keywords && record.keywords.length > 0 && (
            <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-slate-400 mr-1">키워드:</span>
              {record.keywords.map((kw) => (
                <button
                  key={kw}
                  type="button"
                  onClick={() => onKeywordClick(kw)}
                  className="px-2.5 py-0.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-blue-50 hover:text-blue-900 border border-slate-200 rounded transition-colors"
                >
                  #<HighlightedText text={kw} terms={searchTerms} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </article>
  );
};
