import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  Loader2,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { AUDIT_CATEGORIES, type AuditCaseRecord } from '../types/audit';
import { generateSampleHwpxBlob } from '../lib/hwpxParser';
import { fetchAiSummaryForCase } from '../lib/aiSummaryClient';
import { HighlightedText } from './HighlightedText';
import { RichAuditContent } from './RichAuditContent';

interface SearchPortalProps {
  cases: AuditCaseRecord[];
  isLoading: boolean;
  isAdmin: boolean;
  onNavigateAdmin: () => void;
}

export const SearchPortal: React.FC<SearchPortalProps> = ({
  cases,
  isLoading,
  isAdmin,
  onNavigateAdmin,
}) => {
  const [inputText, setInputText] = useState('');
  const [queryText, setQueryText] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('전체');
  const [selectedYear, setSelectedYear] = useState<string>('전체');
  const [sortBy, setSortBy] = useState<'relevance' | 'year' | 'title'>('relevance');
  const [summaryById, setSummaryById] = useState<Record<string, string>>({});
  const [summaryLoadingIds, setSummaryLoadingIds] = useState<Record<string, boolean>>({});
  const [summaryErrorById, setSummaryErrorById] = useState<Record<string, string>>({});
  const [summaryVisibleIds, setSummaryVisibleIds] = useState<Record<string, boolean>>({});
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});

  const searchTerms = useMemo(
    () =>
      queryText
        .trim()
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length > 0),
    [queryText]
  );

  const availableYears = useMemo(() => {
    return Array.from(new Set(cases.map((c) => c.auditYear))).sort((a, b) => b - a);
  }, [cases]);

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    map.set('전체', cases.length);
    for (const cat of AUDIT_CATEGORIES) {
      map.set(cat, 0);
    }
    for (const c of cases) {
      map.set(c.category, (map.get(c.category) || 0) + 1);
    }
    return map;
  }, [cases]);

  const hasActiveFilters =
    queryText.trim() !== '' || selectedCategory !== '전체' || selectedYear !== '전체';

  const filteredCases = useMemo(() => {
    if (!hasActiveFilters) return [];
    const lowerTerms = searchTerms.map((t) => t.toLowerCase());

    const scored = cases
      .filter((item) => {
        if (selectedCategory !== '전체' && item.category !== selectedCategory) return false;
        if (selectedYear !== '전체' && String(item.auditYear) !== selectedYear) return false;
        if (lowerTerms.length === 0) return true;

        const subText = (item.subItems || [])
          .map((s) => `${s.subtitle} ${s.legalBasis} ${s.findingDetails}`)
          .join(' ');
        const noteText = (item.footnotes || [])
          .map((n) => `${n.marker} ${n.text}`)
          .join(' ');

        const haystack =
          item.searchText ||
          `${item.caseNumber} ${item.title} ${item.category} ${item.legalBasis} ${item.findingDetails} ${subText} ${noteText} ${(item.keywords || []).join(' ')}`.toLowerCase();

        return lowerTerms.every((term) => haystack.includes(term));
      })
      .map((item) => {
        let score = 0;
        if (lowerTerms.length > 0) {
          const titleLower = item.title.toLowerCase();
          const kwLower = (item.keywords || []).join(' ').toLowerCase();
          for (const term of lowerTerms) {
            if (titleLower.includes(term)) score += 10;
            if (kwLower.includes(term)) score += 6;
            if (item.legalBasis.toLowerCase().includes(term)) score += 3;
            if (item.findingDetails.toLowerCase().includes(term)) score += 3;
            score += 1;
          }
        }
        return { item, score };
      });

    scored.sort((a, b) => {
      if (sortBy === 'relevance' && lowerTerms.length > 0 && b.score !== a.score) {
        return b.score - a.score;
      }
      if (sortBy === 'title') {
        return a.item.title.localeCompare(b.item.title, 'ko');
      }
      if (b.item.auditYear !== a.item.auditYear) {
        return b.item.auditYear - a.item.auditYear;
      }
      const aSerial = Number(a.item.caseNumber.match(/\d+/)?.[0] || 0);
      const bSerial = Number(b.item.caseNumber.match(/\d+/)?.[0] || 0);
      if (aSerial && bSerial && aSerial !== bSerial) {
        return aSerial - bSerial;
      }
      const aMs = a.item.createdAt?.toMillis?.() || 0;
      const bMs = b.item.createdAt?.toMillis?.() || 0;
      return bMs - aMs;
    });

    return scored.map((s) => s.item);
  }, [cases, hasActiveFilters, searchTerms, selectedCategory, selectedYear, sortBy]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setQueryText(inputText.trim());
  };

  const handleResetFilters = () => {
    setInputText('');
    setQueryText('');
    setSelectedCategory('전체');
    setSelectedYear('전체');
  };

  const toggleCardCollapse = (id: string) => {
    setCollapsedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleToggleAllCollapse = (collapse: boolean) => {
    const next: Record<string, boolean> = {};
    for (const c of filteredCases) {
      next[c.id] = collapse;
    }
    setCollapsedIds(next);
  };

  const requestAiSummary = async (record: AuditCaseRecord) => {
    setSummaryVisibleIds((prev) => ({ ...prev, [record.id]: true }));
    setSummaryLoadingIds((prev) => ({ ...prev, [record.id]: true }));
    setSummaryErrorById((prev) => {
      const next = { ...prev };
      delete next[record.id];
      return next;
    });

    try {
      const summary = await fetchAiSummaryForCase({
        title: record.title,
        legalBasis: record.legalBasis,
        findingDetails: record.findingDetails,
        subItems: record.subItems,
      });
      if (!summary) {
        throw new Error('요약할 관계법령 및 판단기준 또는 문제점 내용이 없습니다.');
      }
      setSummaryById((prev) => ({ ...prev, [record.id]: summary }));
    } catch (err) {
      setSummaryErrorById((prev) => ({
        ...prev,
        [record.id]:
          err instanceof Error
            ? err.message
            : 'AI 핵심요약 요청 중 오류가 발생했습니다.',
      }));
    } finally {
      setSummaryLoadingIds((prev) => ({ ...prev, [record.id]: false }));
    }
  };

  const handleToggleAiSummary = (record: AuditCaseRecord) => {
    if (summaryLoadingIds[record.id]) return;

    const existingSummary = (record.aiSummary || '').trim() || summaryById[record.id];
    if (existingSummary) {
      setSummaryVisibleIds((prev) => ({ ...prev, [record.id]: !prev[record.id] }));
      return;
    }

    void requestAiSummary(record);
  };

  const handleDownloadSampleHwpx = async () => {
    const { blob, fileName } = await generateSampleHwpxBlob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-[1180px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Search Hero Block */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 lg:p-8 space-y-5">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1.5">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              수성구 감사 사례 검색 웹앱
            </h1>
            <p className="text-sm text-slate-600">
              한글(.hwpx) 감사 결과 보고서에서 추출된 제목, 관계법령 및 판단기준, 감사결과 확인된 문제점, 주석 및 표 자료를 조회합니다.
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-slate-500 tabular-nums shrink-0">
            <span>
              전체 공개 사례 <strong className="text-slate-900 font-semibold">{cases.length}건</strong>
            </span>
            {hasActiveFilters && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  검색 결과 <strong className="text-blue-900 font-semibold">{filteredCases.length}건</strong>
                </span>
              </>
            )}
          </div>
        </div>

        {/* Dominant Search Input & Submit Button */}
        <form onSubmit={handleSearchSubmit} className="flex flex-col sm:flex-row items-stretch gap-2.5">
          <div className="relative flex-1">
            <Search
              className="w-5 h-5 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="검색할 키워드를 입력하세요 (예: 채용 면접위원, 수의계약 분할발주, 사회복지 환수)"
              aria-label="감사사례 키워드 검색"
              className="w-full pl-12 pr-11 py-3.5 text-base bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-900/20 focus:border-blue-900 transition-colors"
            />
            {inputText && (
              <button
                type="button"
                onClick={() => {
                  setInputText('');
                  setQueryText('');
                }}
                aria-label="검색어 지우기"
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 rounded-md hover:bg-slate-200/60 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 px-6 py-3.5 text-sm font-semibold text-white bg-blue-900 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Search className="w-4 h-4" aria-hidden="true" />
            <span>검색</span>
          </button>
        </form>
      </section>

      {/* Category & Toolbar Controls */}
      <section className="space-y-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {(['전체', ...AUDIT_CATEGORIES] as const).map((cat) => {
            const count = categoryCounts.get(cat) || 0;
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {cat} ({count})
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>정렬 및 필터</span>
            </div>

            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              aria-label="감사연도 필터"
              className="px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-900 tabular-nums"
            >
              <option value="전체">전체 연도</option>
              {availableYears.map((y) => (
                <option key={y} value={String(y)}>
                  {y}년
                </option>
              ))}
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'relevance' | 'year' | 'title')}
              aria-label="정렬 기준"
              className="px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-900"
            >
              <option value="relevance">관련도·일련번호순</option>
              <option value="year">감사연도순</option>
              <option value="title">제목순</option>
            </select>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>초기화</span>
              </button>
            )}
          </div>

          {hasActiveFilters && filteredCases.length > 0 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleToggleAllCollapse(false)}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap"
              >
                모두 펼치기
              </button>
              <button
                type="button"
                onClick={() => handleToggleAllCollapse(true)}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap"
              >
                제목만 보기
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Card List Search Results */}
      {isLoading ? (
        <div className="space-y-5">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 animate-pulse"
            >
              <div className="h-3 w-48 bg-slate-200 rounded" />
              <div className="h-6 w-2/3 bg-slate-200 rounded" />
              <div className="h-24 w-full bg-slate-100 rounded" />
            </div>
          ))}
        </div>
      ) : cases.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center max-w-2xl mx-auto">
          <div className="w-12 h-12 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto mb-4">
            <FileText className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-semibold text-slate-900">
            등록된 공개 감사사례가 아직 없습니다
          </h2>
          <p className="text-sm text-slate-600 mt-2 leading-relaxed">
            관리자가 HWPX 형식의 감사 결과 파일을 업로드하고 게시하면 이 화면에서 카드형 리스트로 즉시 검색할 수 있습니다.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 mt-6">
            <button
              type="button"
              onClick={onNavigateAdmin}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-900 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap"
            >
              {isAdmin ? '자료 관리에서 HWPX 업로드' : '관리자 자료 관리로 이동'}
            </button>
            <button
              type="button"
              onClick={handleDownloadSampleHwpx}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>표준양식 샘플 HWPX 내려받기</span>
            </button>
          </div>
        </div>
      ) : !hasActiveFilters ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center max-w-2xl mx-auto">
          <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-900 flex items-center justify-center mx-auto mb-4">
            <Search className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-semibold text-slate-900">
            검색어를 입력해 감사사례를 조회하세요
          </h2>
          <p className="text-sm text-slate-600 mt-2 leading-relaxed">
            상단 검색창에 키워드를 입력한 뒤 <strong>검색</strong> 버튼 또는 <strong>Enter</strong> 키를 누르거나, 분류·감사연도를 선택하면 해당하는 감사사례가 표시됩니다.
          </p>
        </div>
      ) : filteredCases.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <h2 className="text-base font-semibold text-slate-900">
            검색 조건과 일치하는 감사사례가 없습니다
          </h2>
          <p className="text-sm text-slate-600 mt-1.5">
            검색어를 줄이거나 분류·연도 필터를 초기화해 다시 조회해 보세요.
          </p>
          <button
            type="button"
            onClick={handleResetFilters}
            className="mt-5 inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-900 rounded-lg hover:bg-blue-800 transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
            <span>검색 조건 초기화</span>
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          {filteredCases.map((record) => {
            const isCollapsed = Boolean(collapsedIds[record.id]);
            const hasSubItems = record.subItems && record.subItems.length > 0;
            const hasFootnotes = record.footnotes && record.footnotes.length > 0;

            const displayFileName = (record.fileName || '').replace(/\.hwpx$/i, '');

            const isSummaryLoading = Boolean(summaryLoadingIds[record.id]);
            const summaryText = summaryById[record.id] || (record.aiSummary || '').trim();
            const summaryError = summaryErrorById[record.id];
            const isSummaryVisible =
              Boolean(summaryVisibleIds[record.id]) &&
              (isSummaryLoading || Boolean(summaryText) || Boolean(summaryError));

            return (
              <article
                key={record.id}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs hover:border-blue-900/40 transition-colors"
              >
                {/* Card Header: Deep Navy Gradient Title Banner + Metadata + Actions */}
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 px-6 sm:px-7 py-5 bg-gradient-to-r from-[#0f1f45] via-[#173268] to-[#1e4489] text-white">
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-blue-100/85 tabular-nums">
                      <span className="font-mono font-semibold text-sky-200">
                        [{record.caseNumber || '일련번호: -'}]
                      </span>
                      <span aria-hidden="true" className="text-blue-300/50">
                        ·
                      </span>
                      <span className="font-semibold text-white">{record.category}</span>
                      <span aria-hidden="true" className="text-blue-300/50">
                        ·
                      </span>
                      <span>{record.auditYear}년</span>
                      <span aria-hidden="true" className="text-blue-300/50">
                        ·
                      </span>
                      <span className="truncate max-w-xs">{displayFileName}</span>
                    </div>

                    <h2 className="text-lg sm:text-xl font-semibold text-white tracking-[0.005em] leading-snug">
                      <HighlightedText text={record.title} terms={searchTerms} />
                    </h2>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isSummaryLoading}
                      onClick={() => handleToggleAiSummary(record)}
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
                      onClick={() => toggleCardCollapse(record.id)}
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

                {/* AI Key Summary Strip (1~2 lines) */}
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
                        onClick={() =>
                          setSummaryVisibleIds((prev) => ({ ...prev, [record.id]: false }))
                        }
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
                          onClick={() => void requestAiSummary(record)}
                          className="px-2.5 py-1 font-medium text-blue-900 bg-white border border-blue-200 rounded hover:bg-blue-50 transition-colors whitespace-nowrap"
                        >
                          다시 시도
                        </button>
                      </div>
                    ) : (
                      <p className="text-sm text-slate-800 leading-relaxed break-words">
                        {summaryText}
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
                            onClick={() => {
                              setInputText(kw);
                              setQueryText(kw);
                            }}
                            className="px-2.5 py-0.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-blue-50 hover:text-blue-900 border border-slate-200 rounded transition-colors"
                          >
                            #{kw}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
