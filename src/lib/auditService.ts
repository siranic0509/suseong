import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import { buildSearchText, clampString } from './hwpxParser';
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
} from '../types/audit';

function createSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function sanitizeKeywords(keywords: string[]): string[] {
  return keywords
    .map((k) => clampString(k, 50))
    .filter((k) => k.length >= 1)
    .slice(0, 15);
}

function sanitizeCategory(cat: string): AuditCategory {
  return (AUDIT_CATEGORIES as readonly string[]).includes(cat)
    ? (cat as AuditCategory)
    : '기타';
}

function sanitizeSubItems(items: AuditSubItem[]): AuditSubItem[] {
  return (items || []).slice(0, 20).map((item) => ({
    subtitle: clampString(item.subtitle || '', 300),
    legalBasis: clampString(item.legalBasis || '', 15000),
    findingDetails: clampString(item.findingDetails || '', 25000),
  }));
}

function sanitizeFootnotes(notes: AuditFootnote[]): AuditFootnote[] {
  return (notes || [])
    .filter((n) => n.marker && n.marker.trim().length > 0)
    .slice(0, 30)
    .map((n) => ({
      marker: clampString(n.marker, 30),
      text: clampString(n.text || '', 5000),
    }));
}

export async function checkIsAdmin(user: User | null): Promise<{
  isAdmin: boolean;
  isBootstrapAdmin: boolean;
}> {
  if (!user || !user.emailVerified) {
    return { isAdmin: false, isBootstrapAdmin: false };
  }
  const isBootstrap = user.email === BOOTSTRAP_ADMIN_EMAIL;
  if (isBootstrap) {
    return { isAdmin: true, isBootstrapAdmin: true };
  }
  try {
    const adminSnap = await getDoc(doc(db, 'admins', user.uid));
    return { isAdmin: adminSnap.exists(), isBootstrapAdmin: false };
  } catch {
    return { isAdmin: false, isBootstrapAdmin: false };
  }
}

