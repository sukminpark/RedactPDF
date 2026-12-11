'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Download,
  FileText,
  FolderOpen,
  Grip,
  LockKeyhole,
  ListChecks,
  Pause,
  Play,
  Plus,
  RotateCcw,
  ScanSearch,
  ShieldCheck,
  SquareDashedMousePointer,
  Trash2,
  WandSparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { pageTypeLabels } from '@/lib/pdf-classification';
import { annotateOcrCandidates } from '@/lib/ocr-adapter';
import {
  batchOverallProgress,
  batchStatusLabel,
  createBatchItems,
  MAX_BATCH_FILES,
  nextQueuedItem,
  requiresOcrReview,
  validateBatchSelection,
  type BatchItem,
  type BatchMode,
} from '@/lib/batch-processing';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button, buttonVariants } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Progress,
  ProgressLabel,
} from '@/components/ui/progress';
import {
  exportRedactedPdf,
  MAX_PDF_PAGES,
  ProcessingCancelledError,
  startPdfAnalysis,
  type AnalysisTask,
} from '@/lib/pdf-processing';
import { PdfProcessingError } from '@/lib/mupdf-types';
import { deploymentAssetPath } from '@/lib/deployment-path';
import {
  isSavePickerCancelled,
  prepareBlobSaver,
  saveBlobsToDirectory,
  type SaveLocation,
} from '@/lib/file-output';
import {
  MAX_ENTERED_TERM_LENGTH,
  mergeAutomaticCandidates,
  sanitizeDownloadName,
  validateEnteredNames,
  type CanvasRect,
  type PageReviewState,
  type ProcessingStage,
  type RedactionCandidate,
  type RedactionKind,
} from '@/lib/redaction';

type Gesture = {
  pointerId: number;
  mode: 'draw' | 'move' | 'resize';
  start: { x: number; y: number };
  redactionId?: string;
  original?: CanvasRect;
};

