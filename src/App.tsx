import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, signInWithGoogle, signOutUser } from './lib/firebase';
import {
  checkIsAdmin,
  subscribeAdminsList,
  subscribeAllAuditCasesAdmin,
  subscribeAuditFilesAdmin,
  subscribePublishedAuditCases,
} from './lib/auditService';
import type {
  AdminUserRecord,
  AuditCaseRecord,
  AuditFileRecord,
} from './types/audit';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SearchPortal } from './components/SearchPortal';
import { AdminConsole } from './components/AdminConsole';
import { GuideModal } from './components/GuideModal';

type AppView = 'search' | 'admin';

function MainApp() {
  const [activeView, setActiveView] = useState<AppView>('search');
  const [guideOpen, setGuideOpen] = useState(false);

  // Auth & Role State
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isBootstrapAdmin, setIsBootstrapAdmin] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Data State
  const [publishedCases, setPublishedCases] = useState<AuditCaseRecord[]>([]);
  const [casesLoading, setCasesLoading] = useState(true);
  const [adminCases, setAdminCases] = useState<AuditCaseRecord[]>([]);
  const [adminFiles, setAdminFiles] = useState<AuditFileRecord[]>([]);
  const [adminsList, setAdminsList] = useState<AdminUserRecord[]>([]);
  const [dataError, setDataError] = useState<Error | null>(null);

  if (dataError) {
    throw dataError;
  }

  // Subscribe to Auth State
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      const role = await checkIsAdmin(nextUser);
      setIsAdmin(role.isAdmin);
      setIsBootstrapAdmin(role.isBootstrapAdmin);
      setAuthLoading(false);
    });
    return () => unsub();
  }, []);

  // Subscribe to Published Audit Cases (Search Portal)
  useEffect(() => {
    setCasesLoading(true);
    const unsub = subscribePublishedAuditCases(
      (items) => {
        setPublishedCases(items);
        setCasesLoading(false);
      },
      (err) => {
        setCasesLoading(false);
        setDataError(err);
      }
    );
    return () => unsub();
  }, []);

  // Subscribe to Admin Collections when authorized
  useEffect(() => {
    if (!isAdmin) {
      setAdminCases([]);
      setAdminFiles([]);
      return;
    }
    const unsubCases = subscribeAllAuditCasesAdmin(
      (items) => setAdminCases(items),
      (err) => setDataError(err)
    );
    const unsubFiles = subscribeAuditFilesAdmin(
      (items) => setAdminFiles(items),
      (err) => setDataError(err)
    );
    return () => {
      unsubCases();
      unsubFiles();
    };
  }, [isAdmin]);

  // Subscribe to Delegated Admins List (Bootstrap Admin only)
  useEffect(() => {
    if (!isBootstrapAdmin) {
      setAdminsList([]);
      return;
    }
    const unsub = subscribeAdminsList(
      (items) => setAdminsList(items),
      (err) => setDataError(err)
    );
    return () => unsub();
  }, [isBootstrapAdmin]);

  const handleHeaderAuthClick = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      if (user) {
        await signOutUser();
        if (activeView === 'admin') {
          setActiveView('search');
        }
      } else {
        await signInWithGoogle();
      }
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Google 로그인 중 오류가 발생했습니다.'
      );
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand wordmark (single text element) */}
          <button
            type="button"
            onClick={() => setActiveView('search')}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 text-left"
          >
            감사사례 아카이브
          </button>

          {/* Zone 2: Clean single-line text navigation links */}
          <nav className="flex items-center gap-6 sm:gap-8 text-sm font-medium">
            <button
              type="button"
              onClick={() => setActiveView('search')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'search'
                  ? 'border-blue-900 text-slate-900 font-semibold'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
              }`}
            >
              사례 검색
            </button>
            <button
              type="button"
              onClick={() => setActiveView('admin')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'admin'
                  ? 'border-blue-900 text-slate-900 font-semibold'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
              }`}
            >
              자료 관리
            </button>
            <button
              type="button"
              onClick={() => setGuideOpen(true)}
              className="py-1 border-b-2 border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300 transition-colors whitespace-nowrap shrink-0 hidden sm:inline-block"
            >
              이용 안내
            </button>
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              disabled={authBusy}
              onClick={handleHeaderAuthClick}
              className={`px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                user
                  ? 'text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200'
                  : 'text-white bg-blue-900 hover:bg-blue-800'
              }`}
            >
              {user
                ? `${user.email?.split('@')[0] || '계정'} 로그아웃`
                : '관리자 로그인'}
            </button>
          </div>
        </div>
      </header>

      {authError && (
        <div className="bg-red-50 border-b border-red-200 text-red-900 px-4 py-3 text-xs">
          <div className="max-w-[1380px] mx-auto flex items-center justify-between gap-4">
            <span>{authError}</span>
            <button
              type="button"
              onClick={() => setAuthError(null)}
              className="px-2 py-0.5 text-red-700 hover:text-red-950 font-medium shrink-0"
            >
              닫기
            </button>
          </div>
        </div>
      )}

      {/* Main Viewport */}
      <main className="flex-1">
        {activeView === 'search' ? (
          <SearchPortal
            cases={publishedCases}
            isLoading={casesLoading}
            isAdmin={isAdmin}
            onNavigateAdmin={() => setActiveView('admin')}
          />
        ) : (
          <AdminConsole
            user={user}
            isAdmin={isAdmin}
            isBootstrapAdmin={isBootstrapAdmin}
            authLoading={authLoading}
            files={adminFiles}
            cases={adminCases}
            admins={adminsList}
            onNavigateSearch={() => setActiveView('search')}
          />
        )}
      </main>

      {/* Quiet Institutional Footer */}
      <footer className="border-t border-slate-200 bg-white mt-12">
        <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <span>감사사례 아카이브 · HWPX 감사 결과 자료 관리 및 키워드 검색 시스템</span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setGuideOpen(true)}
              className="hover:text-slate-800 transition-colors"
            >
              이용 안내 및 샘플 HWPX
            </button>
            <button
              type="button"
              onClick={() => setActiveView('admin')}
              className="hover:text-slate-800 transition-colors"
            >
              관리자 콘솔
            </button>
          </div>
        </div>
      </footer>

      <GuideModal isOpen={guideOpen} onClose={() => setGuideOpen(false)} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MainApp />
    </ErrorBoundary>
  );
}