export function subscribePublishedAuditCases(
  onData: (cases: AuditCaseRecord[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  const path = 'auditCases';
  const q = query(collection(db, path), where('status', '==', 'published'));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: AuditCaseRecord[] = snapshot.docs.map((d) => {
        const raw = d.data() as Partial<AuditCaseRecord>;
        return {
          id: d.id,
          fileId: raw.fileId || '',
          fileName: raw.fileName || '',
          caseNumber: raw.caseNumber || '',
          title: raw.title || '',
          auditYear: raw.auditYear || new Date().getFullYear(),
          category: sanitizeCategory(raw.category || '기타'),
          legalBasis: raw.legalBasis || '',
          findingDetails: raw.findingDetails || '',
          subItems: Array.isArray(raw.subItems) ? raw.subItems : [],
          footnotes: Array.isArray(raw.footnotes) ? raw.footnotes : [],
          keywords: Array.isArray(raw.keywords) ? raw.keywords : [],
          searchText: raw.searchText || '',
          aiSummary: typeof raw.aiSummary === 'string' ? raw.aiSummary : '',
          status: raw.status || 'published',
          createdBy: raw.createdBy || '',
          createdAt: raw.createdAt || null,
          updatedAt: raw.updatedAt || null,
        };
      });
      items.sort((a, b) => {
        if (b.auditYear !== a.auditYear) return b.auditYear - a.auditYear;
        const aTime = a.createdAt?.toMillis?.() || 0;
        const bTime = b.createdAt?.toMillis?.() || 0;
        return bTime - aTime;
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    }
  );
}

export function subscribeAllAuditCasesAdmin(
  onData: (cases: AuditCaseRecord[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  const path = 'auditCases';
  return onSnapshot(
    collection(db, path),
    (snapshot) => {
      const items: AuditCaseRecord[] = snapshot.docs.map((d) => {
        const raw = d.data() as Partial<AuditCaseRecord>;
        return {
          id: d.id,
          fileId: raw.fileId || '',
          fileName: raw.fileName || '',
          caseNumber: raw.caseNumber || '',
          title: raw.title || '',
          auditYear: raw.auditYear || new Date().getFullYear(),
          category: sanitizeCategory(raw.category || '기타'),
          legalBasis: raw.legalBasis || '',
          findingDetails: raw.findingDetails || '',
          subItems: Array.isArray(raw.subItems) ? raw.subItems : [],
          footnotes: Array.isArray(raw.footnotes) ? raw.footnotes : [],
          keywords: Array.isArray(raw.keywords) ? raw.keywords : [],
          searchText: raw.searchText || '',
          aiSummary: typeof raw.aiSummary === 'string' ? raw.aiSummary : '',
          status: raw.status || 'published',
          createdBy: raw.createdBy || '',
          createdAt: raw.createdAt || null,
          updatedAt: raw.updatedAt || null,
        };
      });
      items.sort((a, b) => {
        const aTime = a.createdAt?.toMillis?.() || 0;
        const bTime = b.createdAt?.toMillis?.() || 0;
        return bTime - aTime;
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    }
  );
}

export function subscribeAuditFilesAdmin(
  onData: (files: AuditFileRecord[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  const path = 'auditFiles';
  return onSnapshot(
    collection(db, path),
    (snapshot) => {
      const items: AuditFileRecord[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<AuditFileRecord, 'id'>),
      }));
      items.sort((a, b) => {
        const aTime = a.createdAt?.toMillis?.() || 0;
        const bTime = b.createdAt?.toMillis?.() || 0;
        return bTime - aTime;
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    }
  );
}

export function subscribeAdminsList(
  onData: (admins: AdminUserRecord[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  const path = 'admins';
  return onSnapshot(
    collection(db, path),
    (snapshot) => {
      const items: AdminUserRecord[] = snapshot.docs.map((d) => ({
        uid: d.id,
        ...(d.data() as Omit<AdminUserRecord, 'uid'>),
      }));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    }
  );
}

export async function publishHwpxBatch(params: {
  fileName: string;
  fileSize: number;
  documentTitle: string;
  auditYear: number;
  sectionCount: number;
  rawTextLength: number;
  cases: DraftAuditCase[];
  uid: string;
}): Promise<{ fileId: string; savedCount: number }> {
  const selectedCases = params.cases.filter((c) => c.selected);
  if (selectedCases.length === 0) {
    throw new Error('저장할 감사사례를 최소 1건 이상 선택해 주세요.');
  }

  const fileId = createSafeId('hwpx');
  const fileName = clampString(params.fileName || 'audit.hwpx', 255);
  const year = Math.min(2100, Math.max(2000, Math.round(params.auditYear || new Date().getFullYear())));

  const batch = writeBatch(db);
  const fileRef = doc(db, 'auditFiles', fileId);

  batch.set(fileRef, {
    fileName,
    fileSize: Math.min(104857600, Math.max(0, Math.round(params.fileSize))),
    documentTitle: clampString(params.documentTitle || fileName, 300),
    auditYear: year,
    sectionCount: Math.min(1000, Math.max(0, Math.round(params.sectionCount))),
    caseCount: Math.min(5000, selectedCases.length),
    rawTextLength: Math.min(10000000, Math.max(0, Math.round(params.rawTextLength))),
    status: 'active',
    uploadedBy: params.uid,
    createdAt: serverTimestamp(),
  });

  for (const c of selectedCases) {
    const caseId = createSafeId('case');
    const caseRef = doc(db, 'auditCases', caseId);
    const caseYear = Math.min(2100, Math.max(2000, Math.round(c.auditYear || year)));
    const category = sanitizeCategory(c.category);
    const keywords = sanitizeKeywords(c.keywords);
    const title = clampString(c.title || '제목 미지정 감사사례', 300);
    const legalBasis = clampString(c.legalBasis || '', 15000);
    const findingDetails = clampString(c.findingDetails || '', 30000);
    const subItems = sanitizeSubItems(c.subItems);
    const footnotes = sanitizeFootnotes(c.footnotes);
    const caseNumber = clampString(c.caseNumber || '', 80);
    const aiSummary = clampString(c.aiSummary || '', 1000);

    const searchText = buildSearchText({
      caseNumber,
      title,
      auditYear: caseYear,
      category,
      legalBasis,
      findingDetails,
      subItems,
      footnotes,
      keywords,
      fileName,
    });

    batch.set(caseRef, {
      fileId,
      fileName,
      caseNumber,
      title,
      auditYear: caseYear,
      category,
      legalBasis,
      findingDetails,
      subItems,
      footnotes,
      keywords,
      searchText,
      aiSummary,
      status: c.status,
      createdBy: params.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    return { fileId, savedCount: selectedCases.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'auditFiles / auditCases');
  }
}

export async function addManualAuditCase(params: {
  fileId: string;
  fileName: string;
  draft: DraftAuditCase;
  uid: string;
}): Promise<string> {
  const caseId = createSafeId('case');
  const path = `auditCases/${caseId}`;
  const year = Math.min(2100, Math.max(2000, Math.round(params.draft.auditYear || new Date().getFullYear())));
  const category = sanitizeCategory(params.draft.category);
  const keywords = sanitizeKeywords(params.draft.keywords);
  const title = clampString(params.draft.title || '신규 감사사례', 300);
  const legalBasis = clampString(params.draft.legalBasis || '', 15000);
  const findingDetails = clampString(params.draft.findingDetails || '', 30000);
  const subItems = sanitizeSubItems(params.draft.subItems);
  const footnotes = sanitizeFootnotes(params.draft.footnotes);
  const caseNumber = clampString(params.draft.caseNumber || '', 80);
  const fileName = clampString(params.fileName, 255);
  const aiSummary = clampString(params.draft.aiSummary || '', 1000);

  const searchText = buildSearchText({
    caseNumber,
    title,
    auditYear: year,
    category,
    legalBasis,
    findingDetails,
    subItems,
    footnotes,
    keywords,
    fileName,
  });

  try {
    await setDoc(doc(db, 'auditCases', caseId), {
      fileId: params.fileId,
      fileName,
      caseNumber,
      title,
      auditYear: year,
      category,
      legalBasis,
      findingDetails,
      subItems,
      footnotes,
      keywords,
      searchText,
      aiSummary,
      status: params.draft.status,
      createdBy: params.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return caseId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateAuditCase(
  caseRecord: AuditCaseRecord,
  updates: {
    caseNumber?: string;
    title?: string;
    auditYear?: number;
    category?: AuditCategory;
    legalBasis?: string;
    findingDetails?: string;
    subItems?: AuditSubItem[];
    footnotes?: AuditFootnote[];
    keywords?: string[];
    aiSummary?: string;
    status?: CaseStatus;
  }
): Promise<void> {
  const path = `auditCases/${caseRecord.id}`;
  const caseNumber = clampString(updates.caseNumber ?? caseRecord.caseNumber, 80);
  const title = clampString(updates.title ?? caseRecord.title, 300);
  const auditYear = Math.min(2100, Math.max(2000, Math.round(updates.auditYear ?? caseRecord.auditYear)));
  const category = sanitizeCategory(updates.category ?? caseRecord.category);
  const legalBasis = clampString(updates.legalBasis ?? caseRecord.legalBasis, 15000);
  const findingDetails = clampString(updates.findingDetails ?? caseRecord.findingDetails, 30000);
  const subItems = sanitizeSubItems(updates.subItems ?? caseRecord.subItems);
  const footnotes = sanitizeFootnotes(updates.footnotes ?? caseRecord.footnotes);
  const keywords = sanitizeKeywords(updates.keywords ?? caseRecord.keywords);
  const aiSummary = clampString(updates.aiSummary ?? caseRecord.aiSummary ?? '', 1000);
  const status = updates.status ?? caseRecord.status;

  const searchText = buildSearchText({
    caseNumber,
    title,
    auditYear,
    category,
    legalBasis,
    findingDetails,
    subItems,
    footnotes,
    keywords,
    fileName: caseRecord.fileName,
  });

  try {
    await updateDoc(doc(db, 'auditCases', caseRecord.id), {
      caseNumber,
      title,
      auditYear,
      category,
      legalBasis,
      findingDetails,
      subItems,
      footnotes,
      keywords,
      searchText,
      aiSummary,
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function batchSaveCaseAiSummaries(
  entries: Array<{ id: string; aiSummary: string }>
): Promise<number> {
  const validEntries = entries.filter(
    (e) => e.id && e.aiSummary && e.aiSummary.trim().length > 0
  );
  if (validEntries.length === 0) return 0;

  const chunkSize = 400;
  let updatedCount = 0;

  for (let i = 0; i < validEntries.length; i += chunkSize) {
    const chunk = validEntries.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    for (const entry of chunk) {
      batch.update(doc(db, 'auditCases', entry.id), {
        aiSummary: clampString(entry.aiSummary.trim(), 1000),
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
      updatedCount += chunk.length;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, 'auditCases');
    }
  }

  return updatedCount;
}

export async function deleteAuditCase(caseId: string): Promise<void> {
  const path = `auditCases/${caseId}`;
  try {
    await deleteDoc(doc(db, 'auditCases', caseId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function updateAuditFileMeta(
  fileId: string,
  updates: {
    documentTitle?: string;
    auditYear?: number;
    caseCount?: number;
    status?: FileStatus;
  }
): Promise<void> {
  const path = `auditFiles/${fileId}`;
  const payload: Record<string, unknown> = {};
  if (updates.documentTitle !== undefined) {
    payload.documentTitle = clampString(updates.documentTitle, 300);
  }
  if (updates.auditYear !== undefined) {
    payload.auditYear = Math.min(2100, Math.max(2000, Math.round(updates.auditYear)));
  }
  if (updates.caseCount !== undefined) {
    payload.caseCount = Math.min(5000, Math.max(0, Math.round(updates.caseCount)));
  }
  if (updates.status !== undefined) {
    payload.status = updates.status;
  }

  try {
    await updateDoc(doc(db, 'auditFiles', fileId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteAuditFileAndCases(
  fileId: string,
  linkedCaseIds: string[]
): Promise<void> {
  const batch = writeBatch(db);
  for (const cid of linkedCaseIds) {
    batch.delete(doc(db, 'auditCases', cid));
  }
  batch.delete(doc(db, 'auditFiles', fileId));
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `auditFiles/${fileId}`);
  }
}

export async function addDelegatedAdmin(params: {
  targetUid: string;
  label: string;
  grantedByUid: string;
}): Promise<void> {
  const uid = params.targetUid.trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) {
    throw new Error('유효한 Firebase UID 형식(영문, 숫자, _, -)을 입력해 주세요.');
  }
  const path = `admins/${uid}`;
  try {
    await setDoc(doc(db, 'admins', uid), {
      uid,
      label: clampString(params.label || '관리자', 120),
      grantedBy: params.grantedByUid,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function removeDelegatedAdmin(targetUid: string): Promise<void> {
  const path = `admins/${targetUid}`;
  try {
    await deleteDoc(doc(db, 'admins', targetUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function getUserFavoriteDocId(uid: string, caseId: string): string {
  return `${uid}_${caseId}`;
}

export function subscribeUserFavorites(
  uid: string,
  onData: (caseIds: string[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  const path = 'userFavorites';
  const q = query(collection(db, path), where('userId', '==', uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const entries = snapshot.docs
        .map((d) => {
          const raw = d.data() as {
            caseId?: unknown;
            createdAt?: { toMillis?: () => number } | null;
          };
          return {
            caseId: typeof raw.caseId === 'string' ? raw.caseId : '',
            createdAtMs: raw.createdAt?.toMillis?.() || 0,
          };
        })
        .filter((e) => e.caseId.length > 0);

      entries.sort((a, b) => a.createdAtMs - b.createdAtMs);
      onData(entries.map((e) => e.caseId));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    }
  );
}

export async function addUserFavorite(uid: string, caseId: string): Promise<void> {
  const docId = getUserFavoriteDocId(uid, caseId);
  const path = `userFavorites/${docId}`;
  try {
    await setDoc(doc(db, 'userFavorites', docId), {
      userId: uid,
      caseId,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function removeUserFavorite(uid: string, caseId: string): Promise<void> {
  const docId = getUserFavoriteDocId(uid, caseId);
  const path = `userFavorites/${docId}`;
  try {
    await deleteDoc(doc(db, 'userFavorites', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function mergeUserFavorites(uid: string, caseIds: string[]): Promise<void> {
  const validIds = Array.from(new Set(caseIds)).filter((id) =>
    /^[a-zA-Z0-9_-]{1,128}$/.test(id) && `${uid}_${id}`.length <= 128
  );
  if (validIds.length === 0) return;

  const chunkSize = 400;
  for (let i = 0; i < validIds.length; i += chunkSize) {
    const chunk = validIds.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    for (const caseId of chunk) {
      const docId = getUserFavoriteDocId(uid, caseId);
      batch.set(doc(db, 'userFavorites', docId), {
        userId: uid,
        caseId,
        createdAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'userFavorites');
    }
  }
}

export async function clearUserFavorites(uid: string, caseIds: string[]): Promise<void> {
  const uniqueIds = Array.from(new Set(caseIds)).filter((id) => id.length > 0);
  if (uniqueIds.length === 0) return;

  const chunkSize = 400;
  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    const chunk = uniqueIds.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    for (const caseId of chunk) {
      const docId = getUserFavoriteDocId(uid, caseId);
      batch.delete(doc(db, 'userFavorites', docId));
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, 'userFavorites');
    }
  }
}
