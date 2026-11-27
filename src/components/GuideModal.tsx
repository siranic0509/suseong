import React from 'react';
import { X, FileText, Search, ShieldCheck, Download } from 'lucide-react';
import { generateSampleHwpxBlob } from '../lib/hwpxParser';

interface GuideModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const GuideModal: React.FC<GuideModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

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

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="guide-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[85vh] overflow-y-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <h2 id="guide-modal-title" className="text-lg font-semibold text-slate-900">
            감사사례 아카이브 이용 안내
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors"
            aria-label="닫기"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6 text-sm text-slate-700 leading-relaxed">
          <section className="space-y-2">
            <div className="flex items-center gap-2 font-semibold text-slate-900">
              <Search className="w-4 h-4 text-blue-900" />
              <h3>1. 사용자 키워드 검색 및 카드형 열람</h3>
            </div>
            <p>
              검색창에 <span className="font-medium text-slate-900">공백으로 구분된 여러 키워드</span>(예: <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">수의계약 분할발주</code>)를 입력하면 제목, 관계법령 및 판단기준, 감사결과 확인된 문제점, 표, 주석까지 통합 검색됩니다.
            </p>
            <p className="text-slate-600">
              분류는 8개 영역(채용, 복무, 계약, 회계·지출, 민간위탁, 주민등록, 사회복지, 기타)으로 제공되며, 검색 결과는 카드형 리스트로 표시되어 본문·표·주석을 한눈에 읽을 수 있습니다.
            </p>
          </section>

          <div className="border-t border-slate-100" />

          <section className="space-y-2">
            <div className="flex items-center gap-2 font-semibold text-slate-900">
              <FileText className="w-4 h-4 text-blue-900" />
              <h3>2. 한글파일(.hwpx) 자동 추출 규칙</h3>
            </div>
            <ul className="list-disc pl-5 space-y-1 text-slate-600">
              <li><span className="font-medium text-slate-800">개별건 구분:</span> 문서 내 <code className="font-mono text-xs bg-slate-100 px-1 rounded">[일련번호: 숫자]</code> 표기를 기준으로 개별 감사사례를 자동 분리합니다.</li>
              <li><span className="font-medium text-slate-800">핵심 추출 항목:</span> <code className="font-mono text-xs bg-slate-100 px-1 rounded">제 목</code> 옆 제목, <code className="font-mono text-xs bg-slate-100 px-1 rounded">관계법령 및 판단기준</code>, <code className="font-mono text-xs bg-slate-100 px-1 rounded">감사결과 확인된 문제점</code> 3가지를 추출합니다.</li>
              <li><span className="font-medium text-slate-800">일반 건 구성:</span> <code className="font-mono text-xs bg-slate-100 px-1 rounded">1. 업무 개요</code>는 제외하고 <code className="font-mono text-xs bg-slate-100 px-1 rounded">2. 관계법령 및 판단기준</code>, <code className="font-mono text-xs bg-slate-100 px-1 rounded">3. 감사결과 확인된 문제점</code>을 추출합니다.</li>
              <li><span className="font-medium text-slate-800">소제목 건 구성:</span> <code className="font-mono text-xs bg-slate-100 px-1 rounded">2. 소제목</code> 아래 <code className="font-mono text-xs bg-slate-100 px-1 rounded">가. 관계법령 및 판단기준</code>, <code className="font-mono text-xs bg-slate-100 px-1 rounded">나. 감사결과 확인된 문제점</code>이 반복되는 경우 소제목별로 구조화하며 표와 각주(주석)도 원문 그대로 표시합니다.</li>
            </ul>
            <div className="pt-2">
              <button
                type="button"
                onClick={handleDownloadSample}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-blue-900 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors"
              >
                <Download className="w-4 h-4" />
                <span>표준양식 샘플 HWPX 파일 다운로드</span>
              </button>
            </div>
          </section>

          <div className="border-t border-slate-100" />

          <section className="space-y-2">
            <div className="flex items-center gap-2 font-semibold text-slate-900">
              <ShieldCheck className="w-4 h-4 text-blue-900" />
              <h3>3. 권한 및 자료 보안</h3>
            </div>
            <p className="text-slate-600">
              일반 사용자는 게시(Published) 상태의 감사사례만 열람 및 검색할 수 있으며, HWPX 파일 업로드·수정·삭제는 인증된 관리자 계정에만 허용됩니다.
            </p>
          </section>
        </div>

        <div className="flex justify-end px-6 py-4 border-t border-slate-200 bg-slate-50 rounded-b-xl">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-900 rounded-lg hover:bg-blue-800 transition-colors"
          >
            확인
          </button>
        </div>
      </div>
    </div>
  );
};
