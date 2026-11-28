import React, { useEffect, useMemo, useState } from 'react';
import {
  Cloud,
  Download,
  FileText,
  LogIn,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { AUDIT_CATEGORIES, type AuditCaseRecord } from '../types/audit';
import { generateSampleHwpxBlob } from '../lib/hwpxParser';
import { fetchAiSummaryForCase } from '../lib/aiSummaryClient';
import { AuditCaseCard } from './AuditCaseCard';
import { ConfirmModal } from './ConfirmModal';

function getReportDisplayName(fileName: string): string {
  return (fileName || '').replace(/\.hwpx$/i, '').trim() || '미분류 감사자료';
}

interface SearchPortalProps {
  cases: AuditCaseRecord[];
  isLoading: boolean;
  isAdmin: boolean;
  userEmail?: string | null;
  isFavoritesCloudSynced?: boolean;
  isFavoritesSyncing?: boolean;
  authBusy?: boolean;
  onSignInForFavorites?: () => void;
  viewMode?: 'search' | 'favorites';
  favoriteIds: string[];
  onToggleFavorite: (id: string) => void;
  onClearFavorites: () => void;
  onNavigateAdmin: () => void;
  onNavigateSearch?: () => void;
}

export const SearchPortal: React.FC<SearchPortalProps> = ({
  cases,
  isLoading,
  isAdmin,
  userEmail = null,
  isFavoritesCloudSynced = false,
  isFavoritesSyncing = false,
  authBusy = false,
  onSignInForFavorites,
  viewMode = 'search',
  favoriteIds,
  onToggleFavorite,
  onClearFavorites,
  onNavigateAdmin,
  onNavigateSearch,
}) => {
  const isFavoritesView = viewMode === 'favorites';

  const [inputText, setInputText] = useState('');
  const [queryText, setQueryText] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('전체');
  const [selectedYear, setSelectedYear] = useState<string>('전체');
  const [selectedReport, setSelectedReport] = useState<string>('전체');
  const [sortBy, setSortBy] = useState<'saved' | 'relevance' | 'year' | 'title'>(
    isFavoritesView ? 'saved' : 'relevance'
  );
  const [summaryById, setSummaryById] = useState<Record<string, string>>({});
  const [summaryLoadingIds, setSummaryLoadingIds] = useState<Record<string, boolean>>({});
  const [summaryErrorById, setSummaryErrorById] = useState<Record<string, string>>({});
  const [summaryVisibleIds, setSummaryVisibleIds] = useState<Record<string, boolean>>({});
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  useEffect(() => {
    setInputText('');
    setQueryText('');
    setSelectedCategory('전체');
    setSelectedYear('전체');
    setSelectedReport('전체');
    setSortBy(viewMode === 'favorites' ? 'saved' : 'relevance');
  }, [viewMode]);

  const favoriteIdSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const favoriteOrderMap = useMemo(() => {
    const map = new Map<string, number>();
    favoriteIds.forEach((id, idx) => map.set(id, idx));
    return map;
  }, [favoriteIds]);

  const baseCases = useMemo(() => {
    if (!isFavoritesView) return cases;
    return cases.filter((c) => favoriteIdSet.has(c.id));
  }, [cases, favoriteIdSet, isFavoritesView]);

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
    return Array.from(new Set(baseCases.map((c) => c.auditYear))).sort((a, b) => b - a);
  }, [baseCases]);

  const availableReports = useMemo(() => {
    const yearFiltered =
      selectedYear === '전체'
        ? baseCases
        : baseCases.filter((c) => String(c.auditYear) === selectedYear);

    const reportYearMap = new Map<string, number>();
    for (const c of yearFiltered) {
      const label = getReportDisplayName(c.fileName);
      const prevYear = reportYearMap.get(label) ?? 0;
      if (c.auditYear > prevYear) {
        reportYearMap.set(label, c.auditYear);
      }
    }

    return Array.from(reportYearMap.entries())
      .sort((a, b) => {
        if (b[1] !== a[1]) return b[1] - a[1];
        return a[0].localeCompare(b[0], 'ko');
      })
      .map(([name]) => name);
  }, [baseCases, selectedYear]);

  useEffect(() => {
    if (selectedReport !== '전체' && !availableReports.includes(selectedReport)) {
      setSelectedReport('전체');
    }
  }, [availableReports, selectedReport]);

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    map.set('전체', baseCases.length);
    for (const cat of AUDIT_CATEGORIES) {
      map.set(cat, 0);
    }
    for (const c of baseCases) {
      map.set(c.category, (map.get(c.category) || 0) + 1);
    }
    return map;
  }, [baseCases]);

  const hasActiveFilters =
    queryText.trim() !== '' ||
    selectedCategory !== '전체' ||
    selectedYear !== '전체' ||
    selectedReport !== '전체';

  const filteredCases = useMemo(() => {
    if (!isFavoritesView && !hasActiveFilters) return [];
    const lowerTerms = searchTerms.map((t) => t.toLowerCase());

    const scored = baseCases
      .filter((item) => {
        if (selectedCategory !== '전체' && item.category !== selectedCategory) return false;
        if (selectedYear !== '전체' && String(item.auditYear) !== selectedYear) return false;
        if (selectedReport !== '전체' && getReportDisplayName(item.fileName) !== selectedReport) {
          return false;
        }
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
      if (sortBy === 'saved' && isFavoritesView) {
        const orderA = favoriteOrderMap.get(a.item.id) ?? Number.MAX_SAFE_INTEGER;
        const orderB = favoriteOrderMap.get(b.item.id) ?? Number.MAX_SAFE_INTEGER;
        if (orderA !== orderB) return orderB - orderA; // Most recently favorited first
      }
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
  }, [
    baseCases,
    favoriteOrderMap,
    hasActiveFilters,
    isFavoritesView,
    searchTerms,
    selectedCategory,
    selectedReport,
    selectedYear,
    sortBy,
  ]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setQueryText(inputText.trim());
  };

  const handleResetFilters = () => {
    setInputText('');
    setQueryText('');
    setSelectedCategory('전체');
    setSelectedYear('전체');
    setSelectedReport('전체');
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

  const showResultsHeaderBar = isFavoritesView
    ? baseCases.length > 0
    : hasActiveFilters && filteredCases.length > 0;

  return (
    <div className="max-w-[1180px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Hero / Header Block */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 lg:p-8 space-y-5">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1.5">
            {isFavoritesView ? (
              <>
                <div className="inline-flex items-center gap-2 text-amber-600">
                  <Star className="w-5 h-5 fill-amber-400 text-amber-500" aria-hidden="true" />
                  <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                    즐겨찾기 감사사례
                  </h1>
                </div>
                <p className="text-sm text-slate-600">
                  자주 확인하는 감사 사례를 별도로 모아보고 키워드·분류·연도별로 바로 찾아볼 수 있습니다.
                </p>
                <div className="flex flex-wrap items-center gap-2.5 pt-1 text-xs">
                  {isFavoritesCloudSynced ? (
                    <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                      <Cloud className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {isFavoritesSyncing
                          ? 'Google 계정에 즐겨찾기를 동기화하는 중...'
                          : `${userEmail || 'Google 계정'}에 자동 동기화됨 (다른 기기에서도 동일하게 유지)`}
                      </span>
                    </span>
                  ) : (
                    <>
                      <span className="text-slate-500">
                        현재 브라우저에 임시 저장 중 · Google 로그인 시 계정에 자동 동기화됩니다.
                      </span>
                      {onSignInForFavorites && (
                        <button
                          type="button"
                          disabled={authBusy}
                          onClick={onSignInForFavorites}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                        >
                          <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Google 로그인하여 동기화</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              </>
            ) : (
              <>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                  수성구 감사 사례 검색 웹앱
                </h1>
                <p className="text-sm text-slate-600">
                  AI 활용 수성구 자체감사 통합검색 Tool
                </p>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 tabular-nums shrink-0">
            {isFavoritesView ? (
              <>
                <span>
                  저장된 즐겨찾기{' '}
                  <strong className="text-slate-900 font-semibold">{baseCases.length}건</strong>
                </span>
                {hasActiveFilters && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      필터 결과{' '}
                      <strong className="text-blue-900 font-semibold">{filteredCases.length}건</strong>
                    </span>
                  </>
                )}
                {baseCases.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setClearConfirmOpen(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>전체 해제</span>
                  </button>
                )}
              </>
            ) : (
              <>
                <span>
                  전체 공개 사례{' '}
                  <strong className="text-slate-900 font-semibold">{cases.length}건</strong>
                </span>
                {hasActiveFilters && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      검색 결과{' '}
                      <strong className="text-blue-900 font-semibold">{filteredCases.length}건</strong>
                    </span>
                  </>
                )}
              </>
            )}
          </div>
        </div>

        {/* Dominant Search Input & Submit Button */}
        {(!isFavoritesView || baseCases.length > 0) && (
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
                placeholder={
                  isFavoritesView
                    ? '즐겨찾기 사례 내 키워드 검색 (예: 수의계약, 기간제근로자)'
                    : '검색할 키워드를 입력하세요 (예: 수의계약, 기간제근로자, 면접, 출장여비 등)'
                }
                aria-label={isFavoritesView ? '즐겨찾기 감사사례 검색' : '감사사례 키워드 검색'}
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
        )}
      </section>

      {/* Category & Toolbar Controls */}
      {(!isFavoritesView || baseCases.length > 0) && (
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
                value={selectedReport}
                onChange={(e) => setSelectedReport(e.target.value)}
                aria-label="감사 사례별 필터"
                className="px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-900 max-w-[260px] sm:max-w-[320px] truncate"
              >
                <option value="전체">감사 사례별 (전체)</option>
                {availableReports.map((reportName) => (
                  <option key={reportName} value={reportName}>
                    {reportName}
                  </option>
                ))}
              </select>

              <select
                value={sortBy}
                onChange={(e) =>
                  setSortBy(e.target.value as 'saved' | 'relevance' | 'year' | 'title')
                }
                aria-label="정렬 기준"
                className="px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-900"
              >
                {isFavoritesView && <option value="saved">최근 저장순</option>}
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

            {showResultsHeaderBar && filteredCases.length > 0 && (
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
      )}

      {/* Card List Search Results / Favorites */}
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
      ) : isFavoritesView && baseCases.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center max-w-2xl mx-auto">
          <div className="w-12 h-12 rounded-xl bg-amber-50 text-amber-500 flex items-center justify-center mx-auto mb-4">
            <Star className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-semibold text-slate-900">
            저장된 즐겨찾기 감사사례가 없습니다
          </h2>
          <p className="text-sm text-slate-600 mt-2 leading-relaxed">
            <strong>사례 검색</strong>에서 감사사례 카드 상단의 <strong>즐겨찾기</strong> 버튼을 누르면 이 탭에서 언제든 다시 모아볼 수 있습니다.
            {!isFavoritesCloudSynced && ' Google 계정으로 로그인하면 다른 기기에서도 즐겨찾기가 자동 동기화됩니다.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 mt-6">
            {onNavigateSearch && (
              <button
                type="button"
                onClick={onNavigateSearch}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-900 rounded-lg hover:bg-blue-800 transition-colors"
              >
                <Search className="w-4 h-4" />
                <span>사례 검색으로 이동</span>
              </button>
            )}
            {!isFavoritesCloudSynced && onSignInForFavorites && (
              <button
                type="button"
                disabled={authBusy}
                onClick={onSignInForFavorites}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-50"
              >
                <LogIn className="w-4 h-4" />
                <span>Google 로그인하여 동기화</span>
              </button>
            )}
          </div>
        </div>
      ) : !isFavoritesView && cases.length === 0 ? (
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
      ) : !isFavoritesView && !hasActiveFilters ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center max-w-2xl mx-auto">
          <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-900 flex items-center justify-center mx-auto mb-4">
            <Search className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-semibold text-slate-900">
            검색어를 입력해 감사사례를 조회하세요
          </h2>
          <p className="text-sm text-slate-600 mt-2 leading-relaxed">
            상단 검색창에 키워드를 입력한 뒤 <strong>검색</strong> 버튼 또는 <strong>Enter</strong> 키를 누르거나, 분류·감사연도·감사 사례별 필터를 선택하면 해당하는 감사사례가 표시됩니다.
          </p>
        </div>
      ) : filteredCases.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <h2 className="text-base font-semibold text-slate-900">
            검색 조건과 일치하는 {isFavoritesView ? '즐겨찾기 ' : ''}감사사례가 없습니다
          </h2>
          <p className="text-sm text-slate-600 mt-1.5">
            검색어를 줄이거나 분류·연도·감사 사례별 필터를 초기화해 다시 조회해 보세요.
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
            const isSummaryLoading = Boolean(summaryLoadingIds[record.id]);
            const summaryText = summaryById[record.id] || (record.aiSummary || '').trim();
            const summaryError = summaryErrorById[record.id];
            const isSummaryVisible =
              Boolean(summaryVisibleIds[record.id]) &&
              (isSummaryLoading || Boolean(summaryText) || Boolean(summaryError));

            return (
              <AuditCaseCard
                key={record.id}
                record={record}
                searchTerms={searchTerms}
                isFavorite={favoriteIdSet.has(record.id)}
                isCollapsed={Boolean(collapsedIds[record.id])}
                summaryText={summaryText}
                isSummaryLoading={isSummaryLoading}
                summaryError={summaryError}
                isSummaryVisible={isSummaryVisible}
                onToggleFavorite={onToggleFavorite}
                onToggleCollapse={toggleCardCollapse}
                onToggleAiSummary={handleToggleAiSummary}
                onRetryAiSummary={(r) => void requestAiSummary(r)}
                onCloseAiSummary={(id) =>
                  setSummaryVisibleIds((prev) => ({ ...prev, [id]: false }))
                }
                onKeywordClick={(kw) => {
                  setInputText(kw);
                  setQueryText(kw);
                }}
              />
            );
          })}
        </div>
      )}

      <ConfirmModal
        isOpen={clearConfirmOpen}
        title="즐겨찾기 전체 해제"
        description={`현재 저장된 즐겨찾기 감사사례 ${baseCases.length}건을 모두 해제하시겠습니까?`}
        confirmLabel="전체 해제"
        onConfirm={() => {
          onClearFavorites();
          setClearConfirmOpen(false);
        }}
        onCancel={() => setClearConfirmOpen(false)}
      />
    </div>
  );
};
