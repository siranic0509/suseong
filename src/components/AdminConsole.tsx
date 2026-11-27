import React, { useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Loader2,
  Lock,
  Plus,
  Search,
  Shield,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import {
  AUDIT_CATEGORIES,
  BOOTSTRAP_ADMIN_EMAIL,
  type AdminUserRecord,
  type AuditCaseRecord,
  type AuditCategory,
  type AuditFileRecord,
  type AuditFootnote,
  type AuditSubItem,
  type CaseStatus,
  type DraftAuditCase,
  type FileStatus,
  type ParsedHwpxResult,
} from '../types/audit';
import { generateSampleHwpxBlob, parseHwpxFile } from '../lib/hwpxParser';
import {
  fetchAiSummariesBatch,
  fetchAiSummaryForCase,
} from '../lib/aiSummaryClient';
import {
  addDelegatedAdmin,
  addManualAuditCase,
  batchSaveCaseAiSummaries,
  deleteAuditCase,
  deleteAuditFileAndCases,
  publishHwpxBatch,
  removeDelegatedAdmin,
  updateAuditCase,
  updateAuditFileMeta,
} from '../lib/auditService';
import { signInWithGoogle } from '../lib/firebase';
import { ConfirmModal } from './ConfirmModal';
import { RichAuditContent } from './RichAuditContent';

interface AdminConsoleProps {
  user: User | null;
  isAdmin: boolean;
  isBootstrapAdmin: boolean;
  authLoading: boolean;
  files: AuditFileRecord[];
  cases: AuditCaseRecord[];
  admins: AdminUserRecord[];
  onNavigateSearch: () => void;
}

type AdminTab = 'upload' | 'files' | 'cases' | 'admins';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTimestamp(ts: { toDate?: () => Date } | null): string {
  if (!ts || typeof ts.toDate !== 'function') return '-';
  const d = ts.toDate();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function statusLabel(status: CaseStatus): { text: string; style: string } {
  switch (status) {
    case 'published':
      return { text: '게시됨', style: 'text-emerald-800 bg-emerald-50 border-emerald-200' };
    case 'draft':
      return { text: '임시저장', style: 'text-amber-800 bg-amber-50 border-amber-200' };
    case 'archived':
      return { text: '보관됨', style: 'text-slate-600 bg-slate-100 border-slate-200' };
  }
}

export const AdminConsole: React.FC<AdminConsoleProps> = ({
  user,
  isAdmin,
  isBootstrapAdmin,
  authLoading,
  files,
  cases,
  admins,
  onNavigateSearch,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('upload');
  const [isSigningIn, setIsSigningIn] = useState(false);

  // HWPX Upload & Parsing State
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [isSavingBatch, setIsSavingBatch] = useState(false);
  const [autoSummarizeOnSave, setAutoSummarizeOnSave] = useState(true);
  const [saveProgressText, setSaveProgressText] = useState<string | null>(null);
  const [isBatchSummarizing, setIsBatchSummarizing] = useState(false);
  const [generatingDraftSummaryIds, setGeneratingDraftSummaryIds] = useState<
    Record<string, boolean>
  >({});
  const [modalSummarizing, setModalSummarizing] = useState(false);
  const [isBackfillingSummaries, setIsBackfillingSummaries] = useState(false);
  const [backfillProgressText, setBackfillProgressText] = useState<string | null>(null);
  const [backfillError, setBackfillError] = useState<string | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [parsedResult, setParsedResult] = useState<ParsedHwpxResult | null>(null);
  const [showRawText, setShowRawText] = useState(false);
  const [draftEditModeIds, setDraftEditModeIds] = useState<Record<string, boolean>>({});
  const [newKeywordInputs, setNewKeywordInputs] = useState<Record<string, string>>({});

  // File & Case Management Filters
  const [caseFilterFileId, setCaseFilterFileId] = useState<string>('all');
  const [caseFilterStatus, setCaseFilterStatus] = useState<string>('all');
  const [caseSearchText, setCaseSearchText] = useState('');

  // Modals
  const [editingCase, setEditingCase] = useState<AuditCaseRecord | null>(null);
  const [editingFile, setEditingFile] = useState<AuditFileRecord | null>(null);
  const [creatingManualCase, setCreatingManualCase] = useState(false);
  const [manualFileId, setManualFileId] = useState<string>('');
  const [manualDraft, setManualDraft] = useState<DraftAuditCase | null>(null);
  const [modalBusy, setModalBusy] = useState(false);

  // Confirm Dialog
  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  // Admin Delegation Form
  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminLabel, setNewAdminLabel] = useState('');
  const [adminActionError, setAdminActionError] = useState<string | null>(null);

  const casesCountByFile = useMemo(() => {
    const map = new Map<string, AuditCaseRecord[]>();
    for (const c of cases) {
      const list = map.get(c.fileId) || [];
      list.push(c);
      map.set(c.fileId, list);
    }
    return map;
  }, [cases]);

  const filteredAdminCases = useMemo(() => {
    const q = caseSearchText.trim().toLowerCase();
    return cases.filter((c) => {
      if (caseFilterFileId !== 'all' && c.fileId !== caseFilterFileId) return false;
      if (caseFilterStatus !== 'all' && c.status !== caseFilterStatus) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.caseNumber.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        c.fileName.toLowerCase().includes(q) ||
        (c.keywords || []).some((k) => k.toLowerCase().includes(q))
      );
    });
  }, [cases, caseFilterFileId, caseFilterStatus, caseSearchText]);

  const handleLogin = async () => {
    setIsSigningIn(true);
    setParseError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setParseError(
        err instanceof Error ? err.message : 'Google 로그인 중 오류가 발생했습니다.'
      );
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleDownloadSample = async () => {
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

  const handleLoadSampleIntoParser = async () => {
    setIsParsing(true);
    setParseError(null);
    setStatusBanner(null);
    try {
      const { blob, fileName } = await generateSampleHwpxBlob();
      const parsed = await parseHwpxFile(blob, fileName);
      setParsedResult(parsed);
      setShowRawText(false);
    } catch (err) {
      setParseError(
        err instanceof Error ? err.message : '샘플 HWPX 파싱 중 오류가 발생했습니다.'
      );
    } finally {
      setIsParsing(false);
    }
  };

  const processFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.hwpx')) {
      setParseError('확장자가 .hwpx 인 한컴오피스 XML 문서 파일만 업로드할 수 있습니다.');
      return;
    }
    setIsParsing(true);
    setParseError(null);
    setStatusBanner(null);
    try {
      const parsed = await parseHwpxFile(file);
      setParsedResult(parsed);
      setShowRawText(false);
    } catch (err) {
      setParseError(
        err instanceof Error
          ? err.message
          : 'HWPX 파일을 해석하는 중 오류가 발생했습니다.'
      );
    } finally {
      setIsParsing(false);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      processFile(file);
    }
  };

  const updateDraftCase = (tempId: string, patch: Partial<DraftAuditCase>) => {
    setParsedResult((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        cases: prev.cases.map((c) => (c.tempId === tempId ? { ...c, ...patch } : c)),
      };
    });
  };

  const removeDraftCase = (tempId: string) => {
    setParsedResult((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        cases: prev.cases.filter((c) => c.tempId !== tempId),
      };
    });
  };

  const addDraftCase = () => {
    setParsedResult((prev) => {
      if (!prev) return prev;
      const nextNum = prev.cases.length + 1;
      const newDraft: DraftAuditCase = {
        tempId: `draft_${Date.now()}_${nextNum}`,
        caseNumber: `일련번호: ${nextNum}`,
        title: '',
        auditYear: prev.auditYear,
        category: '기타',
        legalBasis: '',
        findingDetails: '',
        subItems: [],
        footnotes: [],
        keywords: [],
        aiSummary: '',
        status: 'published',
        selected: true,
      };
      return {
        ...prev,
        cases: [...prev.cases, newDraft],
      };
    });
  };

  const handleAddDraftKeyword = (tempId: string) => {
    const raw = (newKeywordInputs[tempId] || '').trim();
    if (!raw || !parsedResult) return;
    const target = parsedResult.cases.find((c) => c.tempId === tempId);
    if (!target || target.keywords.length >= 15) return;
    if (!target.keywords.includes(raw)) {
      updateDraftCase(tempId, { keywords: [...target.keywords, raw] });
    }
    setNewKeywordInputs((prev) => ({ ...prev, [tempId]: '' }));
  };

  const handleAddDraftSubItem = (tempId: string) => {
    if (!parsedResult) return;
    const target = parsedResult.cases.find((c) => c.tempId === tempId);
    if (!target || target.subItems.length >= 20) return;

    const nextItems: AuditSubItem[] =
      target.subItems.length === 0 && (target.legalBasis || target.findingDetails)
        ? [
            {
              subtitle: '소제목 1',
              legalBasis: target.legalBasis,
              findingDetails: target.findingDetails,
            },
            {
              subtitle: '소제목 2',
              legalBasis: '',
              findingDetails: '',
            },
          ]
        : [
            ...target.subItems,
            {
              subtitle: `소제목 ${target.subItems.length + 1}`,
              legalBasis: '',
              findingDetails: '',
            },
          ];

    updateDraftCase(tempId, {
      subItems: nextItems,
      legalBasis: '',
      findingDetails: '',
    });
  };

  const handleAddDraftFootnote = (tempId: string) => {
    if (!parsedResult) return;
    const target = parsedResult.cases.find((c) => c.tempId === tempId);
    if (!target || target.footnotes.length >= 30) return;
    const nextNum = target.footnotes.length + 1;
    updateDraftCase(tempId, {
      footnotes: [...target.footnotes, { marker: `${nextNum})`, text: '' }],
    });
  };

  const generateDraftSummaries = async (
    targetDrafts: DraftAuditCase[],
    onProgress?: (done: number, total: number) => void
  ): Promise<{
    summaries: Map<string, string>;
    successCount: number;
    failCount: number;
    errorMessage: string | null;
  }> => {
    const { summaries, errorMessage } = await fetchAiSummariesBatch(
      targetDrafts.map((d) => ({
        id: d.tempId,
        title: d.title,
        legalBasis: d.legalBasis,
        findingDetails: d.findingDetails,
        subItems: d.subItems,
      })),
      onProgress
    );

    const successCount = summaries.size;
    const failCount = Math.max(0, targetDrafts.length - successCount);
    return { summaries, successCount, failCount, errorMessage };
  };

  const handleGenerateSingleDraftSummary = async (draft: DraftAuditCase) => {
    if (generatingDraftSummaryIds[draft.tempId]) return;
    setGeneratingDraftSummaryIds((prev) => ({ ...prev, [draft.tempId]: true }));
    setParseError(null);
    try {
      const summary = await fetchAiSummaryForCase({
        title: draft.title,
        legalBasis: draft.legalBasis,
        findingDetails: draft.findingDetails,
        subItems: draft.subItems,
      });
      updateDraftCase(draft.tempId, { aiSummary: summary });
    } catch (err) {
      setParseError(
        err instanceof Error ? err.message : 'AI 핵심요약 생성 중 오류가 발생했습니다.'
      );
    } finally {
      setGeneratingDraftSummaryIds((prev) => ({ ...prev, [draft.tempId]: false }));
    }
  };

  const handlePreGenerateAllSummaries = async () => {
    if (!parsedResult || isBatchSummarizing || isSavingBatch) return;
    const targets = parsedResult.cases.filter(
      (c) => c.selected && !(c.aiSummary || '').trim()
    );
    if (targets.length === 0) return;

    setIsBatchSummarizing(true);
    setParseError(null);
    setSaveProgressText(`AI 핵심요약 일괄 생성 중 (0/${targets.length})...`);
    try {
      const { summaries, failCount, errorMessage } = await generateDraftSummaries(
        targets,
        (done, total) =>
          setSaveProgressText(`AI 핵심요약 일괄 생성 중 (${done}/${total})...`)
      );
      if (summaries.size > 0) {
        setParsedResult((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            cases: prev.cases.map((c) =>
              summaries.has(c.tempId) ? { ...c, aiSummary: summaries.get(c.tempId) } : c
            ),
          };
        });
      }
      if (failCount > 0) {
        setParseError(
          errorMessage ||
            `일부 감사사례(${failCount}건)의 AI 핵심요약 생성에 실패했습니다. 잠시 후 다시 시도해 주세요.`
        );
      }
    } finally {
      setIsBatchSummarizing(false);
      setSaveProgressText(null);
    }
  };

  const handleBackfillMissingSummaries = async () => {
    if (isBackfillingSummaries) return;
    const targets = filteredAdminCases.filter((c) => !(c.aiSummary || '').trim());
    if (targets.length === 0) return;

    setIsBackfillingSummaries(true);
    setBackfillError(null);
    setBackfillProgressText(`AI 핵심요약 생성 중 (0/${targets.length})...`);

    try {
      const { summaries, errorMessage } = await fetchAiSummariesBatch(
        targets.map((c) => ({
          id: c.id,
          title: c.title,
          legalBasis: c.legalBasis,
          findingDetails: c.findingDetails,
          subItems: c.subItems,
        })),
        (done, total) => setBackfillProgressText(`AI 핵심요약 생성 중 (${done}/${total})...`)
      );

      if (summaries.size > 0) {
        setBackfillProgressText('데이터베이스에 요약 저장 중...');
        const saved = await batchSaveCaseAiSummaries(
          Array.from(summaries.entries()).map(([id, aiSummary]) => ({ id, aiSummary }))
        );
        const remaining = targets.length - summaries.size;
        setStatusBanner(
          remaining > 0
            ? `기존 감사사례 ${saved}건에 AI 핵심요약을 저장했습니다. (${remaining}건은 요약하지 못했습니다)`
            : `기존 미요약 감사사례 ${saved}건의 AI 핵심요약을 모두 생성해 저장했습니다.`
        );
      }

      if (summaries.size < targets.length && errorMessage) {
        setBackfillError(errorMessage);
      }
    } catch (err) {
      setBackfillError(
        err instanceof Error ? err.message : 'AI 핵심요약 일괄 저장 중 오류가 발생했습니다.'
      );
    } finally {
      setIsBackfillingSummaries(false);
      setBackfillProgressText(null);
    }
  };

  const handlePublishBatch = async () => {
    if (!parsedResult || !user) return;
    const selected = parsedResult.cases.filter((c) => c.selected);
    if (selected.length === 0) {
      setParseError('저장할 감사사례를 최소 1건 이상 선택해 주세요.');
      return;
    }
    const invalidTitle = selected.find((c) => !c.title.trim());
    if (invalidTitle) {
      setParseError('선택된 사례 중 제목이 비어 있는 항목이 있습니다. 제목을 입력해 주세요.');
      return;
    }

    setIsSavingBatch(true);
    setParseError(null);
    try {
      let casesToSave = parsedResult.cases;
      let autoFailedCount = 0;
      let summaryErrorMsg: string | null = null;

      if (autoSummarizeOnSave) {
        const missingSummaryTargets = selected.filter(
          (c) => !(c.aiSummary || '').trim()
        );
        if (missingSummaryTargets.length > 0) {
          setSaveProgressText(
            `AI 핵심요약 일괄 생성 중 (0/${missingSummaryTargets.length})...`
          );
          const { summaries, failCount, errorMessage } = await generateDraftSummaries(
            missingSummaryTargets,
            (done, total) =>
              setSaveProgressText(`AI 핵심요약 일괄 생성 중 (${done}/${total})...`)
          );
          autoFailedCount = failCount;
          summaryErrorMsg = errorMessage;

          if (summaries.size > 0) {
            casesToSave = casesToSave.map((c) =>
              summaries.has(c.tempId) ? { ...c, aiSummary: summaries.get(c.tempId) } : c
            );
            setParsedResult((prev) =>
              prev ? { ...prev, cases: casesToSave } : prev
            );
          }
        }
      }

      setSaveProgressText('데이터베이스에 저장 중...');
      const { savedCount } = await publishHwpxBatch({
        fileName: parsedResult.fileName,
        fileSize: parsedResult.fileSize,
        documentTitle: parsedResult.documentTitle,
        auditYear: parsedResult.auditYear,
        sectionCount: parsedResult.sectionCount,
        rawTextLength: parsedResult.rawText.length,
        cases: casesToSave,
        uid: user.uid,
      });

      const totalSummarized = casesToSave.filter(
        (c) => c.selected && (c.aiSummary || '').trim().length > 0
      ).length;

      setParsedResult(null);
      setStatusBanner(
        autoFailedCount > 0
          ? `HWPX 문서와 감사사례 ${savedCount}건이 저장되었습니다. (AI 요약 ${totalSummarized}건 저장, ${autoFailedCount}건 실패${summaryErrorMsg ? `: ${summaryErrorMsg}` : ''})`
          : totalSummarized > 0
          ? `HWPX 문서와 감사사례 ${savedCount}건이 저장되었습니다. (AI 핵심요약 ${totalSummarized}건 자동 저장 완료)`
          : `HWPX 문서와 감사사례 ${savedCount}건이 데이터베이스에 저장되었습니다.`
      );
      setActiveTab('files');
    } catch (err) {
      setParseError(
        err instanceof Error ? err.message : '감사사례 저장 중 오류가 발생했습니다.'
      );
    } finally {
      setIsSavingBatch(false);
      setSaveProgressText(null);
    }
  };

  const handleQuickToggleStatus = async (record: AuditCaseRecord, nextStatus: CaseStatus) => {
    await updateAuditCase(record, { status: nextStatus });
  };

  const handleSaveEditedCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCase) return;
    setModalBusy(true);
    try {
      await updateAuditCase(editingCase, {
        caseNumber: editingCase.caseNumber,
        title: editingCase.title,
        auditYear: editingCase.auditYear,
        category: editingCase.category,
        legalBasis: editingCase.legalBasis,
        findingDetails: editingCase.findingDetails,
        subItems: editingCase.subItems,
        footnotes: editingCase.footnotes,
        keywords: editingCase.keywords,
        aiSummary: editingCase.aiSummary,
        status: editingCase.status,
      });
      setEditingCase(null);
      setStatusBanner('감사사례가 수정되었습니다.');
    } finally {
      setModalBusy(false);
    }
  };

  const handleSaveEditedFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingFile) return;
    setModalBusy(true);
    try {
      await updateAuditFileMeta(editingFile.id, {
        documentTitle: editingFile.documentTitle,
        auditYear: editingFile.auditYear,
        status: editingFile.status,
      });
      setEditingFile(null);
      setStatusBanner('HWPX 파일 메타데이터가 수정되었습니다.');
    } finally {
      setModalBusy(false);
    }
  };

  const openManualCaseModal = () => {
    if (files.length === 0) return;
    const defaultFile = files[0];
    setManualFileId(defaultFile.id);
    setManualDraft({
      tempId: 'manual',
      caseNumber: `일련번호: ${cases.length + 1}`,
      title: '',
      auditYear: defaultFile.auditYear,
      category: '채용',
      legalBasis: '',
      findingDetails: '',
      subItems: [],
      footnotes: [],
      keywords: [],
      aiSummary: '',
      status: 'published',
      selected: true,
    });
    setCreatingManualCase(true);
  };

  const handleSaveManualCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualDraft || !user || !manualFileId) return;
    const parentFile = files.find((f) => f.id === manualFileId);
    if (!parentFile) return;

    setModalBusy(true);
    try {
      await addManualAuditCase({
        fileId: parentFile.id,
        fileName: parentFile.fileName,
        draft: manualDraft,
        uid: user.uid,
      });
      const currentLinked = casesCountByFile.get(parentFile.id)?.length || 0;
      await updateAuditFileMeta(parentFile.id, {
        caseCount: currentLinked + 1,
      });
      setCreatingManualCase(false);
      setManualDraft(null);
      setStatusBanner('신규 감사사례가 등록되었습니다.');
    } finally {
      setModalBusy(false);
    }
  };

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setAdminActionError(null);
    try {
      await addDelegatedAdmin({
        targetUid: newAdminUid,
        label: newAdminLabel || '담당 관리자',
        grantedByUid: user.uid,
      });
      setNewAdminUid('');
      setNewAdminLabel('');
      setStatusBanner('관리자 권한이 추가되었습니다.');
    } catch (err) {
      setAdminActionError(
        err instanceof Error ? err.message : '관리자 추가 중 오류가 발생했습니다.'
      );
    }
  };

  if (authLoading) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16">
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3 animate-pulse">
          <div className="h-6 w-48 bg-slate-200 rounded mx-auto" />
          <div className="h-4 w-72 bg-slate-100 rounded mx-auto" />
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="max-w-xl mx-auto px-4 py-14">
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-5">
          <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-900 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-bold text-slate-900">관리자 인증이 필요합니다</h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              HWPX 감사 결과 파일 업로드와 감사사례 수정·삭제는 인증된 관리자 계정으로 로그인한 뒤 이용할 수 있습니다.
            </p>
          </div>
          {parseError && (
            <div className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg text-left">
              {parseError}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              disabled={isSigningIn}
              onClick={handleLogin}
              className="px-5 py-2.5 text-sm font-medium text-white bg-blue-900 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              {isSigningIn ? '로그인 중...' : 'Google 관리자 계정으로 로그인'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="max-w-xl mx-auto px-4 py-14">
        <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-5">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-amber-50 text-amber-800">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900">관리자 권한이 부여되지 않은 계정입니다</h1>
              <p className="text-xs text-slate-500 mt-0.5">{user.email}</p>
            </div>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed">
            현재 계정은 일반 사용자 권한으로, 감사사례 키워드 검색만 이용할 수 있습니다. 자료 업로드 및 관리를 위해 최고 관리자({BOOTSTRAP_ADMIN_EMAIL})에게 아래 UID로 권한 등록을 요청해 주세요.
          </p>
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex items-center justify-between gap-2">
            <span className="text-xs font-mono text-slate-800 truncate">{user.uid}</span>
            <button
              type="button"
              onClick={() => navigator.clipboard.writeText(user.uid)}
              className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-100 shrink-0"
            >
              UID 복사
            </button>
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onNavigateSearch}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-900 rounded-lg hover:bg-blue-800 transition-colors"
            >
              사례 검색으로 돌아가기
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Header & Metrics */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            감사자료 관리 콘솔
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            [일련번호: 숫자] 기준으로 개별 사례를 구분하고, 제목(제 목), 관계법령 및 판단기준, 감사결과 확인된 문제점, 주석 및 표를 추출해 관리합니다.
          </p>
        </div>

        <div className="flex items-center gap-6 text-sm tabular-nums bg-white border border-slate-200 rounded-xl px-5 py-3">
          <div>
            <span className="text-xs text-slate-500 block">등록된 HWPX 파일</span>
            <strong className="text-lg font-bold text-slate-900">{files.length}건</strong>
          </div>
          <div className="h-7 w-px bg-slate-200" />
          <div>
            <span className="text-xs text-slate-500 block">전체 감사사례</span>
            <strong className="text-lg font-bold text-slate-900">{cases.length}건</strong>
          </div>
          <div className="h-7 w-px bg-slate-200" />
          <div>
            <span className="text-xs text-slate-500 block">공개 게시중</span>
            <strong className="text-lg font-bold text-blue-900">
              {cases.filter((c) => c.status === 'published').length}건
            </strong>
          </div>
        </div>
      </div>

      {/* Status Feedback Banner */}
      {statusBanner && (
        <div className="flex items-center justify-between gap-3 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl px-4 py-3 text-sm">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{statusBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-emerald-700 hover:text-emerald-950 p-1"
            aria-label="알림 닫기"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Admin Section Tabs */}
      <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl w-fit overflow-x-auto max-w-full">
        <button
          type="button"
          onClick={() => setActiveTab('upload')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'upload'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Upload className="w-3.5 h-3.5" />
          <span>HWPX 업로드 및 파싱</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('files')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 tabular-nums ${
            activeTab === 'files'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <FolderOpen className="w-3.5 h-3.5" />
          <span>업로드 파일 관리 ({files.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('cases')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 tabular-nums ${
            activeTab === 'cases'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <FileSpreadsheet className="w-3.5 h-3.5" />
          <span>전체 사례 관리 ({cases.length})</span>
        </button>
        {isBootstrapAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab('admins')}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'admins'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
            <span>관리자 권한</span>
          </button>
        )}
      </div>

      {/* TAB 1: HWPX Upload & Review */}
      {activeTab === 'upload' && (
        <div className="space-y-6">
          {/* Upload Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`bg-white border-2 border-dashed rounded-xl p-8 text-center transition-colors ${
              isDragging
                ? 'border-blue-900 bg-blue-50/40'
                : 'border-slate-300 hover:border-slate-400'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".hwpx"
              onChange={handleFileInputChange}
              className="hidden"
            />
            <div className="w-12 h-12 rounded-xl bg-slate-100 text-blue-900 flex items-center justify-center mx-auto mb-3">
              <Upload className="w-6 h-6" />
            </div>
            <h2 className="text-base font-semibold text-slate-900">
              감사 결과 한글파일(.hwpx)을 여기에 끌어다 놓거나 선택하세요
            </h2>
            <p className="text-xs text-slate-500 mt-1.5 max-w-2xl mx-auto leading-relaxed">
              [일련번호: 숫자] 단위로 개별 건을 자동 분리하고, &apos;제 목&apos; 옆 제목·관계법령 및 판단기준·감사결과 확인된 문제점(소제목별 분리 포함)·표 내용·각주(주석)를 그대로 추출합니다.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 mt-5">
              <button
                type="button"
                disabled={isParsing}
                onClick={() => fileInputRef.current?.click()}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-900 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                {isParsing ? '파일 분석 중...' : 'HWPX 파일 선택'}
              </button>
              <button
                type="button"
                disabled={isParsing}
                onClick={handleLoadSampleIntoParser}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <Sparkles className="w-4 h-4 text-blue-900" />
                <span>표준양식 샘플 HWPX 파싱 체험</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadSample}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                <span>샘플 HWPX 다운로드</span>
              </button>
            </div>
          </div>

          {parseError && (
            <div className="p-4 text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl">
              {parseError}
            </div>
          )}

          {/* Parsed HWPX Review Workspace */}
          {parsedResult && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                    <span className="font-mono font-medium text-slate-800">
                      {parsedResult.fileName}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(parsedResult.fileSize)}</span>
                    <span aria-hidden="true">·</span>
                    <span>섹션 {parsedResult.sectionCount}개</span>
                    <span aria-hidden="true">·</span>
                    <span>표 {parsedResult.tableCount}개</span>
                    <span aria-hidden="true">·</span>
                    <span>주석 {parsedResult.footnoteCount}개</span>
                  </div>
                  <h2 className="text-lg font-bold text-slate-900 mt-1">
                    파싱 결과 검수 및 등록 ({parsedResult.cases.filter((c) => c.selected).length}건 선택됨)
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowRawText((v) => !v)}
                    className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                  >
                    {showRawText ? '원문 숨기기' : '추출 원문 보기'}
                  </button>
                  <button
                    type="button"
                    disabled={isBatchSummarizing || isSavingBatch}
                    onClick={handlePreGenerateAllSummaries}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-900 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap"
                  >
                    {isBatchSummarizing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>AI 요약 미리 생성</span>
                  </button>
                  <button
                    type="button"
                    onClick={addDraftCase}
                    className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>사례 추가</span>
                  </button>
                  <button
                    type="button"
                    disabled={isSavingBatch}
                    onClick={() => setParsedResult(null)}
                    className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
                  >
                    취소
                  </button>
                  <button
                    type="button"
                    disabled={isSavingBatch || isBatchSummarizing}
                    onClick={handlePublishBatch}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-900 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    {isSavingBatch && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>
                      {saveProgressText
                        ? saveProgressText
                        : `선택 사례 ${parsedResult.cases.filter((c) => c.selected).length}건 저장 및 등록`}
                    </span>
                  </button>
                </div>
              </div>

              {/* Document-Level Metadata Inputs + Auto AI Summary Toggle */}
              <div className="space-y-3 bg-slate-50 border border-slate-200 rounded-lg p-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <label className="block space-y-1 sm:col-span-2">
                    <span className="text-xs font-medium text-slate-600">문서 제목</span>
                    <input
                      type="text"
                      value={parsedResult.documentTitle}
                      onChange={(e) =>
                        setParsedResult({ ...parsedResult, documentTitle: e.target.value })
                      }
                      className="w-full px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-900"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-600">감사연도</span>
                    <input
                      type="number"
                      min={2000}
                      max={2100}
                      value={parsedResult.auditYear}
                      onChange={(e) =>
                        setParsedResult({
                          ...parsedResult,
                          auditYear: Number(e.target.value) || new Date().getFullYear(),
                        })
                      }
                      className="w-full px-3 py-1.5 text-sm bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:border-blue-900"
                    />
                  </label>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={autoSummarizeOnSave}
                    onChange={(e) => setAutoSummarizeOnSave(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-blue-900 focus:ring-blue-900"
                  />
                  <span className="font-medium text-slate-800">
                    등록 시 각 감사 건의 AI 핵심요약(1~2줄) 자동 생성 및 DB 저장
                  </span>
                  <span className="text-slate-500">
                    (검색 화면에서는 저장된 요약을 바로 표시해 API를 재호출하지 않습니다)
                  </span>
                </label>
              </div>

              {showRawText && (
                <div className="border border-slate-200 rounded-lg bg-slate-50 p-4 max-h-64 overflow-y-auto">
                  <div className="text-xs font-semibold text-slate-700 mb-2">
                    HWPX 추출 원문 텍스트 (표는 마크다운 파이프 형식으로 보존됨)
                  </div>
                  <pre className="text-xs text-slate-700 whitespace-pre-wrap font-sans leading-relaxed">
                    {parsedResult.rawText}
                  </pre>
                </div>
              )}

              {/* Extracted Draft Cases */}
              <div className="space-y-5">
                {parsedResult.cases.map((draft, idx) => (
                  <div
                    key={draft.tempId}
                    className={`border rounded-xl p-5 space-y-4 ${
                      draft.selected
                        ? 'border-slate-300 bg-white'
                        : 'border-slate-200 bg-slate-50/70 opacity-70'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={draft.selected}
                          onChange={(e) =>
                            updateDraftCase(draft.tempId, { selected: e.target.checked })
                          }
                          className="w-4 h-4 rounded border-slate-300 text-blue-900 focus:ring-blue-900"
                        />
                        <span className="tabular-nums">추출 건 #{idx + 1}</span>
                      </label>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setDraftEditModeIds((prev) => ({
                              ...prev,
                              [draft.tempId]: !prev[draft.tempId],
                            }))
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                        >
                          {draftEditModeIds[draft.tempId] ? (
                            <>
                              <Eye className="w-3 h-3 text-blue-900" />
                              <span>카드 미리보기</span>
                            </>
                          ) : (
                            <>
                              <Edit3 className="w-3 h-3" />
                              <span>텍스트 편집</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAddDraftSubItem(draft.tempId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-900 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100"
                        >
                          <Plus className="w-3 h-3" />
                          <span>소제목 항목 추가</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAddDraftFootnote(draft.tempId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md hover:bg-slate-100"
                        >
                          <Plus className="w-3 h-3" />
                          <span>주석 추가</span>
                        </button>
                        <select
                          value={draft.status}
                          onChange={(e) =>
                            updateDraftCase(draft.tempId, {
                              status: e.target.value as CaseStatus,
                            })
                          }
                          aria-label="공개 상태"
                          className="px-2.5 py-1 text-xs font-medium bg-slate-50 border border-slate-200 rounded-md"
                        >
                          <option value="published">게시됨 (검색 노출)</option>
                          <option value="draft">임시저장 (비공개)</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => removeDraftCase(draft.tempId)}
                          className="p-1.5 text-slate-400 hover:text-red-700 rounded hover:bg-red-50 transition-colors"
                          aria-label="추출 사례 제거"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                      <label className="md:col-span-3 block space-y-1">
                        <span className="text-xs font-medium text-slate-600">일련번호</span>
                        <input
                          type="text"
                          value={draft.caseNumber}
                          onChange={(e) =>
                            updateDraftCase(draft.tempId, { caseNumber: e.target.value })
                          }
                          className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-md"
                        />
                      </label>
                      <label className="md:col-span-6 block space-y-1">
                        <span className="text-xs font-medium text-slate-600">제목 (필수)</span>
                        <input
                          type="text"
                          value={draft.title}
                          onChange={(e) =>
                            updateDraftCase(draft.tempId, { title: e.target.value })
                          }
                          className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                        />
                      </label>
                      <label className="md:col-span-3 block space-y-1">
                        <span className="text-xs font-medium text-slate-600">분류 (8종)</span>
                        <select
                          value={draft.category}
                          onChange={(e) =>
                            updateDraftCase(draft.tempId, {
                              category: e.target.value as AuditCategory,
                            })
                          }
                          className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                        >
                          {AUDIT_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    {/* Draft AI Summary Strip / Editor */}
                    <div className="bg-blue-50/70 border border-blue-100 rounded-lg px-4 py-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-950">
                          <Sparkles className="w-3.5 h-3.5 text-blue-800" />
                          <span>AI 핵심요약 (저장될 1~2줄 요약)</span>
                        </span>
                        <button
                          type="button"
                          disabled={Boolean(generatingDraftSummaryIds[draft.tempId])}
                          onClick={() => void handleGenerateSingleDraftSummary(draft)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-900 bg-white border border-blue-200 rounded hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap"
                        >
                          {generatingDraftSummaryIds[draft.tempId] ? (
                            <>
                              <Loader2 className="w-3 h-3 animate-spin" />
                              <span>생성 중...</span>
                            </>
                          ) : (
                            <>
                              <Sparkles className="w-3 h-3" />
                              <span>
                                {(draft.aiSummary || '').trim() ? '다시 생성' : '요약 생성'}
                              </span>
                            </>
                          )}
                        </button>
                      </div>
                      {draftEditModeIds[draft.tempId] ? (
                        <textarea
                          rows={2}
                          value={draft.aiSummary || ''}
                          onChange={(e) =>
                            updateDraftCase(draft.tempId, { aiSummary: e.target.value })
                          }
                          placeholder="등록 시 자동 생성되며, 필요하면 직접 입력·수정할 수 있습니다."
                          className="w-full px-3 py-1.5 text-xs sm:text-sm bg-white border border-blue-200 rounded-md leading-relaxed"
                        />
                      ) : (draft.aiSummary || '').trim() ? (
                        <p className="text-xs sm:text-sm text-slate-800 leading-relaxed">
                          {draft.aiSummary}
                        </p>
                      ) : (
                        <p className="text-xs text-slate-500">
                          {autoSummarizeOnSave
                            ? '저장 및 등록 시 AI 핵심요약이 자동으로 생성되어 함께 저장됩니다.'
                            : '아직 생성된 요약이 없습니다. 우측 버튼으로 미리 생성할 수 있습니다.'}
                        </p>
                      )}
                    </div>

                    {/* Content: Preview mode (default) or Text Edit mode */}
                    {!draftEditModeIds[draft.tempId] ? (
                      <div className="space-y-4 bg-slate-50/70 border border-slate-200 rounded-lg p-4 sm:p-5">
                        {draft.subItems.length > 0 ? (
                          <div className="space-y-5">
                            {draft.subItems.map((sub, sIdx) => (
                              <div
                                key={sIdx}
                                className={
                                  sIdx > 0
                                    ? 'pt-5 border-t border-slate-200 space-y-3'
                                    : 'space-y-3'
                                }
                              >
                                <h4 className="text-sm sm:text-base font-semibold text-slate-900">
                                  <span className="text-blue-900 tabular-nums mr-1.5">
                                    소제목 {sIdx + 1}.
                                  </span>
                                  {sub.subtitle}
                                </h4>
                                <div className="space-y-3 pl-0 sm:pl-2">
                                  <div className="space-y-1.5">
                                    <div className="text-xs font-semibold text-slate-700">
                                      가. 관계법령 및 판단기준
                                    </div>
                                    <RichAuditContent text={sub.legalBasis} terms={[]} />
                                  </div>
                                  <div className="space-y-1.5 pt-2 border-t border-slate-200/70">
                                    <div className="text-xs font-semibold text-slate-700">
                                      나. 감사결과 확인된 문제점
                                    </div>
                                    <RichAuditContent text={sub.findingDetails} terms={[]} />
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="space-y-4">
                            <div className="space-y-1.5">
                              <div className="text-xs font-semibold text-slate-700">
                                관계법령 및 판단기준
                              </div>
                              <RichAuditContent text={draft.legalBasis} terms={[]} />
                            </div>
                            <div className="space-y-1.5 pt-3 border-t border-slate-200/70">
                              <div className="text-xs font-semibold text-slate-700">
                                감사결과 확인된 문제점
                              </div>
                              <RichAuditContent text={draft.findingDetails} terms={[]} />
                            </div>
                          </div>
                        )}
                      </div>
                    ) : draft.subItems.length > 0 ? (
                      <div className="space-y-4 bg-slate-50 border border-slate-200 rounded-lg p-4">
                        <div className="text-xs font-semibold text-slate-700">
                          소제목별 세부 구성 ({draft.subItems.length}개)
                        </div>
                        {draft.subItems.map((sub, sIdx) => (
                          <div
                            key={sIdx}
                            className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <label className="flex-1 block space-y-1">
                                <span className="text-xs font-semibold text-blue-900">
                                  소제목 {sIdx + 1}
                                </span>
                                <input
                                  type="text"
                                  value={sub.subtitle}
                                  onChange={(e) => {
                                    const next = [...draft.subItems];
                                    next[sIdx] = { ...next[sIdx], subtitle: e.target.value };
                                    updateDraftCase(draft.tempId, { subItems: next });
                                  }}
                                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                                />
                              </label>
                              <button
                                type="button"
                                onClick={() => {
                                  const remaining = draft.subItems.filter((_, i) => i !== sIdx);
                                  updateDraftCase(draft.tempId, { subItems: remaining });
                                }}
                                className="mt-5 p-1.5 text-slate-400 hover:text-red-700 rounded hover:bg-red-50"
                                title="소제목 항목 삭제"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                              <label className="block space-y-1">
                                <span className="text-xs font-medium text-slate-600">
                                  관계법령 및 판단기준 {sIdx + 1}
                                </span>
                                <textarea
                                  rows={4}
                                  value={sub.legalBasis}
                                  onChange={(e) => {
                                    const next = [...draft.subItems];
                                    next[sIdx] = { ...next[sIdx], legalBasis: e.target.value };
                                    updateDraftCase(draft.tempId, { subItems: next });
                                  }}
                                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md leading-relaxed font-sans"
                                />
                              </label>
                              <label className="block space-y-1">
                                <span className="text-xs font-medium text-slate-600">
                                  감사결과 확인된 문제점 {sIdx + 1}
                                </span>
                                <textarea
                                  rows={4}
                                  value={sub.findingDetails}
                                  onChange={(e) => {
                                    const next = [...draft.subItems];
                                    next[sIdx] = {
                                      ...next[sIdx],
                                      findingDetails: e.target.value,
                                    };
                                    updateDraftCase(draft.tempId, { subItems: next });
                                  }}
                                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md leading-relaxed font-sans"
                                />
                              </label>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                        <label className="block space-y-1">
                          <span className="text-xs font-medium text-slate-600">
                            관계법령 및 판단기준 (표 포함)
                          </span>
                          <textarea
                            rows={5}
                            value={draft.legalBasis}
                            onChange={(e) =>
                              updateDraftCase(draft.tempId, { legalBasis: e.target.value })
                            }
                            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md leading-relaxed"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-xs font-medium text-slate-600">
                            감사결과 확인된 문제점 (표 포함)
                          </span>
                          <textarea
                            rows={5}
                            value={draft.findingDetails}
                            onChange={(e) =>
                              updateDraftCase(draft.tempId, { findingDetails: e.target.value })
                            }
                            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md leading-relaxed"
                          />
                        </label>
                      </div>
                    )}

                    {/* Footnotes Editor */}
                    {draft.footnotes.length > 0 && (
                      <div className="space-y-2 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
                        <span className="text-xs font-semibold text-slate-700 block">
                          주석 ({draft.footnotes.length}개)
                        </span>
                        <div className="space-y-2">
                          {draft.footnotes.map((fn, fIdx) => (
                            <div key={fIdx} className="flex items-start gap-2">
                              <input
                                type="text"
                                value={fn.marker}
                                onChange={(e) => {
                                  const next = [...draft.footnotes];
                                  next[fIdx] = { ...next[fIdx], marker: e.target.value };
                                  updateDraftCase(draft.tempId, { footnotes: next });
                                }}
                                className="w-16 px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white"
                              />
                              <input
                                type="text"
                                value={fn.text}
                                onChange={(e) => {
                                  const next = [...draft.footnotes];
                                  next[fIdx] = { ...next[fIdx], text: e.target.value };
                                  updateDraftCase(draft.tempId, { footnotes: next });
                                }}
                                placeholder="주석 내용을 입력하세요"
                                className="flex-1 px-2.5 py-1 text-xs border border-slate-300 rounded bg-white"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  updateDraftCase(draft.tempId, {
                                    footnotes: draft.footnotes.filter((_, i) => i !== fIdx),
                                  })
                                }
                                className="p-1 text-slate-400 hover:text-red-700"
                                aria-label="주석 삭제"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Keywords Editor */}
                    <div className="space-y-2">
                      <span className="text-xs font-medium text-slate-600 block">
                        검색 색인 키워드 (최대 15개)
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {draft.keywords.map((kw) => (
                          <span
                            key={kw}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium bg-slate-100 text-slate-800 border border-slate-200 rounded"
                          >
                            <span>#{kw}</span>
                            <button
                              type="button"
                              onClick={() =>
                                updateDraftCase(draft.tempId, {
                                  keywords: draft.keywords.filter((k) => k !== kw),
                                })
                              }
                              className="text-slate-400 hover:text-red-700"
                              aria-label={`${kw} 키워드 삭제`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="text"
                            placeholder="키워드 추가"
                            value={newKeywordInputs[draft.tempId] || ''}
                            onChange={(e) =>
                              setNewKeywordInputs((prev) => ({
                                ...prev,
                                [draft.tempId]: e.target.value,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddDraftKeyword(draft.tempId);
                              }
                            }}
                            className="w-28 px-2.5 py-1 text-xs border border-slate-300 rounded"
                          />
                          <button
                            type="button"
                            onClick={() => handleAddDraftKeyword(draft.tempId)}
                            className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded"
                          >
                            추가
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Uploaded HWPX Files Management */}
      {activeTab === 'files' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
            <h2 className="text-base font-semibold text-slate-900">
              업로드된 HWPX 감사결과 파일 목록
            </h2>
            <button
              type="button"
              onClick={() => setActiveTab('upload')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-900 rounded-lg hover:bg-blue-800 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>새 HWPX 업로드</span>
            </button>
          </div>

          {files.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <FileText className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm text-slate-600">
                아직 등록된 HWPX 파일이 없습니다. 파일을 업로드해 감사사례를 구축해 보세요.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">문서 제목 / 원본 파일명</th>
                    <th className="py-3 px-4 text-right">연도</th>
                    <th className="py-3 px-4 text-right">사례 수</th>
                    <th className="py-3 px-4 text-right">등록일</th>
                    <th className="py-3 px-4 text-right">관리</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {files.map((file) => {
                    const linkedCases = casesCountByFile.get(file.id) || [];
                    return (
                      <tr key={file.id} className="hover:bg-slate-50/70">
                        <td className="py-3.5 px-4 max-w-lg">
                          <div className="font-medium text-slate-900 truncate">
                            {file.documentTitle}
                          </div>
                          <div className="text-xs font-mono text-slate-500 mt-0.5 truncate">
                            {file.fileName} · {formatBytes(file.fileSize)}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right tabular-nums text-slate-700">
                          {file.auditYear}
                        </td>
                        <td className="py-3.5 px-4 text-right tabular-nums font-medium text-blue-900">
                          <button
                            type="button"
                            onClick={() => {
                              setCaseFilterFileId(file.id);
                              setActiveTab('cases');
                            }}
                            className="hover:underline"
                          >
                            {linkedCases.length}건
                          </button>
                        </td>
                        <td className="py-3.5 px-4 text-right tabular-nums text-xs text-slate-500">
                          {formatTimestamp(file.createdAt)}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setEditingFile(file)}
                              className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100"
                              title="파일 메타 수정"
                              aria-label="파일 메타 수정"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmState({
                                  title: 'HWPX 파일 및 소속 사례 삭제',
                                  description: `'${file.fileName}' 파일과 연결된 감사사례 ${linkedCases.length}건이 모두 영구 삭제됩니다. 계속하시겠습니까?`,
                                  onConfirm: async () => {
                                    await deleteAuditFileAndCases(
                                      file.id,
                                      linkedCases.map((c) => c.id)
                                    );
                                    setStatusBanner(
                                      `파일과 소속 사례 ${linkedCases.length}건이 삭제되었습니다.`
                                    );
                                  },
                                })
                              }
                              className="p-1.5 text-slate-500 hover:text-red-700 rounded hover:bg-red-50"
                              title="파일 삭제"
                              aria-label="파일 삭제"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: All Cases Management */}
      {activeTab === 'cases' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={caseSearchText}
                  onChange={(e) => setCaseSearchText(e.target.value)}
                  placeholder="제목·일련번호·키워드 필터"
                  className="pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-blue-900 w-52"
                />
              </div>
              <select
                value={caseFilterFileId}
                onChange={(e) => setCaseFilterFileId(e.target.value)}
                aria-label="원본 파일 필터"
                className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg max-w-[220px]"
              >
                <option value="all">전체 HWPX 파일</option>
                {files.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.fileName}
                  </option>
                ))}
              </select>
              <select
                value={caseFilterStatus}
                onChange={(e) => setCaseFilterStatus(e.target.value)}
                aria-label="상태 필터"
                className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              >
                <option value="all">전체 상태</option>
                <option value="published">게시됨</option>
                <option value="draft">임시저장</option>
                <option value="archived">보관됨</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {filteredAdminCases.some((c) => !(c.aiSummary || '').trim()) && (
                <button
                  type="button"
                  disabled={isBackfillingSummaries}
                  onClick={() => void handleBackfillMissingSummaries()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-900 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap"
                >
                  {isBackfillingSummaries ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {backfillProgressText
                      ? backfillProgressText
                      : `미요약 사례 AI 일괄 생성 (${
                          filteredAdminCases.filter((c) => !(c.aiSummary || '').trim()).length
                        }건)`}
                  </span>
                </button>
              )}
              <button
                type="button"
                disabled={files.length === 0}
                onClick={openManualCaseModal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-900 rounded-lg hover:bg-blue-800 disabled:opacity-40 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>개별 사례 추가</span>
              </button>
            </div>
          </div>

          {backfillError && (
            <div className="px-6 py-3 text-xs text-red-800 bg-red-50 border-b border-red-200 flex items-center justify-between gap-2">
              <span>{backfillError}</span>
              <button
                type="button"
                onClick={() => setBackfillError(null)}
                className="text-red-700 hover:text-red-950 p-0.5"
                aria-label="오류 닫기"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {filteredAdminCases.length === 0 ? (
            <div className="p-12 text-center text-sm text-slate-600">
              조건에 해당하는 감사사례가 없습니다.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">일련번호 · 제목</th>
                    <th className="py-3 px-4">분류</th>
                    <th className="py-3 px-4">구성</th>
                    <th className="py-3 px-4 text-right">연도</th>
                    <th className="py-3 px-4">상태</th>
                    <th className="py-3 px-4 text-right">관리</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredAdminCases.map((c) => {
                    const badge = statusLabel(c.status);
                    return (
                      <tr key={c.id} className="hover:bg-slate-50/70">
                        <td className="py-3.5 px-4 max-w-md">
                          <div className="font-medium text-slate-900 truncate">{c.title}</div>
                          <div className="text-xs text-slate-500 mt-0.5 truncate">
                            <span className="font-mono">{c.caseNumber}</span>
                            <span className="mx-1.5">·</span>
                            <span className="font-mono">{c.fileName}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                          {c.category}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600 whitespace-nowrap tabular-nums">
                          {c.subItems && c.subItems.length > 0
                            ? `소제목 ${c.subItems.length}개`
                            : '기본 구성'}
                          {c.footnotes && c.footnotes.length > 0
                            ? ` · 주석 ${c.footnotes.length}`
                            : ''}
                          {(c.aiSummary || '').trim() ? (
                            <span className="text-blue-900 font-medium"> · AI요약됨</span>
                          ) : (
                            <span className="text-slate-400"> · 미요약</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right tabular-nums text-slate-700">
                          {c.auditYear}
                        </td>
                        <td className="py-3.5 px-4">
                          <select
                            value={c.status}
                            onChange={(e) =>
                              handleQuickToggleStatus(c, e.target.value as CaseStatus)
                            }
                            aria-label={`${c.title} 상태 변경`}
                            className={`px-2 py-1 text-xs font-medium rounded border cursor-pointer ${badge.style}`}
                          >
                            <option value="published">게시됨</option>
                            <option value="draft">임시저장</option>
                            <option value="archived">보관됨</option>
                          </select>
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setEditingCase(c)}
                              className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100"
                              title="사례 수정"
                              aria-label="사례 수정"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmState({
                                  title: '감사사례 삭제',
                                  description: `'${c.title}' 사례를 영구 삭제합니다. 계속하시겠습니까?`,
                                  onConfirm: async () => {
                                    await deleteAuditCase(c.id);
                                    setStatusBanner('감사사례가 삭제되었습니다.');
                                  },
                                })
                              }
                              className="p-1.5 text-slate-500 hover:text-red-700 rounded hover:bg-red-50"
                              title="사례 삭제"
                              aria-label="사례 삭제"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Admin Delegation (Bootstrap Admin Only) */}
      {activeTab === 'admins' && isBootstrapAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleAddAdmin}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2 font-semibold text-slate-900">
              <UserPlus className="w-4 h-4 text-blue-900" />
              <h2>보조 관리자 추가</h2>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              관리자 화면에 로그인한 사용자의 Firebase UID를 등록하면 HWPX 파일 업로드 및 사례 관리 권한을 부여할 수 있습니다.
            </p>
            {adminActionError && (
              <div className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg">
                {adminActionError}
              </div>
            )}
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">대상 사용자 UID</span>
              <input
                type="text"
                required
                value={newAdminUid}
                onChange={(e) => setNewAdminUid(e.target.value)}
                placeholder="예: a1B2c3D4e5F6..."
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">담당자 이름 / 부서</span>
              <input
                type="text"
                required
                value={newAdminLabel}
                onChange={(e) => setNewAdminLabel(e.target.value)}
                placeholder="예: 감사실 홍길동 주무관"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </label>
            <button
              type="submit"
              className="w-full px-4 py-2 text-sm font-medium text-white bg-blue-900 rounded-lg hover:bg-blue-800 transition-colors"
            >
              관리자 권한 부여
            </button>
          </form>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">등록된 관리자 목록</h2>
            </div>
            <div className="divide-y divide-slate-200 text-sm">
              <div className="px-6 py-4 flex items-center justify-between gap-4 bg-slate-50/70">
                <div>
                  <div className="font-semibold text-slate-900">최고 관리자 (기본 계정)</div>
                  <div className="text-xs text-slate-500 mt-0.5">{BOOTSTRAP_ADMIN_EMAIL}</div>
                </div>
                <span className="px-2 py-0.5 text-xs font-medium text-blue-900 bg-blue-50 border border-blue-200 rounded">
                  고정 권한
                </span>
              </div>
              {admins.length === 0 ? (
                <div className="px-6 py-8 text-center text-xs text-slate-500">
                  추가 등록된 보조 관리자가 없습니다.
                </div>
              ) : (
                admins.map((adm) => (
                  <div
                    key={adm.uid}
                    className="px-6 py-4 flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900">{adm.label}</div>
                      <div className="text-xs font-mono text-slate-500 truncate mt-0.5">
                        {adm.uid}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmState({
                          title: '관리자 권한 해제',
                          description: `'${adm.label}' 계정의 관리자 권한을 해제하시겠습니까?`,
                          onConfirm: async () => {
                            await removeDelegatedAdmin(adm.uid);
                            setStatusBanner('관리자 권한이 해제되었습니다.');
                          },
                        })
                      }
                      className="px-3 py-1.5 text-xs font-medium text-red-700 border border-red-200 rounded-lg hover:bg-red-50 shrink-0"
                    >
                      권한 해제
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit Case Modal */}
      {editingCase && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveEditedCase}
            className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">감사사례 수정</h3>
              <button
                type="button"
                onClick={() => setEditingCase(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-600">일련번호</span>
                  <input
                    type="text"
                    value={editingCase.caseNumber}
                    onChange={(e) =>
                      setEditingCase({ ...editingCase, caseNumber: e.target.value })
                    }
                    className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </label>
                <label className="sm:col-span-3 block space-y-1">
                  <span className="text-xs font-medium text-slate-600">제목</span>
                  <input
                    type="text"
                    required
                    value={editingCase.title}
                    onChange={(e) =>
                      setEditingCase({ ...editingCase, title: e.target.value })
                    }
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-600">감사연도</span>
                  <input
                    type="number"
                    min={2000}
                    max={2100}
                    value={editingCase.auditYear}
                    onChange={(e) =>
                      setEditingCase({
                        ...editingCase,
                        auditYear: Number(e.target.value) || 2025,
                      })
                    }
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md tabular-nums"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-600">분류</span>
                  <select
                    value={editingCase.category}
                    onChange={(e) =>
                      setEditingCase({
                        ...editingCase,
                        category: e.target.value as AuditCategory,
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    {AUDIT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-600">공개 상태</span>
                  <select
                    value={editingCase.status}
                    onChange={(e) =>
                      setEditingCase({
                        ...editingCase,
                        status: e.target.value as CaseStatus,
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="published">게시됨</option>
                    <option value="draft">임시저장</option>
                    <option value="archived">보관됨</option>
                  </select>
                </label>
              </div>

              <div className="flex items-center justify-between pt-2">
                <span className="text-xs font-semibold text-slate-700">본문 구성</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const nextSubs: AuditSubItem[] =
                        editingCase.subItems.length === 0
                          ? [
                              {
                                subtitle: '소제목 1',
                                legalBasis: editingCase.legalBasis,
                                findingDetails: editingCase.findingDetails,
                              },
                              { subtitle: '소제목 2', legalBasis: '', findingDetails: '' },
                            ]
                          : [
                              ...editingCase.subItems,
                              {
                                subtitle: `소제목 ${editingCase.subItems.length + 1}`,
                                legalBasis: '',
                                findingDetails: '',
                              },
                            ];
                      setEditingCase({
                        ...editingCase,
                        subItems: nextSubs,
                        legalBasis: '',
                        findingDetails: '',
                      });
                    }}
                    className="px-2.5 py-1 text-xs font-medium text-blue-900 bg-blue-50 border border-blue-200 rounded"
                  >
                    + 소제목 추가
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const nextNum = (editingCase.footnotes || []).length + 1;
                      setEditingCase({
                        ...editingCase,
                        footnotes: [
                          ...(editingCase.footnotes || []),
                          { marker: `${nextNum})`, text: '' },
                        ],
                      });
                    }}
                    className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded"
                  >
                    + 주석 추가
                  </button>
                </div>
              </div>

              {editingCase.subItems && editingCase.subItems.length > 0 ? (
                <div className="space-y-3 bg-slate-50 border border-slate-200 rounded-lg p-4">
                  {editingCase.subItems.map((sub, sIdx) => (
                    <div
                      key={sIdx}
                      className="bg-white border border-slate-200 rounded-lg p-4 space-y-3"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={sub.subtitle}
                          onChange={(e) => {
                            const next = [...editingCase.subItems];
                            next[sIdx] = { ...next[sIdx], subtitle: e.target.value };
                            setEditingCase({ ...editingCase, subItems: next });
                          }}
                          placeholder={`소제목 ${sIdx + 1}`}
                          className="flex-1 px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setEditingCase({
                              ...editingCase,
                              subItems: editingCase.subItems.filter((_, i) => i !== sIdx),
                            })
                          }
                          className="p-1.5 text-slate-400 hover:text-red-700"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-slate-600">
                          관계법령 및 판단기준 {sIdx + 1}
                        </span>
                        <textarea
                          rows={3}
                          value={sub.legalBasis}
                          onChange={(e) => {
                            const next = [...editingCase.subItems];
                            next[sIdx] = { ...next[sIdx], legalBasis: e.target.value };
                            setEditingCase({ ...editingCase, subItems: next });
                          }}
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-slate-600">
                          감사결과 확인된 문제점 {sIdx + 1}
                        </span>
                        <textarea
                          rows={4}
                          value={sub.findingDetails}
                          onChange={(e) => {
                            const next = [...editingCase.subItems];
                            next[sIdx] = { ...next[sIdx], findingDetails: e.target.value };
                            setEditingCase({ ...editingCase, subItems: next });
                          }}
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                        />
                      </label>
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-600">
                      관계법령 및 판단기준
                    </span>
                    <textarea
                      rows={4}
                      value={editingCase.legalBasis}
                      onChange={(e) =>
                        setEditingCase({ ...editingCase, legalBasis: e.target.value })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-600">
                      감사결과 확인된 문제점
                    </span>
                    <textarea
                      rows={6}
                      value={editingCase.findingDetails}
                      onChange={(e) =>
                        setEditingCase({ ...editingCase, findingDetails: e.target.value })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </label>
                </>
              )}

              {editingCase.footnotes && editingCase.footnotes.length > 0 && (
                <div className="space-y-2 bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <span className="text-xs font-semibold text-slate-700 block">주석</span>
                  {editingCase.footnotes.map((fn, fIdx) => (
                    <div key={fIdx} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={fn.marker}
                        onChange={(e) => {
                          const next = [...editingCase.footnotes];
                          next[fIdx] = { ...next[fIdx], marker: e.target.value };
                          setEditingCase({ ...editingCase, footnotes: next });
                        }}
                        className="w-16 px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white"
                      />
                      <input
                        type="text"
                        value={fn.text}
                        onChange={(e) => {
                          const next = [...editingCase.footnotes];
                          next[fIdx] = { ...next[fIdx], text: e.target.value };
                          setEditingCase({ ...editingCase, footnotes: next });
                        }}
                        className="flex-1 px-2.5 py-1 text-xs border border-slate-300 rounded bg-white"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setEditingCase({
                            ...editingCase,
                            footnotes: editingCase.footnotes.filter((_, i) => i !== fIdx),
                          })
                        }
                        className="p-1 text-slate-400 hover:text-red-700"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-1.5 bg-blue-50/60 border border-blue-100 rounded-lg p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-950">
                    <Sparkles className="w-3.5 h-3.5 text-blue-800" />
                    <span>AI 핵심요약 (1~2줄)</span>
                  </span>
                  <button
                    type="button"
                    disabled={modalSummarizing}
                    onClick={async () => {
                      setModalSummarizing(true);
                      try {
                        const summary = await fetchAiSummaryForCase({
                          title: editingCase.title,
                          legalBasis: editingCase.legalBasis,
                          findingDetails: editingCase.findingDetails,
                          subItems: editingCase.subItems,
                        });
                        if (summary) {
                          setEditingCase({ ...editingCase, aiSummary: summary });
                        }
                      } finally {
                        setModalSummarizing(false);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-900 bg-white border border-blue-200 rounded hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap"
                  >
                    {modalSummarizing ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" />
                        <span>생성 중...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3 h-3" />
                        <span>AI 자동 생성</span>
                      </>
                    )}
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={editingCase.aiSummary || ''}
                  onChange={(e) =>
                    setEditingCase({ ...editingCase, aiSummary: e.target.value })
                  }
                  placeholder="관계법령 및 판단기준과 문제점의 핵심 요약 (1~2줄)"
                  className="w-full px-3 py-1.5 text-sm bg-white border border-blue-200 rounded-md leading-relaxed"
                />
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-600">
                  키워드 (쉼표로 구분, 최대 15개)
                </span>
                <input
                  type="text"
                  value={(editingCase.keywords || []).join(', ')}
                  onChange={(e) =>
                    setEditingCase({
                      ...editingCase,
                      keywords: e.target.value
                        .split(',')
                        .map((k) => k.trim())
                        .filter(Boolean)
                        .slice(0, 15),
                    })
                  }
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 px-6 py-4 border-t border-slate-200 bg-slate-50 rounded-b-xl">
              <button
                type="button"
                onClick={() => setEditingCase(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={modalBusy}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-900 rounded-lg hover:bg-blue-800 disabled:opacity-50"
              >
                {modalBusy ? '저장 중...' : '변경사항 저장'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit File Metadata Modal */}
      {editingFile && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveEditedFile}
            className="bg-white border border-slate-200 rounded-xl max-w-lg w-full"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">HWPX 파일 정보 수정</h3>
              <button
                type="button"
                onClick={() => setEditingFile(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-600">문서 제목</span>
                <input
                  type="text"
                  required
                  value={editingFile.documentTitle}
                  onChange={(e) =>
                    setEditingFile({ ...editingFile, documentTitle: e.target.value })
                  }
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-600">감사연도</span>
                  <input
                    type="number"
                    min={2000}
                    max={2100}
                    value={editingFile.auditYear}
                    onChange={(e) =>
                      setEditingFile({
                        ...editingFile,
                        auditYear: Number(e.target.value) || 2025,
                      })
                    }
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md tabular-nums"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-600">파일 상태</span>
                  <select
                    value={editingFile.status}
                    onChange={(e) =>
                      setEditingFile({
                        ...editingFile,
                        status: e.target.value as FileStatus,
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="active">활성</option>
                    <option value="archived">보관됨</option>
                  </select>
                </label>
              </div>
            </div>
            <div className="flex justify-end gap-2 px-6 py-4 border-t border-slate-200 bg-slate-50 rounded-b-xl">
              <button
                type="button"
                onClick={() => setEditingFile(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={modalBusy}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-900 rounded-lg hover:bg-blue-800 disabled:opacity-50"
              >
                {modalBusy ? '저장 중...' : '저장'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Manual New Case Modal */}
      {creatingManualCase && manualDraft && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveManualCase}
            className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">개별 감사사례 추가</h3>
              <button
                type="button"
                onClick={() => setCreatingManualCase(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-600">소속 HWPX 파일</span>
                <select
                  value={manualFileId}
                  onChange={(e) => setManualFileId(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                >
                  {files.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.fileName} ({f.auditYear}년)
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-600">일련번호</span>
                  <input
                    type="text"
                    value={manualDraft.caseNumber}
                    onChange={(e) =>
                      setManualDraft({ ...manualDraft, caseNumber: e.target.value })
                    }
                    className="w-full px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </label>
                <label className="sm:col-span-2 block space-y-1">
                  <span className="text-xs font-medium text-slate-600">제목 (필수)</span>
                  <input
                    type="text"
                    required
                    value={manualDraft.title}
                    onChange={(e) =>
                      setManualDraft({ ...manualDraft, title: e.target.value })
                    }
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-600">분류</span>
                  <select
                    value={manualDraft.category}
                    onChange={(e) =>
                      setManualDraft({
                        ...manualDraft,
                        category: e.target.value as AuditCategory,
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    {AUDIT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-600">
                  관계법령 및 판단기준
                </span>
                <textarea
                  rows={4}
                  value={manualDraft.legalBasis}
                  onChange={(e) =>
                    setManualDraft({ ...manualDraft, legalBasis: e.target.value })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-600">
                  감사결과 확인된 문제점
                </span>
                <textarea
                  rows={5}
                  required
                  value={manualDraft.findingDetails}
                  onChange={(e) =>
                    setManualDraft({ ...manualDraft, findingDetails: e.target.value })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-600">
                  키워드 (쉼표 구분)
                </span>
                <input
                  type="text"
                  placeholder="예: 채용공고, 면접심사, 서류전형"
                  value={manualDraft.keywords.join(', ')}
                  onChange={(e) =>
                    setManualDraft({
                      ...manualDraft,
                      keywords: e.target.value
                        .split(',')
                        .map((k) => k.trim())
                        .filter(Boolean)
                        .slice(0, 15),
                    })
                  }
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 px-6 py-4 border-t border-slate-200 bg-slate-50 rounded-b-xl">
              <button
                type="button"
                onClick={() => setCreatingManualCase(false)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={modalBusy}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-900 rounded-lg hover:bg-blue-800 disabled:opacity-50"
              >
                {modalBusy ? '등록 중...' : '사례 등록'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirmation Dialog */}
      <ConfirmModal
        isOpen={confirmState !== null}
        title={confirmState?.title || ''}
        description={confirmState?.description || ''}
        isBusy={modalBusy}
        onCancel={() => setConfirmState(null)}
        onConfirm={async () => {
          if (!confirmState) return;
          setModalBusy(true);
          try {
            await confirmState.onConfirm();
            setConfirmState(null);
          } finally {
            setModalBusy(false);
          }
        }}
      />
    </div>
  );
};