type DirectoryPickerWindow = Window & {
  showDirectoryPicker: (options?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
};

type FilePickerWindow = Window & {
  showOpenFilePicker: (options?: {
    id?: string;
    multiple?: boolean;
    types?: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<FileSystemFileHandle[]>;
};

type DirectoryHandleWithValues = FileSystemDirectoryHandle & {
  values: () => AsyncIterableIterator<FileSystemFileHandle | FileSystemDirectoryHandle>;
};

const kindLabels: Record<RedactionKind, string> = {
  'resident-id': '주민번호',
  'entered-name': '입력한 개인 정보',
  'detected-name': '이름 후보',
  'student-name': '학생 성명',
  'homeroom-teacher': '담임 성명',
  outputter: '출력자',
  address: '학생 주소',
  photo: '학생 사진',
  'government-name': '인적사항 이름',
  'government-staff': '담당자 이름',
  'school-seal': '학교장 직인',
  'issuance-info': '발급정보',
  'issuance-number': '발급번호',
  'school-name': '학교명',
  'school-code': '학교코드',
  class: '학급(반)',
  'student-number': '학생 번호',
  manual: '수동 영역',
};

const kindStyles: Record<RedactionKind, string> = {
  'resident-id': 'border-rose-200 bg-rose-50 text-rose-700',
  'entered-name': 'border-blue-200 bg-blue-50 text-blue-700',
  'detected-name': 'border-amber-200 bg-amber-50 text-amber-800',
  'student-name': 'border-violet-200 bg-violet-50 text-violet-700',
  'homeroom-teacher': 'border-sky-200 bg-sky-50 text-sky-700',
  outputter: 'border-cyan-200 bg-cyan-50 text-cyan-700',
  address: 'border-orange-200 bg-orange-50 text-orange-700',
  photo: 'border-fuchsia-200 bg-fuchsia-50 text-fuchsia-700',
  'government-name': 'border-violet-200 bg-violet-50 text-violet-700',
  'government-staff': 'border-sky-200 bg-sky-50 text-sky-700',
  'school-seal': 'border-red-200 bg-red-50 text-red-700',
  'issuance-info': 'border-orange-200 bg-orange-50 text-orange-700',
  'issuance-number': 'border-orange-200 bg-orange-50 text-orange-700',
  'school-name': 'border-emerald-200 bg-emerald-50 text-emerald-700',
  'school-code': 'border-emerald-200 bg-emerald-50 text-emerald-700',
  class: 'border-lime-200 bg-lime-50 text-lime-800',
  'student-number': 'border-teal-200 bg-teal-50 text-teal-700',
  manual: 'border-zinc-200 bg-zinc-100 text-zinc-700',
};

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function Header({ onReset, hasDocument }: { onReset: () => void; hasDocument: boolean }) {
  const sourceCommit = __SOURCE_COMMIT__;
  return (
    <header className="border-b border-border/80 bg-background/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-between px-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="size-10 shrink-0 bg-contain bg-center bg-no-repeat"
            style={{ backgroundImage: `url(${deploymentAssetPath('favicon.svg')})` }}
          />
          <div>
            <p className="text-[15px] font-bold tracking-[-0.02em]">가림PDF</p>
            <p className="hidden text-[11px] text-muted-foreground sm:block">학교 문서 개인정보 삭제</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <a
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
            href="https://aisetuk.com/pdf-manager/"
            target="_blank"
            rel="noreferrer"
            aria-label="PDF 매니저 (새 탭)"
          >
            PDF 매니저<ArrowUpRight aria-hidden="true" />
          </a>
          <a
            className="hidden text-xs font-semibold text-muted-foreground underline-offset-4 hover:text-foreground hover:underline md:inline"
            href={`https://github.com/sukminpark/RedactPDF/tree/${sourceCommit}`}
            target="_blank"
            rel="noreferrer"
          >
            공개 소스 {sourceCommit.slice(0, 7)}
          </a>
          {hasDocument && (
            <Button variant="ghost" className="hidden sm:inline-flex" onClick={onReset}>
              <RotateCcw aria-hidden="true" />새 문서
            </Button>
          )}
          <div className="flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800">
            <LockKeyhole className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">브라우저에서만 처리</span>
            <span className="sm:hidden">로컬 처리</span>
          </div>
        </div>
      </div>
    </header>
  );
}

export default function Home() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const analysisTaskRef = useRef<AnalysisTask | null>(null);
  const pagesRef = useRef<PageReviewState[]>([]);
  const gestureRef = useRef<Gesture | null>(null);
  const passwordRef = useRef<string | undefined>(undefined);
  const pendingPasswordFileRef = useRef<File | null>(null);
  const batchItemsRef = useRef<BatchItem[]>([]);
  const activeBatchItemIdRef = useRef<string | null>(null);
  const batchPausedRef = useRef(false);

  const [file, setFile] = useState<File | null>(null);
  const [pages, setPages] = useState<PageReviewState[]>([]);
  const [enteredNames, setEnteredNames] = useState<string[]>([]);
  const [nameInput, setNameInput] = useState('');
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [stage, setStage] = useState<ProcessingStage>('idle');
  const [progress, setProgress] = useState(0);
  const [progressMessage, setProgressMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [manualMode, setManualMode] = useState(false);
  const [zoom, setZoom] = useState(0.46);
  const [draftRect, setDraftRect] = useState<CanvasRect | null>(null);
  const [isSummaryOpen, setIsSummaryOpen] = useState(false);
  const [isUnreviewedExportOpen, setIsUnreviewedExportOpen] = useState(false);
  const [passwordPrompt, setPasswordPrompt] = useState<'required' | 'incorrect' | null>(null);
  const [passwordInput, setPasswordInput] = useState('');
  const [batchItems, setBatchItems] = useState<BatchItem[]>([]);
  const [batchMode, setBatchMode] = useState<BatchMode>('review');
  const [batchStarted, setBatchStarted] = useState(false);
  const [batchPaused, setBatchPaused] = useState(false);
  const [activeBatchItemId, setActiveBatchItemId] = useState<string | null>(null);
  const [isAutomaticConfirmOpen, setIsAutomaticConfirmOpen] = useState(false);
  const [isSavingBatchResults, setIsSavingBatchResults] = useState(false);
  const [batchSaveNotice, setBatchSaveNotice] = useState<string | null>(null);
  const [saveLocation, setSaveLocation] = useState<SaveLocation | null>(null);
  const [canPickSourceFolder, setCanPickSourceFolder] = useState(false);
  const sourceDirectoryHandleRef = useRef<FileSystemDirectoryHandle | null>(null);
  const sourceFileHandleRef = useRef<FileSystemFileHandle | null>(null);
  const lastSaveLocationHandleRef = useRef<
    FileSystemDirectoryHandle | FileSystemFileHandle | null
  >(null);

  useEffect(() => {
    pagesRef.current = pages;
  }, [pages]);

  useEffect(() => {
    batchItemsRef.current = batchItems;
  }, [batchItems]);

  useEffect(() => {
    const frameId = window.requestAnimationFrame(() => {
      setCanPickSourceFolder('showDirectoryPicker' in window);
    });
    return () => window.cancelAnimationFrame(frameId);
  }, []);

  const releasePageUrls = useCallback((states: PageReviewState[]) => {
    states.forEach((page) => URL.revokeObjectURL(page.imageUrl));
  }, []);

  useEffect(
    () => () => {
      void analysisTaskRef.current?.cancel();
      passwordRef.current = undefined;
      pendingPasswordFileRef.current = null;
      releasePageUrls(pagesRef.current);
    },
    [releasePageUrls],
  );

  const configureNames = useCallback((names: string[]) => {
    setEnteredNames(names);
    setPages((current) =>
      current.map((page) => ({
        ...page,
        reviewed: false,
        redactions: annotateOcrCandidates(mergeAutomaticCandidates(page.words, names, page.redactions, {
          pageWidth: page.renderWidth,
          pageCount: page.pageCount,
          pageHeight: page.renderHeight,
          formCandidates: page.formCandidates,
        }), page.words),
      })),
    );
  }, []);
  useEffect(() => {
    const context = document.modelContext;
    if (!context?.registerTool) return;
    const lifecycle = new AbortController();
    void Promise.resolve(
      context.registerTool(
        {
          name: 'configure_redaction_names',
          title: '추가로 찾을 개인 정보 설정',
          description: 'PDF에서 추가로 찾을 개인 정보를 화면에 설정합니다. 파일 선택과 검토는 사용자가 직접 합니다.',
          inputSchema: {
            type: 'object',
            properties: {
              names: {
                type: 'array',
                items: { type: 'string', minLength: 2, maxLength: MAX_ENTERED_TERM_LENGTH },
                maxItems: 20,
              },
            },
            required: ['names'],
            additionalProperties: false,
          },
          annotations: { readOnlyHint: false, untrustedContentHint: false },
          execute(input: unknown) {
            if (!input || typeof input !== 'object' || !('names' in input)) {
              throw new Error('names 배열이 필요합니다.');
            }
            const names = validateEnteredNames((input as { names: unknown }).names);
            configureNames(names);
            return { configuredCount: names.length, names };
          },
        },
        { signal: lifecycle.signal },
      ),
    ).catch(() => undefined);
    return () => lifecycle.abort();
  }, [configureNames]);

  const updateBatchItem = useCallback((id: string, updates: Partial<BatchItem>) => {
    setBatchItems((current) => {
      const next = current.map((item) => (item.id === id ? { ...item, ...updates } : item));
      batchItemsRef.current = next;
      return next;
    });
  }, []);

  const resetDocument = useCallback(async () => {
    await analysisTaskRef.current?.cancel();
    analysisTaskRef.current = null;
    releasePageUrls(pagesRef.current);
    pagesRef.current = [];
    setPages([]);
    setFile(null);
    setStage('idle');
    setProgress(0);
    setProgressMessage('');
    setError(null);
    setCurrentPageIndex(0);
    setManualMode(false);
    setDraftRect(null);
    setIsSummaryOpen(false);
    setIsUnreviewedExportOpen(false);
    passwordRef.current = undefined;
    pendingPasswordFileRef.current = null;
    setPasswordPrompt(null);
    setPasswordInput('');
    batchPausedRef.current = false;
    activeBatchItemIdRef.current = null;
    batchItemsRef.current = [];
    setBatchItems([]);
    setBatchMode('review');
    setBatchStarted(false);
    setBatchPaused(false);
    setActiveBatchItemId(null);
    setIsAutomaticConfirmOpen(false);
    setIsSavingBatchResults(false);
    setBatchSaveNotice(null);
    setSaveLocation(null);
    sourceDirectoryHandleRef.current = null;
    sourceFileHandleRef.current = null;
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, [releasePageUrls]);

  const processFile = useCallback(
    async (nextFile: File, password?: string) => {
      await analysisTaskRef.current?.cancel();
      if (password === undefined) passwordRef.current = undefined;
      releasePageUrls(pagesRef.current);
      pagesRef.current = [];
      setPages([]);
      setFile(nextFile);
      setError(null);
      setProgress(0);
      setStage('loading');
      setCurrentPageIndex(0);

      const task = startPdfAnalysis(nextFile, enteredNames, (nextProgress) => {
        setStage(nextProgress.stage);
        setProgress(nextProgress.progress);
        setProgressMessage(nextProgress.message);
      }, password);
      analysisTaskRef.current = task;
      try {
        const nextPages = await task.run;
        pagesRef.current = nextPages;
        setPages(nextPages);
        setStage('review');
        passwordRef.current = password;
        pendingPasswordFileRef.current = null;
        setPasswordPrompt(null);
        setPasswordInput('');
      } catch (processingError) {
        if (processingError instanceof ProcessingCancelledError) {
          passwordRef.current = undefined;
          pendingPasswordFileRef.current = null;
          setPasswordInput('');
          setPasswordPrompt(null);
          setStage('cancelled');
          setProgressMessage('처리를 취소했어요.');
        } else if (processingError instanceof PdfProcessingError && (processingError.code === 'password-required' || processingError.code === 'incorrect-password')) {
          passwordRef.current = undefined;
          pendingPasswordFileRef.current = nextFile;
          setStage('idle');
          setError(null);
          setPasswordInput('');
          setPasswordPrompt(processingError.code === 'incorrect-password' ? 'incorrect' : 'required');
        } else {
          passwordRef.current = undefined;
          pendingPasswordFileRef.current = null;
          setPasswordInput('');
          setPasswordPrompt(null);
          setStage('error');
          setError(
            processingError instanceof Error
              ? processingError.message
              : 'PDF를 처리하는 중 알 수 없는 오류가 발생했습니다.',
          );
        }
      } finally {
        analysisTaskRef.current = null;
      }
    },
    [enteredNames, releasePageUrls],
  );

  const processBatchItem = useCallback(
    async (item: BatchItem, password?: string) => {
      if (activeBatchItemIdRef.current && activeBatchItemIdRef.current !== item.id) return;
      activeBatchItemIdRef.current = item.id;
      setActiveBatchItemId(item.id);
      updateBatchItem(item.id, {
        status: 'analyzing',
        progress: 0,
        message: 'PDF 구조를 확인하고 있어요.',
        error: undefined,
      });
      if (password === undefined) passwordRef.current = undefined;
      releasePageUrls(pagesRef.current);
      pagesRef.current = [];
      setPages([]);
      setFile(item.file);
      setError(null);
      setProgress(0);
      setStage('loading');
      setCurrentPageIndex(0);

      const task = startPdfAnalysis(
        item.file,
        enteredNames,
        (nextProgress) => {
          setStage(nextProgress.stage);
          setProgress(nextProgress.progress);
          setProgressMessage(nextProgress.message);
          updateBatchItem(item.id, {
            status: 'analyzing',
            progress: nextProgress.progress,
            message: nextProgress.message,
          });
        },
        password,
      );
      analysisTaskRef.current = task;

      try {
        const nextPages = await task.run;
        pagesRef.current = nextPages;
        const automatic = batchMode === 'automatic' && !item.reviewRequested;
        const candidateCount = nextPages.reduce(
          (count, page) => count + page.redactions.filter((candidate) => candidate.selected).length,
          0,
        );

        const ocrNeedsReview = requiresOcrReview(nextPages);
        if (automatic && (candidateCount === 0 || ocrNeedsReview)) {
          releasePageUrls(nextPages);
          pagesRef.current = [];
          setPages([]);
          setFile(null);
          setStage('idle');
          updateBatchItem(item.id, {
            status: 'needs-review',
            progress: 100,
            message: ocrNeedsReview ? 'OCR 결과 또는 표의 값 칸을 직접 확인해 주세요.' : '자동 탐지 후보가 없어 직접 검토가 필요합니다.',
            error: ocrNeedsReview ? 'OCR 검토 필요' : '자동 탐지 후보 없음',
          });
          passwordRef.current = undefined;
          pendingPasswordFileRef.current = null;
          activeBatchItemIdRef.current = null;
          setActiveBatchItemId(null);
          return;
        }

        if (automatic) {
          updateBatchItem(item.id, {
            status: 'exporting',
            progress: 0,
            message: '비식별화 PDF를 만들고 있어요.',
          });
          setStage('exporting');
          const bytes = await exportRedactedPdf(
            await item.file.arrayBuffer(),
            nextPages,
            (nextProgress) => {
              setStage(nextProgress.stage);
              setProgress(nextProgress.progress);
              setProgressMessage(nextProgress.message);
              updateBatchItem(item.id, {
                status: 'exporting',
                progress: nextProgress.progress,
                message: nextProgress.message,
              });
            },
            password,
          );
          const outputBuffer = bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength,
          ) as ArrayBuffer;
          const output = new Blob([outputBuffer], { type: 'application/pdf' });
          releasePageUrls(nextPages);
          pagesRef.current = [];
          setPages([]);
          setFile(null);
          setStage('idle');
          updateBatchItem(item.id, {
            status: 'complete',
            progress: 100,
            message: '처리가 완료됐습니다.',
            output,
            reviewRequested: false,
          });
          passwordRef.current = undefined;
          pendingPasswordFileRef.current = null;
          activeBatchItemIdRef.current = null;
          setActiveBatchItemId(null);
          return;
        }

        setPages(nextPages);
        setStage('review');
        setProgress(100);
        setProgressMessage('탐지가 끝났어요. 각 페이지를 확인해 주세요.');
        updateBatchItem(item.id, {
          status: 'reviewing',
          progress: 100,
          message: '탐지 결과를 검토해 주세요.',
        });
        passwordRef.current = password;
        pendingPasswordFileRef.current = null;
        setPasswordPrompt(null);
        setPasswordInput('');
      } catch (processingError) {
        const message = processingError instanceof Error
          ? processingError.message
          : 'PDF를 처리하는 중 알 수 없는 오류가 발생했습니다.';
        releasePageUrls(pagesRef.current);
        pagesRef.current = [];
        setPages([]);

        if (processingError instanceof ProcessingCancelledError) {
          passwordRef.current = undefined;
          pendingPasswordFileRef.current = null;
          setPasswordInput('');
          setPasswordPrompt(null);
          setFile(null);
          setStage('idle');
          updateBatchItem(item.id, {
            status: 'queued',
            progress: 0,
            message: batchPausedRef.current ? '일괄처리가 일시정지됐습니다.' : '처리 대기 중',
          });
          activeBatchItemIdRef.current = null;
          setActiveBatchItemId(null);
        } else if (
          processingError instanceof PdfProcessingError
          && (processingError.code === 'password-required' || processingError.code === 'incorrect-password')
        ) {
          passwordRef.current = undefined;
          pendingPasswordFileRef.current = item.file;
          setStage('idle');
          setError(null);
          setPasswordInput('');
          setPasswordPrompt(processingError.code === 'incorrect-password' ? 'incorrect' : 'required');
          updateBatchItem(item.id, {
            status: 'awaiting-password',
            progress: 0,
            message: 'PDF 비밀번호 입력을 기다리고 있습니다.',
            error: undefined,
          });
        } else {
          passwordRef.current = undefined;
          pendingPasswordFileRef.current = null;
          setPasswordInput('');
          setPasswordPrompt(null);
          setFile(null);
          setStage('idle');
          updateBatchItem(item.id, {
            status: 'error',
            progress: 100,
            message: '이 파일을 처리하지 못했습니다.',
            error: message,
          });
          activeBatchItemIdRef.current = null;
          setActiveBatchItemId(null);
        }
      } finally {
        if (analysisTaskRef.current === task) analysisTaskRef.current = null;
      }
    },
    [batchMode, enteredNames, releasePageUrls, updateBatchItem],
  );

  useEffect(() => {
    if (!batchStarted || batchPaused || passwordPrompt || activeBatchItemIdRef.current) return;
    const next = nextQueuedItem(batchItems);
    if (next) queueMicrotask(() => void processBatchItem(next));
  }, [batchItems, batchPaused, batchStarted, passwordPrompt, processBatchItem]);

  const handleSelectedFiles = useCallback(
    (
      selectedFiles: File[],
      sourceDirectory?: FileSystemDirectoryHandle,
      sourceFile?: FileSystemFileHandle,
    ) => {
      if (selectedFiles.length === 0) return;
      const validationError = validateBatchSelection(selectedFiles);
      if (validationError) {
        setError(validationError);
        if (fileInputRef.current) fileInputRef.current.value = '';
        return;
      }

      void (async () => {
        await resetDocument();
        sourceDirectoryHandleRef.current = sourceDirectory ?? null;
        sourceFileHandleRef.current = sourceFile ?? null;
        if (selectedFiles.length === 1) {
          await processFile(selectedFiles[0]);
          return;
        }
        const items = createBatchItems(selectedFiles);
        batchItemsRef.current = items;
        setBatchItems(items);
        setError(null);
      })();
    },
    [processFile, resetDocument],
  );

  const handleSelectedSourceFolder = useCallback(async () => {
    if (!('showDirectoryPicker' in window)) return;
    try {
      const directory = await (window as DirectoryPickerWindow).showDirectoryPicker({
        id: 'garim-pdf-source-folder',
        mode: 'readwrite',
      });
      const selectedFiles: File[] = [];
      for await (const entry of (directory as DirectoryHandleWithValues).values()) {
        if (entry.kind !== 'file' || !entry.name.toLowerCase().endsWith('.pdf')) continue;
        selectedFiles.push(await entry.getFile());
        if (selectedFiles.length > MAX_BATCH_FILES) break;
      }
      if (selectedFiles.length === 0) {
        setError('선택한 폴더에서 PDF 파일을 찾지 못했습니다.');
        return;
      }
      selectedFiles.sort((left, right) => left.name.localeCompare(right.name, 'ko'));
      handleSelectedFiles(selectedFiles, directory);
    } catch (folderError) {
      if (!isSavePickerCancelled(folderError)) {
        setError(folderError instanceof Error ? folderError.message : '원본 폴더를 열지 못했습니다.');
      }
    }
  }, [handleSelectedFiles]);

  const handleSelectFiles = useCallback(async () => {
    const pickerWindow = window as unknown as FilePickerWindow;
    if (typeof pickerWindow.showOpenFilePicker !== 'function') {
      fileInputRef.current?.click();
      return;
    }
    try {
      const handles = await pickerWindow.showOpenFilePicker({
        id: 'garim-pdf-source-files',
        multiple: true,
        types: [{ description: 'PDF 파일', accept: { 'application/pdf': ['.pdf'] } }],
      });
      const selectedFiles = await Promise.all(handles.map((handle) => handle.getFile()));
      handleSelectedFiles(selectedFiles, undefined, handles[0]);
    } catch (filePickerError) {
      if (!isSavePickerCancelled(filePickerError)) {
        setError(filePickerError instanceof Error ? filePickerError.message : 'PDF 파일을 열지 못했습니다.');
      }
    }
  }, [handleSelectedFiles]);

  const handleDroppedFile = useCallback(
    (event: DragEvent<HTMLButtonElement>) => {
      event.preventDefault();
      setIsDraggingFile(false);
      handleSelectedFiles(Array.from(event.dataTransfer.files));
    },
    [handleSelectedFiles],
  );

  const startBatch = useCallback(() => {
    if (batchMode === 'automatic') {
      setIsAutomaticConfirmOpen(true);
      return;
    }
    batchPausedRef.current = false;
    setBatchPaused(false);
    setBatchStarted(true);
  }, [batchMode]);

  const confirmAutomaticBatch = useCallback(() => {
    setIsAutomaticConfirmOpen(false);
    batchPausedRef.current = false;
    setBatchPaused(false);
    setBatchStarted(true);
  }, []);

  const pauseBatch = useCallback(async () => {
    batchPausedRef.current = true;
    setBatchPaused(true);
    await analysisTaskRef.current?.cancel();
  }, []);

  const resumeBatch = useCallback(() => {
    batchPausedRef.current = false;
    setBatchPaused(false);
  }, []);

  const skipActiveBatchItem = useCallback(() => {
    const itemId = activeBatchItemIdRef.current;
    if (!itemId) return;
    releasePageUrls(pagesRef.current);
    pagesRef.current = [];
    setPages([]);
    setFile(null);
    setStage('idle');
    setError(null);
    passwordRef.current = undefined;
    pendingPasswordFileRef.current = null;
    setPasswordPrompt(null);
    setPasswordInput('');
    updateBatchItem(itemId, {
      status: 'skipped',
      progress: 100,
      message: '사용자가 이 파일을 건너뛰었습니다.',
      error: '사용자가 건너뜀',
    });
    activeBatchItemIdRef.current = null;
    setActiveBatchItemId(null);
  }, [releasePageUrls, updateBatchItem]);

  const reviewBatchItem = useCallback((itemId: string) => {
    if (activeBatchItemIdRef.current) return;
    updateBatchItem(itemId, {
      status: 'queued',
      progress: 0,
      message: '직접 검토를 준비하고 있습니다.',
      error: undefined,
      reviewRequested: true,
    });
    batchPausedRef.current = false;
    setBatchPaused(false);
    setBatchStarted(true);
  }, [updateBatchItem]);

  const downloadBatchResults = useCallback(async () => {
    const currentItems = batchItemsRef.current;
    const completedItems = currentItems.filter(
      (item): item is BatchItem & { output: Blob } =>
        item.status === 'complete' && item.output instanceof Blob,
    );
    if (completedItems.length === 0) return;
    setIsSavingBatchResults(true);
    setError(null);
    setBatchSaveNotice(null);
    try {
      const rememberedDirectory =
        lastSaveLocationHandleRef.current?.kind === 'directory'
          ? lastSaveLocationHandleRef.current
          : null;
      const directory = sourceDirectoryHandleRef.current
        ?? rememberedDirectory
        ?? await (async () => {
          if (!('showDirectoryPicker' in window)) {
            throw new Error('개별 파일 저장은 Chrome 또는 Edge에서 지원합니다.');
          }
          return (window as DirectoryPickerWindow).showDirectoryPicker({
            id: 'garim-pdf-batch-output-folder',
            mode: 'readwrite',
          });
        })();
      await saveBlobsToDirectory(
        directory,
        completedItems.map((item) => ({
          fileName: sanitizeDownloadName(item.file.name),
          blob: item.output,
        })),
      );
      lastSaveLocationHandleRef.current = directory;
      setSaveLocation(sourceDirectoryHandleRef.current ? 'source-folder' : 'chosen-folder');
      setBatchSaveNotice(
        `완료된 PDF ${completedItems.length}개를 ${sourceDirectoryHandleRef.current ? '원본 폴더' : '선택한 폴더'}에 저장했습니다.`,
      );
    } catch (batchSaveError) {
      if (!isSavePickerCancelled(batchSaveError)) {
        setError(batchSaveError instanceof Error ? batchSaveError.message : 'PDF 파일을 저장하지 못했습니다.');
      }
    } finally {
      setIsSavingBatchResults(false);
    }
  }, []);

  const addName = useCallback(() => {
    const value = nameInput.trim();
    if (value.length < 2 || value.length > MAX_ENTERED_TERM_LENGTH || enteredNames.includes(value)) return;
    configureNames([...enteredNames, value]);
    setNameInput('');
  }, [configureNames, enteredNames, nameInput]);

  const currentPage = pages[currentPageIndex];
  const allReviewed = pages.length > 0 && pages.every((page) => page.reviewed);
  const unreviewedCount = pages.filter((page) => !page.reviewed).length;
  const selectedCount = useMemo(
    () => pages.reduce((count, page) => count + page.redactions.filter((item) => item.selected).length, 0),
    [pages],
  );

  const updateCurrentPage = useCallback(
    (updater: (page: PageReviewState) => PageReviewState) => {
      setPages((current) =>
        current.map((page, index) => (index === currentPageIndex ? updater(page) : page)),
      );
    },
    [currentPageIndex],
  );

  const setPageReviewed = useCallback((pageIndex: number, reviewed: boolean) => {
    setPages((current) =>
      current.map((page) => (page.pageIndex === pageIndex ? { ...page, reviewed } : page)),
    );
  }, []);

  const updateRedactionOnPage = useCallback(
    (
      pageIndex: number,
      id: string,
      updater: (redaction: RedactionCandidate) => RedactionCandidate,
    ) => {
      setPages((current) =>
        current.map((page) =>
          page.pageIndex === pageIndex
            ? {
                ...page,
                reviewed: false,
                redactions: page.redactions.map((redaction) =>
                  redaction.id === id ? updater(redaction) : redaction,
                ),
              }
            : page,
        ),
      );
    },
    [],
  );

  const updateRedaction = useCallback(
    (id: string, updater: (redaction: RedactionCandidate) => RedactionCandidate) => {
      updateRedactionOnPage(currentPageIndex, id, updater);
    },
    [currentPageIndex, updateRedactionOnPage],
  );

  const pointInCanvas = useCallback((event: ReactPointerEvent): { x: number; y: number } => {
    const bounds = overlayRef.current?.getBoundingClientRect();
    if (!bounds || !currentPage) return { x: 0, y: 0 };
    return {
      x: clamp(((event.clientX - bounds.left) / bounds.width) * currentPage.renderWidth, 0, currentPage.renderWidth),
      y: clamp(((event.clientY - bounds.top) / bounds.height) * currentPage.renderHeight, 0, currentPage.renderHeight),
    };
  }, [currentPage]);

  const beginDraw = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!manualMode || !currentPage) return;
      const start = pointInCanvas(event);
      overlayRef.current?.setPointerCapture(event.pointerId);
      gestureRef.current = { pointerId: event.pointerId, mode: 'draw', start };
      setDraftRect({ x: start.x, y: start.y, width: 0, height: 0 });
    },
    [currentPage, manualMode, pointInCanvas],
  );

  const beginRedactionGesture = useCallback(
    (event: ReactPointerEvent, redaction: RedactionCandidate, mode: 'move' | 'resize') => {
      event.preventDefault();
      event.stopPropagation();
      const start = pointInCanvas(event);
      overlayRef.current?.setPointerCapture(event.pointerId);
      gestureRef.current = {
        pointerId: event.pointerId,
        mode,
        start,
        redactionId: redaction.id,
        original: {
          x: redaction.x,
          y: redaction.y,
          width: redaction.width,
          height: redaction.height,
        },
      };
    },
    [pointInCanvas],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const gesture = gestureRef.current;
      if (!gesture || !currentPage || gesture.pointerId !== event.pointerId) return;
      const point = pointInCanvas(event);
      if (gesture.mode === 'draw') {
        setDraftRect({
          x: Math.min(point.x, gesture.start.x),
          y: Math.min(point.y, gesture.start.y),
          width: Math.abs(point.x - gesture.start.x),
          height: Math.abs(point.y - gesture.start.y),
        });
        return;
      }
      if (!gesture.redactionId || !gesture.original) return;
      const dx = point.x - gesture.start.x;
      const dy = point.y - gesture.start.y;
      const original = gesture.original;
      updateRedaction(gesture.redactionId, (redaction) =>
        gesture.mode === 'move'
          ? {
              ...redaction,
              selectionMode: 'region',
              x: clamp(original.x + dx, 0, currentPage.renderWidth - original.width),
              y: clamp(original.y + dy, 0, currentPage.renderHeight - original.height),
            }
          : {
              ...redaction,
              selectionMode: 'region',
              width: clamp(original.width + dx, 16, currentPage.renderWidth - original.x),
              height: clamp(original.height + dy, 12, currentPage.renderHeight - original.y),
            },
      );
    },
    [currentPage, pointInCanvas, updateRedaction],
  );

  const finishGesture = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const gesture = gestureRef.current;
      if (!gesture || gesture.pointerId !== event.pointerId || !currentPage) return;
      overlayRef.current?.releasePointerCapture(event.pointerId);
      if (gesture.mode === 'draw' && draftRect && draftRect.width >= 8 && draftRect.height >= 8) {
        const manual: RedactionCandidate = {
          id: `manual-${crypto.randomUUID()}`,
          pageIndex: currentPageIndex,
          kind: 'manual',
          sourceText: '직접 지정한 영역',
          confidence: 100,
          selected: true,
          reason: '사용자가 직접 지정',
          targetGlyphIds: [],
          targetQuads: [],
          selectionMode: 'region',
          ...draftRect,
        };
        updateCurrentPage((page) => ({
          ...page,
          reviewed: false,
          redactions: [...page.redactions, manual],
        }));
      }
      gestureRef.current = null;
      setDraftRect(null);
    },
    [currentPage, currentPageIndex, draftRect, updateCurrentPage],
  );

  const downloadResult = useCallback(async (markAllReviewed = false) => {
    const pagesToExport = markAllReviewed
      ? pages.map((page) => ({ ...page, reviewed: true }))
      : pages;
    const exportSelectionCount = pagesToExport.reduce(
      (count, page) => count + page.redactions.filter((item) => item.selected).length,
      0,
    );
    if (!file || pagesToExport.length === 0 || exportSelectionCount === 0) return;
    if (markAllReviewed) {
      setPages(pagesToExport);
      setIsSummaryOpen(false);
    }
    setError(null);
    setStage('exporting');
    setProgress(0);
    setProgressMessage('개인정보 삭제 엔진을 준비하고 있어요.');
    const exportingBatchItemId = activeBatchItemIdRef.current;
    if (exportingBatchItemId) {
      updateBatchItem(exportingBatchItemId, {
        status: 'exporting',
        progress: 0,
        message: '개인정보 삭제 엔진을 준비하고 있어요.',
        error: undefined,
      });
    }
    try {
      const saver = await prepareBlobSaver(
        sanitizeDownloadName(file.name),
        {
          description: '가림PDF 비식별화 결과',
          mimeType: 'application/pdf',
          extension: '.pdf',
        },
        sourceDirectoryHandleRef.current,
        sourceFileHandleRef.current,
        lastSaveLocationHandleRef.current,
      );
      const bytes = await exportRedactedPdf(
        await file.arrayBuffer(),
        pagesToExport,
        (nextProgress) => {
          setStage(nextProgress.stage);
          setProgress(nextProgress.progress);
          setProgressMessage(nextProgress.message);
          if (exportingBatchItemId) {
            updateBatchItem(exportingBatchItemId, {
              status: 'exporting',
              progress: nextProgress.progress,
              message: nextProgress.message,
            });
          }
        },
        passwordRef.current,
      );
      const outputBuffer = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;
      const blob = new Blob([outputBuffer], { type: 'application/pdf' });
      const batchItemId = activeBatchItemIdRef.current;
      if (batchItemId) {
        updateBatchItem(batchItemId, {
          status: 'complete',
          progress: 100,
          message: '검토와 PDF 생성이 완료됐습니다.',
          output: blob,
          reviewRequested: false,
        });
        releasePageUrls(pagesToExport);
        pagesRef.current = [];
        setPages([]);
        setFile(null);
        passwordRef.current = undefined;
        pendingPasswordFileRef.current = null;
        activeBatchItemIdRef.current = null;
        setActiveBatchItemId(null);
        setStage('idle');
        return;
      }

      await saver.save(blob);
      lastSaveLocationHandleRef.current = saver.startIn ?? lastSaveLocationHandleRef.current;
      setSaveLocation(saver.location);
      passwordRef.current = undefined;
      setStage('complete');
    } catch (exportError) {
      setStage('review');
      const message = exportError instanceof Error ? exportError.message : '새 PDF를 만들지 못했습니다.';
      if (!isSavePickerCancelled(exportError)) {
        setError(message);
      }
      const batchItemId = activeBatchItemIdRef.current;
      if (batchItemId) {
        updateBatchItem(batchItemId, {
          status: 'reviewing',
          progress: 100,
          message: 'PDF 생성에 실패했습니다. 검토 후 다시 시도해 주세요.',
          error: message,
        });
      }
    }
  }, [file, pages, releasePageUrls, updateBatchItem]);

  const requestDownload = useCallback(() => {
    if (!allReviewed) {
      setIsUnreviewedExportOpen(true);
      return;
    }
    void downloadResult();
  }, [allReviewed, downloadResult]);

  const isProcessing = ['loading', 'rendering', 'ocr'].includes(stage);
  const isWorkspace = pages.length > 0;
  const isBatch = batchItems.length > 1;
  const completedBatchCount = batchItems.filter((item) => item.status === 'complete').length;
  const batchNeedsReviewCount = batchItems.filter((item) => item.status === 'needs-review').length;
  const batchFailedCount = batchItems.filter((item) => item.status === 'error' || item.status === 'skipped').length;
  const batchHasOutput = batchItems.some((item) => item.status === 'complete' && item.output);
  const batchIsFinished = batchStarted
    && !activeBatchItemId
    && !batchItems.some((item) => ['queued', 'analyzing', 'exporting', 'reviewing', 'awaiting-password'].includes(item.status));
  const overallBatchProgress = batchOverallProgress(batchItems);
  const retryWithPassword = useCallback(() => {
    const pendingFile = pendingPasswordFileRef.current;
    if (!pendingFile || !passwordInput) return;
    passwordRef.current = passwordInput;
    setPasswordPrompt(null);
    const batchItemId = activeBatchItemIdRef.current;
    if (batchItemId) {
      const item = batchItemsRef.current.find((candidate) => candidate.id === batchItemId);
      if (item) void processBatchItem(item, passwordInput);
      return;
    }
    void processFile(pendingFile, passwordInput);
  }, [passwordInput, processBatchItem, processFile]);

  return (
    <main className="min-h-screen bg-background text-foreground">
      <Header onReset={() => void resetDocument()} hasDocument={Boolean(file) || isBatch} />

      {!isWorkspace ? (
        <section className="mx-auto grid max-w-[1480px] gap-6 px-5 py-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(320px,0.8fr)] lg:gap-8 lg:px-8 lg:py-6">
          <div className="flex flex-col rounded-[28px] border border-border bg-card p-5 shadow-[0_22px_70px_rgba(28,34,31,0.08)] sm:p-7">
            <div className="mb-4 flex items-start justify-between gap-4 sm:mb-5">
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground sm:text-sm">
                  학교생활기록부, 대입전형자료, 서술형·논술형 평가 답안지
                </p>
                <h1 className="max-w-xl text-2xl font-bold leading-[1.3] tracking-[-0.035em] sm:text-3xl">
                  학교생활기록부 PDF<br />개인정보 삭제
                </h1>
              </div>
              <span className="hidden size-11 place-items-center rounded-2xl bg-secondary text-primary sm:grid">
                <ScanSearch className="size-6" aria-hidden="true" />
              </span>
            </div>

            {isBatch ? (
              batchStarted ? (
                <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-border bg-muted/45 px-6 py-12 text-center">
                  <span className="relative mb-6 grid size-20 place-items-center rounded-3xl bg-background shadow-sm">
                    <FileText
                      className={batchIsFinished ? 'size-9 text-emerald-700' : 'size-9 text-primary'}
                      aria-hidden="true"
                    />
                    {!batchIsFinished && !batchPaused && (
                      <span className="absolute -right-1 -top-1 size-4 animate-pulse rounded-full border-2 border-background bg-emerald-500" />
                    )}
                  </span>
                  <h2 className="text-xl font-bold">
                    {batchIsFinished
                      ? '일괄처리가 끝났습니다'
                      : batchPaused
                        ? '일괄처리가 일시정지됐습니다'
                        : file?.name ?? '다음 파일을 준비하고 있어요'}
                  </h2>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {batchIsFinished
                      ? `완료 ${completedBatchCount}개 · 검토 필요 ${batchNeedsReviewCount}개 · 오류/건너뜀 ${batchFailedCount}개`
                      : batchPaused
                        ? '현재 순서부터 안전하게 다시 시작할 수 있습니다.'
                        : progressMessage || '파일을 순서대로 처리하고 있습니다.'}
                  </p>
                  <Progress className="mt-7 w-full max-w-md" value={overallBatchProgress}>
                    <ProgressLabel>전체 진행률</ProgressLabel>
                    <span className="ml-auto text-sm tabular-nums text-muted-foreground">{overallBatchProgress}%</span>
                  </Progress>
                  <div className="mt-7 flex flex-wrap justify-center gap-2">
                    {batchPaused ? (
                      <Button onClick={resumeBatch}>
                        <Play aria-hidden="true" />계속 처리
                      </Button>
                    ) : !batchIsFinished ? (
                      <Button variant="outline" onClick={() => void pauseBatch()}>
                        <Pause aria-hidden="true" />일시정지
                      </Button>
                    ) : null}
                    <Button
                      disabled={!batchHasOutput || isSavingBatchResults}
                      onClick={() => void downloadBatchResults()}
                    >
                      <Download aria-hidden="true" />
                      {isSavingBatchResults ? '개별 PDF 저장 중' : '개별 PDF 저장'}
                    </Button>
                  </div>
                  {batchSaveNotice ? (
                    <p aria-live="polite" className="mt-5 max-w-lg text-xs leading-5 text-emerald-800">
                      {batchSaveNotice}
                    </p>
                  ) : null}
                  {batchNeedsReviewCount > 0 && (
                    <p className="mt-5 max-w-lg text-xs leading-5 text-amber-800">
                      OCR 오류나 불확실한 후보가 있는 파일은 오른쪽 목록의 ‘검토’ 버튼으로 열어 삭제 영역을 확인·수정하세요.
                    </p>
                  )}
                </div>
              ) : (
                <div className="flex flex-1 flex-col rounded-2xl border border-border bg-muted/35 p-5 sm:p-7">
                  <div className="flex items-center gap-3">
                    <span className="grid size-11 place-items-center rounded-2xl bg-secondary text-primary">
                      <FileText className="size-5" aria-hidden="true" />
                    </span>
                    <div>
                      <h2 className="text-lg font-bold">PDF {batchItems.length}개 일괄처리</h2>
                      <p className="text-sm text-muted-foreground">모든 파일에 적용할 처리 방식을 선택하세요.</p>
                    </div>
                  </div>
                  <div className="mt-6 grid gap-3 sm:grid-cols-2">
                    <button
                      type="button"
                      aria-pressed={batchMode === 'review'}
                      className={`rounded-xl border p-4 text-left transition ${batchMode === 'review' ? 'border-primary bg-secondary/70' : 'border-border bg-background hover:border-primary/40'}`}
                      onClick={() => setBatchMode('review')}
                    >
                      <ListChecks className="mb-3 size-5 text-primary" aria-hidden="true" />
                      <span className="block text-sm font-bold">파일별 순차 검토</span>
                      <span className="mt-1 block text-xs leading-5 text-muted-foreground">각 파일의 후보를 직접 확인한 뒤 결과에 추가합니다.</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={batchMode === 'automatic'}
                      className={`rounded-xl border p-4 text-left transition ${batchMode === 'automatic' ? 'border-primary bg-secondary/70' : 'border-border bg-background hover:border-primary/40'}`}
                      onClick={() => setBatchMode('automatic')}
                    >
                      <WandSparkles className="mb-3 size-5 text-primary" aria-hidden="true" />
                      <span className="block text-sm font-bold">자동 처리</span>
                      <span className="mt-1 block text-xs leading-5 text-muted-foreground">탐지 후보를 모두 적용하고 검토가 필요한 파일만 분리합니다.</span>
                    </button>
                  </div>
                  <div className="mt-5 max-h-56 space-y-2 overflow-y-auto">
                    {batchItems.map((item, index) => (
                      <div key={item.id} className="flex items-center gap-3 rounded-xl border border-border bg-background px-3 py-2.5">
                        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-muted text-xs font-bold">{index + 1}</span>
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{item.file.name}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">{Math.max(1, Math.round(item.file.size / 1024 / 1024))}MB</span>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          disabled={batchItems.length <= 2}
                          aria-label={`${item.file.name} 제거`}
                          onClick={() => {
                            const next = batchItems.filter((candidate) => candidate.id !== item.id);
                            batchItemsRef.current = next;
                            setBatchItems(next);
                          }}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    ))}
                  </div>
                  <div className="mt-auto pt-6">
                    <Button className="w-full" onClick={startBatch}>
                      {batchMode === 'automatic' ? <WandSparkles aria-hidden="true" /> : <ListChecks aria-hidden="true" />}
                      {batchMode === 'automatic' ? '자동 일괄처리 시작' : '순차 검토 시작'}
                    </Button>
                  </div>
                </div>
              )
            ) : isProcessing ? (
              <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-border bg-muted/45 px-6 py-14 text-center">
                <span className="relative mb-6 grid size-20 place-items-center rounded-3xl bg-background shadow-sm">
                  <FileText className="size-9 text-primary" aria-hidden="true" />
                  <span className="absolute -right-1 -top-1 size-4 animate-pulse rounded-full border-2 border-background bg-emerald-500" />
                </span>
                <h2 className="text-lg font-bold">{file?.name}</h2>
                <p className="mt-2 text-sm text-muted-foreground">{progressMessage}</p>
                <Progress className="mt-7 w-full max-w-md" value={progress}>
                  <ProgressLabel>로컬 처리 중</ProgressLabel>
                  <span className="ml-auto text-sm tabular-nums text-muted-foreground">{progress}%</span>
                </Progress>
                <Button
                  variant="outline"
                  className="mt-7"
                  onClick={() => void analysisTaskRef.current?.cancel()}
                >
                  처리 취소
                </Button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  className={`group flex flex-1 flex-col items-center justify-center rounded-2xl border-2 border-dashed px-5 py-6 text-center transition sm:py-8 ${
                    isDraggingFile
                      ? 'border-primary bg-primary/[0.06]'
                      : 'border-border bg-muted/45 hover:border-primary/50 hover:bg-muted/70'
                  }`}
                  onClick={() => void handleSelectFiles()}
                  onDragEnter={(event) => {
                    event.preventDefault();
                    setIsDraggingFile(true);
                  }}
                  onDragOver={(event) => event.preventDefault()}
                  onDragLeave={() => setIsDraggingFile(false)}
                  onDrop={handleDroppedFile}
                >
                <span className="mb-3 grid size-12 place-items-center rounded-2xl border border-border bg-background shadow-sm transition group-hover:-translate-y-1 sm:size-14">
                  <FileText className="size-6 text-primary sm:size-7" aria-hidden="true" />
                </span>
                <span className="text-base font-bold sm:text-lg">PDF 파일을 여기에 놓으세요</span>
                <span className="mt-1 max-w-md text-xs leading-5 text-muted-foreground sm:text-sm sm:leading-6">
                  문서는 서버로 전송하지 않고 이 기기 안에서만 분석합니다.
                </span>
                <span className="mt-3 max-w-lg rounded-xl border border-border bg-background/80 px-3.5 py-2.5 text-left sm:mt-4 sm:px-4 sm:py-3">
                  <span className="block text-xs font-bold text-foreground">자동 식별 내역</span>
                  <span className="mt-1 block text-xs leading-normal text-muted-foreground">
                    학생 성명 · 주민등록번호 · 주소 · 사진 · 담임 성명 · 출력자 · 학교명(출신중학교 포함) · 학교코드 · 학급(반) · 번호
                  </span>
                </span>
                <span className="mt-2 text-xs text-muted-foreground sm:mt-2.5">PDF 1~{MAX_BATCH_FILES}개 · 파일당 최대 50MB · 최대 {MAX_PDF_PAGES}쪽</span>
                <span className="mt-3.5 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-sm hover:bg-primary/90 transition-colors sm:mt-4 sm:py-2.5">
                  파일 선택
                </span>
                </button>
                {canPickSourceFolder && (
                  <button
                    type="button"
                    className="mt-3 flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800 transition hover:border-emerald-300 hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    onClick={() => void handleSelectedSourceFolder()}
                  >
                    <FolderOpen className="size-4" aria-hidden="true" />
                    원본 폴더에서 PDF 선택
                    <span className="font-normal text-emerald-700">(결과를 같은 폴더에 저장)</span>
                  </button>
                )}
              </>
            )}
            <input
              ref={fileInputRef}
              className="sr-only"
              type="file"
              accept="application/pdf,.pdf"
              multiple
              onChange={(event) => handleSelectedFiles(Array.from(event.target.files ?? []))}
            />
            {error && (
              <div role="alert" className="mt-4 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <div className="flex-1">
                  <p className="font-semibold">문서를 열지 못했어요</p>
                  <p className="mt-1 text-red-700">{error}</p>
                </div>
              </div>
            )}
            {stage === 'cancelled' && (
              <p className="mt-4 text-center text-sm text-muted-foreground">처리를 취소했습니다. 다른 파일을 선택할 수 있어요.</p>
            )}
          </div>

          <aside className="space-y-4">
            {isBatch && (
              <section className="rounded-[24px] border border-border bg-card p-5 shadow-[0_18px_50px_rgba(28,34,31,0.06)]">
                <div className="mb-4 flex items-center justify-between gap-3">
                  <div>
                    <h2 className="font-bold">파일 처리 현황</h2>
                    <p className="text-xs text-muted-foreground">{completedBatchCount}/{batchItems.length}개 완료</p>
                  </div>
                  <Badge variant="secondary">{batchMode === 'automatic' ? '자동' : '검토'}</Badge>
                </div>
                <div className="max-h-[360px] space-y-2 overflow-y-auto pr-1">
                  {batchItems.map((item) => (
                    <div
                      key={item.id}
                      className={`rounded-xl border p-3 ${item.id === activeBatchItemId ? 'border-primary bg-secondary/45' : 'border-border bg-background'}`}
                    >
                      <div className="flex items-start gap-2">
                        <FileText className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold">{item.file.name}</p>
                          <p className={`mt-1 text-xs ${
                            item.status === 'complete'
                              ? 'text-emerald-700'
                              : item.status === 'error' || item.status === 'skipped'
                                ? 'text-red-700'
                                : item.status === 'needs-review' || item.status === 'awaiting-password'
                                  ? 'text-amber-700'
                                  : 'text-muted-foreground'
                          }`}>
                            {batchStatusLabel(item.status)}
                            {item.message ? ` · ${item.message}` : ''}
                          </p>
                        </div>
                        {item.status === 'needs-review' && !activeBatchItemId && (
                          <Button size="sm" variant="outline" onClick={() => reviewBatchItem(item.id)}>
                            검토
                          </Button>
                        )}
                      </div>
                      {(item.status === 'analyzing' || item.status === 'exporting') && (
                        <Progress className="mt-2" value={item.progress} aria-label={`${item.file.name} 진행률`} />
                      )}
                      {item.error && item.status === 'error' && (
                        <p className="mt-2 text-xs leading-5 text-red-700">{item.error}</p>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}
            <section className="rounded-[24px] border border-border bg-card p-5 shadow-[0_18px_50px_rgba(28,34,31,0.06)]">
              <div className="mb-3.5 flex items-center gap-3">
                <span className="grid size-9 place-items-center rounded-xl bg-secondary text-primary">
                  <Plus className="size-4" aria-hidden="true" />
                </span>
                <div>
                  <h2 className="font-bold">추가로 찾을 개인 정보</h2>
                  <p className="text-xs text-muted-foreground">학생·교직원 이름, 학교명, 이메일 주소 등을 입력하면 더 확실하게 찾습니다.</p>
                </div>
              </div>
              <div className="flex gap-2">
                <Input
                  className="h-10 bg-background"
                  value={nameInput}
                  maxLength={MAX_ENTERED_TERM_LENGTH}
                  placeholder="예: 홍길동"
                  aria-label="추가로 찾을 개인 정보"
                  disabled={isBatch && batchStarted}
                  onChange={(event) => setNameInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') addName();
                  }}
                />
                <Button
                  className="h-10 px-4"
                  disabled={nameInput.trim().length < 2 || (isBatch && batchStarted)}
                  onClick={addName}
                >
                  추가
                </Button>
              </div>
              {enteredNames.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {enteredNames.map((name) => (
                    <span key={name} className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1.5 text-xs font-semibold text-secondary-foreground">
                      {name}
                      <button
                        type="button"
                        aria-label={`${name} 삭제`}
                        className="rounded-full p-0.5 hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={isBatch && batchStarted}
                        onClick={() => configureNames(enteredNames.filter((item) => item !== name))}
                      >
                        <X className="size-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-[24px] border border-emerald-200 bg-emerald-50/70 p-5">
              <div className="mb-4 flex items-center gap-3 text-emerald-900">
                <ShieldCheck className="size-5" aria-hidden="true" />
                <h2 className="font-bold">원본은 밖으로 나가지 않아요</h2>
              </div>
              <p className="text-sm leading-6 text-emerald-950/70">
                업로드, 서버 저장, 분석 기록 없이 이 브라우저 안에서만 문서를 처리합니다. 창을 닫으면 작업 내용도 함께 사라집니다.
              </p>
              <p className="mt-3 text-sm leading-6 text-emerald-950/60">
                손글씨를 스캔한 원본은 OCR 분석에 쪽당 약 10~30초가 걸릴 수 있으며, 페이지 수와 기기 성능에 따라 더 오래 걸릴 수 있습니다.
              </p>
            </section>

            <div className="grid grid-cols-3 gap-3 text-center">
              {[
                ['1', '파일 열기'],
                ['2', '후보 검토'],
                ['3', '새 PDF 저장'],
              ].map(([number, label]) => (
                <div key={number} className="rounded-2xl border border-border bg-card px-2 py-4">
                  <span className="mx-auto mb-2 grid size-7 place-items-center rounded-full bg-secondary text-xs font-bold text-primary">{number}</span>
                  <span className="text-xs font-semibold text-muted-foreground">{label}</span>
                </div>
              ))}
            </div>
          </aside>
        </section>
      ) : (
        <section className="mx-auto max-w-[1600px] px-3 py-4 sm:px-5 lg:px-8">
          {isBatch && (
            <div className="mb-3 rounded-2xl border border-border bg-card px-4 py-3 shadow-sm">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-[180px] flex-1">
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <span className="font-bold">일괄처리 {completedBatchCount}/{batchItems.length}</span>
                    <span className="text-muted-foreground">{overallBatchProgress}%</span>
                  </div>
                  <Progress value={overallBatchProgress} aria-label="일괄처리 전체 진행률" />
                </div>
                <Button variant="outline" size="sm" onClick={skipActiveBatchItem}>
                  <X aria-hidden="true" />이 파일 건너뛰기
                </Button>
              </div>
              <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                {batchItems.map((item) => (
                  <span
                    key={item.id}
                    className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                      item.id === activeBatchItemId
                        ? 'border-primary bg-secondary text-primary'
                        : item.status === 'complete'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : item.status === 'error' || item.status === 'skipped'
                            ? 'border-red-200 bg-red-50 text-red-700'
                            : 'border-border bg-muted text-muted-foreground'
                    }`}
                  >
                    {item.file.name} · {batchStatusLabel(item.status)}
                  </span>
                ))}
              </div>
            </div>
          )}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3 shadow-sm">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-secondary text-primary">
                <FileText className="size-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold">{file?.name}</p>
                <p className="text-xs text-muted-foreground">{pages.length}쪽 · 삭제 영역 {selectedCount}개 · {new Set(pages.map((page) => page.contentType)).size > 1 ? '혼합 PDF' : pageTypeLabels[pages[0]?.contentType ?? 'unknown']}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Badge className={allReviewed ? 'bg-emerald-600 text-white' : 'bg-amber-100 text-amber-800'}>
                {allReviewed ? <Check className="size-3" /> : null}
                {pages.filter((page) => page.reviewed).length}/{pages.length}쪽 검토
              </Badge>
              <Button variant="outline" className="h-9 px-4" onClick={() => setIsSummaryOpen(true)}>
                <ListChecks aria-hidden="true" />
                전체 검토
              </Button>
              <Button
                className="h-9 px-4"
                disabled={selectedCount === 0 || stage === 'exporting'}
                onClick={requestDownload}
              >
                <Download aria-hidden="true" />
                {stage === 'exporting'
                  ? `${progress}%`
                  : isBatch
                    ? '이 파일 완료'
                    : '비식별화 PDF 저장'}
              </Button>
            </div>
          </div>

          {error && (
            <div role="alert" className="mb-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              <AlertCircle className="size-4" aria-hidden="true" />{error}
            </div>
          )}
          {stage === 'complete' && (
            <div aria-live="polite" className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              {saveLocation === 'source-folder'
                ? '원본 폴더에 새 PDF를 저장했습니다. 원본은 변경되지 않았어요.'
                : saveLocation === 'chosen-folder'
                  ? '선택한 폴더에 새 PDF를 저장했습니다. 원본은 변경되지 않았어요.'
                  : '새 PDF를 저장했습니다. 원본은 변경되지 않았어요.'}
            </div>
          )}

          <div className="grid min-h-[calc(100vh-160px)] items-start overflow-visible rounded-[24px] border border-border bg-card shadow-[0_20px_65px_rgba(28,34,31,0.09)] lg:grid-cols-[170px_minmax(0,1fr)_320px]">
            <aside className="hidden border-r border-border bg-muted/35 p-3 lg:sticky lg:top-4 lg:flex lg:h-[calc(100vh-2rem)] lg:flex-col lg:rounded-l-[24px]">
              <p className="px-2 pb-3 pt-1 text-xs font-bold text-muted-foreground">페이지</p>
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
                {pages.map((page) => (
                  <div key={page.pageIndex} className="relative">
                    <button
                      type="button"
                      className={`w-full rounded-xl border p-2 text-left transition ${
                        currentPageIndex === page.pageIndex
                          ? 'border-primary bg-background shadow-sm'
                          : 'border-transparent hover:border-border hover:bg-background/70'
                      }`}
                      onClick={() => setCurrentPageIndex(page.pageIndex)}
                    >
                      <div className="overflow-hidden rounded-md border border-border bg-white">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img className="aspect-[0.707] w-full object-contain" src={page.imageUrl} alt={`${page.pageIndex + 1}쪽 미리보기`} />
                      </div>
                      <p className="mt-2 text-center text-xs font-semibold">{page.pageIndex + 1}쪽</p>
                    </button>
                    <button
                      type="button"
                      aria-pressed={page.reviewed}
                      aria-label={`${page.pageIndex + 1}쪽 ${page.reviewed ? '미검토로 표시' : '검토 완료로 표시'}`}
                      title={page.reviewed ? '검토 완료 — 다시 누르면 미검토로 바뀝니다' : '이 페이지를 검토 완료로 표시'}
                      className={`absolute right-3 top-3 grid size-6 place-items-center rounded-full shadow-sm transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                        page.reviewed
                          ? 'border-2 border-white bg-emerald-600 text-white'
                          : 'border-2 border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100'
                      }`}
                      onClick={() => setPageReviewed(page.pageIndex, !page.reviewed)}
                    >
                      <Check className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </aside>

            <div className="flex min-w-0 flex-col bg-[#222825]">
              <div className="bg-card px-4 py-2 text-xs">
                <span>{pageTypeLabels[currentPage.contentType ?? 'unknown']} · {currentPage.ocrStatus === 'not-needed' ? '원본 텍스트 사용' : currentPage.ocrStatus === 'complete' ? 'PaddleOCR 적용' : 'OCR 결과 확인 필요'}</span>
                {currentPage.reviewReasons?.map((reason) => <p key={reason} className="mt-1 text-amber-800">{reason}</p>)}
              </div>
              <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-white/10 px-3 py-2 text-white sm:px-4">
                <div className="flex items-center gap-1">
                  <Button
                    variant={manualMode ? 'secondary' : 'ghost'}
                    className={manualMode ? 'bg-white text-zinc-900 hover:bg-white/90' : 'text-white hover:bg-white/10 hover:text-white'}
                    onClick={() => setManualMode((value) => !value)}
                  >
                    <SquareDashedMousePointer aria-hidden="true" />영역 직접 추가
                  </Button>
                  <span className="hidden text-xs text-white/55 sm:inline">{manualMode ? '문서 위를 드래그하세요' : '영역을 눌러 이동·크기 조절'}</span>
                </div>
                <div className="flex items-center gap-1 rounded-lg bg-black/20 p-1">
                  <Button size="icon-sm" variant="ghost" className="text-white hover:bg-white/10 hover:text-white" aria-label="축소" onClick={() => setZoom((value) => clamp(value - 0.08, 0.25, 1))}>
                    <ZoomOut />
                  </Button>
                  <span className="w-12 text-center text-xs tabular-nums text-white/80">{Math.round(zoom * 100)}%</span>
                  <Button size="icon-sm" variant="ghost" className="text-white hover:bg-white/10 hover:text-white" aria-label="확대" onClick={() => setZoom((value) => clamp(value + 0.08, 0.25, 1))}>
                    <ZoomIn />
                  </Button>
                </div>
              </div>

              <div className={`flex flex-1 overflow-auto p-5 sm:p-8 ${manualMode ? 'cursor-crosshair' : ''}`}>
                <div className="m-auto shrink-0 shadow-[0_28px_70px_rgba(0,0,0,0.35)]" style={{ width: currentPage.renderWidth * zoom, height: currentPage.renderHeight * zoom }}>
                  <div className="relative h-full w-full select-none bg-white">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img className="pointer-events-none absolute inset-0 h-full w-full" src={currentPage.imageUrl} alt={`${currentPageIndex + 1}쪽 문서`} draggable={false} />
                    <div
                      ref={overlayRef}
                      className="absolute inset-0 touch-none"
                      aria-label="삭제 영역 편집 화면"
                      onPointerDown={beginDraw}
                      onPointerMove={handlePointerMove}
                      onPointerUp={finishGesture}
                      onPointerCancel={finishGesture}
                    >
                      {currentPage.redactions.map((redaction) => (
                        <button
                          key={redaction.id}
                          type="button"
                          aria-label={`${kindLabels[redaction.kind]} ${redaction.sourceText} 영역`}
                          className={`absolute flex items-center justify-center overflow-visible border-2 text-center font-bold shadow-sm ${
                            redaction.selected
                              ? 'border-rose-500 bg-rose-400/20 text-rose-900'
                              : 'border-dashed border-amber-500 bg-amber-100/25 text-amber-900'
                          } ${manualMode ? 'pointer-events-none' : 'cursor-move'}`}
                          style={{
                            left: `${redaction.x / currentPage.renderWidth * 100}%`,
                            top: `${redaction.y / currentPage.renderHeight * 100}%`,
                            width: `${redaction.width / currentPage.renderWidth * 100}%`,
                            height: `${redaction.height / currentPage.renderHeight * 100}%`,
                            fontSize: clamp(redaction.height * zoom * 0.28, 6, 12),
                          }}
                          onPointerDown={(event) => beginRedactionGesture(event, redaction, 'move')}
                          onKeyDown={(event) => {
                            if (event.key === 'Delete' && redaction.kind === 'manual') {
                              updateCurrentPage((page) => ({ ...page, reviewed: false, redactions: page.redactions.filter((item) => item.id !== redaction.id) }));
                            }
                          }}
                        >
                          {!manualMode && (
                            <span
                              title="영역 크기 조절"
                              className="absolute -bottom-2 -right-2 grid size-4 cursor-se-resize place-items-center rounded-sm border border-white bg-primary text-white shadow"
                              onPointerDown={(event) => beginRedactionGesture(event, redaction, 'resize')}
                            >
                              <Grip className="size-2.5" />
                            </span>
                          )}
                        </button>
                      ))}
                      {draftRect && (
                        <div className="pointer-events-none absolute border-2 border-dashed border-white bg-white/20" style={{ left: `${draftRect.x / currentPage.renderWidth * 100}%`, top: `${draftRect.y / currentPage.renderHeight * 100}%`, width: `${draftRect.width / currentPage.renderWidth * 100}%`, height: `${draftRect.height / currentPage.renderHeight * 100}%` }} />
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <aside className="flex min-h-[420px] min-w-0 flex-col border-t border-border bg-card lg:sticky lg:top-4 lg:h-[calc(100vh-2rem)] lg:min-h-0 lg:rounded-r-[24px] lg:border-l lg:border-t-0">
              <div className="border-b border-border p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="font-bold">{currentPageIndex + 1}쪽 탐지 결과</h2>
                    <p className="mt-1 text-xs text-muted-foreground">필요 없는 후보는 선택을 해제하세요.</p>
                  </div>
                  <Badge variant="secondary">{currentPage.redactions.length}개</Badge>
                </div>
              </div>
              <div className="min-h-0 max-h-[360px] flex-1 space-y-2 overflow-y-auto p-3 lg:max-h-none">
                {currentPage.redactions.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border p-5 text-center">
                    <ScanSearch className="mx-auto size-6 text-muted-foreground" />
                    <p className="mt-2 text-sm font-semibold">자동 탐지 결과가 없어요</p>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">문서에서 빠진 정보는 직접 영역을 추가해 주세요.</p>
                  </div>
                ) : (
                  currentPage.redactions.map((redaction) => (
                    <div key={redaction.id} className={`rounded-xl border p-3 transition ${redaction.selected ? 'border-border bg-background' : 'border-border/70 bg-muted/40 opacity-70'}`}>
                      <div className="flex items-start gap-3">
                        <Checkbox
                          className="mt-1"
                          checked={redaction.selected}
                          aria-label={`${redaction.sourceText} 삭제 ${redaction.selected ? '해제' : '선택'}`}
                          onCheckedChange={(checked) => updateRedaction(redaction.id, (item) => ({ ...item, selected: checked === true }))}
                        />
                        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => updateRedaction(redaction.id, (item) => ({ ...item, selected: !item.selected }))}>
                          <div className="flex items-center gap-2">
                            <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${kindStyles[redaction.kind]}`}>{kindLabels[redaction.kind]}</span>
                            {redaction.kind !== 'manual' && <span className="text-[10px] text-muted-foreground">{redaction.detectionBasis === 'repeated-form' ? '반복 양식 기반 · 검토 필요' : redaction.detectionBasis === 'form-cell' ? '표의 값 칸 기반 · 검토 필요' : `문자 인식 신뢰도 ${redaction.confidence}%${redaction.requiresReview ? ' · 범위 검토 필요' : ''}`}</span>}
                          </div>
                          <p className="mt-1.5 truncate text-sm font-semibold">{redaction.sourceText}</p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">{redaction.reason}</p>
                        </button>
                        {redaction.kind === 'manual' && (
                          <Button size="icon-sm" variant="ghost" aria-label="수동 영역 삭제" onClick={() => updateCurrentPage((page) => ({ ...page, reviewed: false, redactions: page.redactions.filter((item) => item.id !== redaction.id) }))}>
                            <Trash2 />
                          </Button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
              <div className="mt-auto border-t border-border p-4">
                <label htmlFor={`review-page-${currentPage.pageIndex}`} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${currentPage.reviewed ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>
                  <Checkbox
                    id={`review-page-${currentPage.pageIndex}`}
                    className="mt-0.5"
                    checked={currentPage.reviewed}
                    onCheckedChange={(checked) => setPageReviewed(currentPage.pageIndex, checked === true)}
                  />
                  <span>
                    <span className="block text-sm font-bold">이 페이지를 확인했습니다</span>
                    <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">OCR은 누락될 수 있으니 문서를 직접 확인해 주세요.</span>
                  </span>
                </label>
                <div className="mt-3 flex gap-2 overflow-x-auto pb-1 lg:hidden">
                  {pages.map((page) => (
                    <button key={page.pageIndex} type="button" aria-label={`${page.pageIndex + 1}쪽으로 이동`} className={`size-8 shrink-0 rounded-lg text-xs font-bold ${currentPageIndex === page.pageIndex ? 'bg-primary text-white' : 'bg-muted text-muted-foreground'}`} onClick={() => setCurrentPageIndex(page.pageIndex)}>{page.pageIndex + 1}</button>
                  ))}
                </div>
                <Button variant="outline" className="mt-3 w-full sm:hidden" onClick={() => void resetDocument()}>
                  <RotateCcw />새 문서
                </Button>
              </div>
            </aside>
          </div>
          {!allReviewed && (
            <p className="mt-3 text-center text-xs text-muted-foreground">검토하지 않은 페이지가 있으면 저장 전에 한 번 더 확인합니다.</p>
          )}

          <Dialog open={isSummaryOpen} onOpenChange={setIsSummaryOpen}>
            <DialogContent className="max-h-[90vh] grid-rows-[auto_auto_minmax(0,1fr)_auto] sm:max-w-4xl">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-lg">
                  <ListChecks className="size-5 text-primary" aria-hidden="true" />
                  전체 탐지 내역 최종 검토
                </DialogTitle>
                <DialogDescription>
                  {pages.length}쪽에서 찾은 {pages.reduce((count, page) => count + page.redactions.length, 0)}개 후보를 확인하고, 최종 판정과 PDF 생성을 한 번에 완료하세요.
                </DialogDescription>
              </DialogHeader>

              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-muted/35 p-3">
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setPages((current) => current.map((page) => ({
                      ...page,
                      reviewed: false,
                      redactions: page.redactions.map((redaction) => ({ ...redaction, selected: true })),
                    })))}
                  >
                    전체 선택
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setPages((current) => current.map((page) => ({
                      ...page,
                      reviewed: false,
                      redactions: page.redactions.map((redaction) => ({ ...redaction, selected: false })),
                    })))}
                  >
                    전체 해제
                  </Button>
                </div>
              </div>

              <div className="min-h-0 space-y-4 overflow-y-auto rounded-xl border border-border p-3">
                {pages.map((page) => (
                  <section key={page.pageIndex} className="rounded-xl border border-border bg-background">
                    <div className="sticky top-0 z-10 flex items-center justify-between rounded-t-xl border-b border-border bg-muted px-3 py-2">
                      <button
                        type="button"
                        className="text-sm font-bold hover:text-primary"
                        onClick={() => {
                          setCurrentPageIndex(page.pageIndex);
                          setIsSummaryOpen(false);
                        }}
                      >
                        {page.pageIndex + 1}쪽 보기
                      </button>
                      <Badge variant="secondary">
                        {page.redactions.filter((redaction) => redaction.selected).length}/{page.redactions.length}개 선택
                      </Badge>
                    </div>
                    {page.redactions.length === 0 ? (
                      <p className="px-3 py-4 text-xs text-muted-foreground">탐지된 후보가 없습니다. 페이지 화면에서 필요한 영역을 직접 추가해 주세요.</p>
                    ) : (
                      <div className="grid gap-2 p-3 sm:grid-cols-2">
                        {page.redactions.map((redaction) => (
                          <label htmlFor={`summary-redaction-${redaction.id}`} key={redaction.id} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${redaction.selected ? 'border-border bg-card' : 'border-border/60 bg-muted/30 opacity-65'}`}>
                            <Checkbox
                              id={`summary-redaction-${redaction.id}`}
                              className="mt-0.5"
                              checked={redaction.selected}
                              onCheckedChange={(checked) =>
                                updateRedactionOnPage(page.pageIndex, redaction.id, (item) => ({
                                  ...item,
                                  selected: checked === true,
                                }))
                              }
                            />
                            <span className="min-w-0">
                              <span className={`inline-flex rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${kindStyles[redaction.kind]}`}>
                                {kindLabels[redaction.kind]}
                              </span>
                              <span className="mt-1.5 block truncate text-sm font-semibold">{redaction.sourceText}</span>
                              <span className="mt-0.5 block text-[11px] text-muted-foreground">{redaction.reason}</span>
                            </span>
                          </label>
                        ))}
                      </div>
                    )}
                  </section>
                ))}
              </div>

              <DialogFooter className="items-center sm:justify-between">
                <p className="text-xs leading-5 text-muted-foreground">
                  선택한 글자가 빈자리로 영구 삭제됩니다. 표 선과 주변 문서 구조는 그대로 유지됩니다.
                </p>
                <Button
                  disabled={selectedCount === 0 || stage === 'exporting'}
                  onClick={() => void downloadResult(true)}
                >
                  <Download aria-hidden="true" />
                  {stage === 'exporting' ? `${progress}% 생성 중` : '최종 판정 및 PDF 생성'}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <AlertDialog open={isUnreviewedExportOpen} onOpenChange={setIsUnreviewedExportOpen}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogMedia className="bg-amber-100 text-amber-800">
                  <AlertCircle aria-hidden="true" />
                </AlertDialogMedia>
                <AlertDialogTitle>검토하지 않은 페이지가 있습니다</AlertDialogTitle>
                <AlertDialogDescription>
                  아직 {unreviewedCount}쪽을 직접 확인하지 않았습니다. 자동 탐지는 정보를 놓칠 수 있습니다. 현재 선택대로 PDF를 저장할까요?
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>계속 검토</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    setIsUnreviewedExportOpen(false);
                    void downloadResult();
                  }}
                >
                  <Download aria-hidden="true" />검토 없이 저장
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </section>
      )}
      <Dialog open={isAutomaticConfirmOpen} onOpenChange={setIsAutomaticConfirmOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertCircle className="size-5 text-amber-700" aria-hidden="true" />
              검토 없이 자동 처리할까요?
            </DialogTitle>
            <DialogDescription>
              자동 탐지는 개인정보를 놓치거나 일반 내용을 잘못 선택할 수 있습니다. 후보가 없거나 OCR 오류·불확실한 삭제 영역이 있는 파일은 저장을 보류하고 직접 검토 대상으로 분리합니다.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsAutomaticConfirmOpen(false)}>설정으로 돌아가기</Button>
            <Button onClick={confirmAutomaticBatch}>
              <WandSparkles aria-hidden="true" />자동 처리 시작
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={passwordPrompt !== null}
        onOpenChange={(open) => {
          if (!open && passwordPrompt !== null) {
            if (activeBatchItemIdRef.current) skipActiveBatchItem();
            else void resetDocument();
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <LockKeyhole className="size-5 text-primary" aria-hidden="true" />
              PDF 비밀번호 입력
            </DialogTitle>
            <DialogDescription>
              이 문서는 암호로 보호되어 있습니다. 비밀번호는 현재 문서를 처리하는 동안에만 메모리에 보관됩니다.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Input
              type="password"
              autoComplete="off"
              value={passwordInput}
              aria-label="PDF 비밀번호"
              aria-invalid={passwordPrompt === 'incorrect'}
              placeholder="PDF 비밀번호"
              onChange={(event) => setPasswordInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') retryWithPassword();
              }}
            />
            {passwordPrompt === 'incorrect' && (
              <p role="alert" className="text-sm text-red-700">비밀번호가 올바르지 않습니다. 다시 입력해 주세요.</p>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                if (activeBatchItemIdRef.current) skipActiveBatchItem();
                else void resetDocument();
              }}
            >
              {activeBatchItemId ? '이 파일 건너뛰기' : '취소'}
            </Button>
            <Button disabled={!passwordInput} onClick={retryWithPassword}>문서 열기</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
