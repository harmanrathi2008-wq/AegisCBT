import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  FileText, Upload, Check, ChevronLeft, ChevronRight, Crop, Layers,
  Save, Eye, ArrowLeft, RefreshCw, Plus, CheckCircle,
  HelpCircle, Trash2, Sliders, AlertCircle, FileUp, Hash, Split,
  FolderMinus, FolderPlus, X
} from 'lucide-react';
import { toast } from 'sonner';
import { getAuthToken } from '../../lib/authToken';

// Configure PDF.js worker using the bundled worker matching the installed pdfjs-dist version
if (typeof window !== 'undefined') {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

export default function VisualPaperStudio() {
  const { examId } = useParams();
  const navigate = useNavigate();
  const API_BASE_URL = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));

  // Core State
  const [exam, setExam] = useState(null);
  const [loading, setLoading] = useState(true);
  const [pdfDoc, setPdfDoc] = useState(null);
  const [pdfFileName, setPdfFileName] = useState('');
  const [totalPages, setTotalPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageRange, setPageRange] = useState({ start: 1, end: 1 });
  const [pageScale, setPageScale] = useState(1.8);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // Sections Configuration ("No Section / Unified Paper" vs "Sectioned")
  const [enableSections, setEnableSections] = useState(false);
  const [sectionName, setSectionName] = useState('Physics');
  const [customSection, setCustomSection] = useState('');

  // Question metadata
  const [savedQuestions, setSavedQuestions] = useState([]);
  const [currentQNum, setCurrentQNum] = useState(1);
  const [questionType, setQuestionType] = useState('mcq_single'); // 'mcq_single' | 'mcq_multiple' | 'numerical_integer' | 'numerical_decimal' | 'true_false' | 'subjective'
  
  // Options & Answers State
  const [optionsCount, setOptionsCount] = useState(4);
  const [singleCorrectOption, setSingleCorrectOption] = useState('1');
  const [multipleCorrectOptions, setMultipleCorrectOptions] = useState(['1']);
  const [integerAnswer, setIntegerAnswer] = useState('');
  const [decimalAnswer, setDecimalAnswer] = useState('');
  const [trueFalseAnswer, setTrueFalseAnswer] = useState('True');
  const [subjectiveRubric, setSubjectiveRubric] = useState('');

  // Marks
  const [positiveMarks, setPositiveMarks] = useState(4);
  const [negativeMarks, setNegativeMarks] = useState(1);

  // Bounding box (Cropping overlay)
  const [cropBox, setCropBox] = useState({ x: 40, y: 60, width: 650, height: 260 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragHandle, setDragHandle] = useState(null); // 'move' or handle position
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [initialBox, setInitialBox] = useState({ x: 0, y: 0, width: 0, height: 0 });

  // Collage / Multi-part state
  const [collageSnips, setCollageSnips] = useState([]);
  const [isCollageMode, setIsCollageMode] = useState(false);
  const [magicContrast, setMagicContrast] = useState(true);

  // Processing state
  const [savingSnip, setSavingSnip] = useState(false);
  const [uploadingPdf, setUploadingPdf] = useState(false);

  // DOM Refs
  const canvasRef = useRef(null);
  const containerRef = useRef(null);
  const fileInputRef = useRef(null);

  // Auto preset marks when question type changes
  const handleQuestionTypeChange = (type) => {
    setQuestionType(type);
    if (type === 'mcq_single') {
      setPositiveMarks(4);
      setNegativeMarks(1);
    } else if (type === 'mcq_multiple') {
      setPositiveMarks(4);
      setNegativeMarks(2);
      if (multipleCorrectOptions.length === 0) setMultipleCorrectOptions(['1']);
    } else if (type === 'numerical_integer' || type === 'numerical_decimal') {
      setPositiveMarks(4);
      setNegativeMarks(0);
    } else if (type === 'true_false') {
      setPositiveMarks(2);
      setNegativeMarks(0.5);
    } else if (type === 'subjective') {
      setPositiveMarks(5);
      setNegativeMarks(0);
    }
  };

  // Toggle multiple correct options
  const toggleMultipleOption = (optVal) => {
    setMultipleCorrectOptions(prev => {
      if (prev.includes(optVal)) {
        if (prev.length === 1) {
          toast.error('At least one option must be marked as correct.');
          return prev;
        }
        return prev.filter(x => x !== optVal);
      } else {
        return [...prev, optVal].sort();
      }
    });
  };

  // 1. Fetch initial exam data and resume studio state
  useEffect(() => {
    async function loadStudioData() {
      try {
        const token = await getAuthToken();
        const res = await fetch(`${API_BASE_URL}/api/admin/exams/${examId}/studio-state`, {
          headers: {
            'Authorization': `Bearer ${token}`,
            'x-admin-token': token || ''
          }
        });

        if (res.ok) {
          const data = await res.json();
          setExam(data.exam);
          setSavedQuestions(data.questions || []);
          setCurrentQNum((data.questions?.length || 0) + 1);

          // If resume state exists, load PDF directly
          if (data.exam?.source_pdf_url) {
            loadPdfFromUrl(data.exam.source_pdf_url);
          }
          if (data.exam?.source_pdf_state) {
            const st = data.exam.source_pdf_state;
            if (st.currentPage) setCurrentPage(st.currentPage);
            if (st.enableSections !== undefined) setEnableSections(st.enableSections);
            if (st.sectionName) setSectionName(st.sectionName);
          }
        } else {
          const exRes = await fetch(`${API_BASE_URL}/api/admin/exams/${examId}`, {
            headers: { 'Authorization': `Bearer ${token}` }
          });
          const exData = await exRes.json();
          setExam(exData.exam || null);
        }
      } catch (err) {
        console.error('[Studio] Initialization error:', err);
      } finally {
        setLoading(false);
      }
    }

    loadStudioData();
  }, [examId]);

  // Load PDF from remote URL (Resume support)
  const loadPdfFromUrl = async (url) => {
    try {
      setUploadingPdf(true);
      const res = await fetch(url);
      const arrayBuffer = await res.arrayBuffer();
      const uint8 = new Uint8Array(arrayBuffer);

      const loadingTask = pdfjsLib.getDocument({
        data: uint8,
        cMapPacked: true
      });
      const doc = await loadingTask.promise;
      setPdfDoc(doc);
      setTotalPages(doc.numPages);
      setPageRange({ start: 1, end: doc.numPages });
      toast.success(`Resumed PDF: ${doc.numPages} pages ready!`);
    } catch (err) {
      console.warn('[Studio] Remote PDF load warning, retrying direct URL:', err.message);
      try {
        const loadingTask = pdfjsLib.getDocument({ url, cMapPacked: true });
        const doc = await loadingTask.promise;
        setPdfDoc(doc);
        setTotalPages(doc.numPages);
        setPageRange({ start: 1, end: doc.numPages });
        toast.success(`Resumed PDF: ${doc.numPages} pages ready!`);
      } catch (fallbackErr) {
        console.error('[Studio] Fallback PDF load failed:', fallbackErr);
      }
    } finally {
      setUploadingPdf(false);
    }
  };

  // Process Local PDF File
  const processPdfFile = async (file) => {
    if (!file) return;

    if (!file.type.includes('pdf') && !file.name.toLowerCase().endsWith('.pdf')) {
      toast.error('Please select or drop a valid PDF file.');
      return;
    }

    setPdfFileName(file.name);
    setUploadingPdf(true);

    try {
      const arrayBuffer = await file.arrayBuffer();
      const uint8 = new Uint8Array(arrayBuffer);

      const loadingTask = pdfjsLib.getDocument({
        data: uint8,
        cMapPacked: true
      });
      const doc = await loadingTask.promise;
      setPdfDoc(doc);
      setTotalPages(doc.numPages);
      setCurrentPage(1);
      setPageRange({ start: 1, end: doc.numPages });
      toast.success(`Loaded ${doc.numPages} pages instantly! Ready to snip.`);

      // Background upload to Cloudinary so state is saved
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const token = await getAuthToken();
          await fetch(`${API_BASE_URL}/api/admin/exams/${examId}/upload-source-pdf`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`,
              'x-admin-token': token || ''
            },
            body: JSON.stringify({
              pdfBase64: reader.result,
              fileName: file.name
            })
          });
        } catch (_) {}
      };
      reader.readAsDataURL(file);

    } catch (err) {
      console.error('[Studio] Failed to parse PDF:', err);
      toast.error(`Failed to open PDF: ${err.message || 'Worker setup failed'}`);
    } finally {
      setUploadingPdf(false);
    }
  };

  const handlePdfUpload = (e) => {
    const file = e.target.files?.[0];
    if (file) processPdfFile(file);
  };

  // Drag and Drop Event Handlers
  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) processPdfFile(file);
  };

  // 3. Render Current PDF Page onto High-Resolution Canvas
  const renderPage = useCallback(async () => {
    if (!pdfDoc || !canvasRef.current) return;

    try {
      const page = await pdfDoc.getPage(currentPage);
      const viewport = page.getViewport({ scale: pageScale });
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');

      canvas.width = viewport.width;
      canvas.height = viewport.height;

      const renderContext = {
        canvasContext: ctx,
        viewport: viewport
      };

      await page.render(renderContext).promise;
    } catch (err) {
      console.error('[Studio] Page render error:', err);
    }
  }, [pdfDoc, currentPage, pageScale]);

  useEffect(() => {
    if (pdfDoc) {
      renderPage();
    }
  }, [pdfDoc, currentPage, pageScale, renderPage]);

  // 4. Interactive Movable & Resizable Crop Box (8-Point Handles)
  const handleMouseDown = (e, handleType) => {
    e.stopPropagation();
    setIsDragging(true);
    setDragHandle(handleType);
    setDragStart({ x: e.clientX, y: e.clientY });
    setInitialBox({ ...cropBox });
  };

  const handleMouseMove = useCallback((e) => {
    if (!isDragging) return;

    const dx = e.clientX - dragStart.x;
    const dy = e.clientY - dragStart.y;

    if (dragHandle === 'move') {
      const canvas = canvasRef.current;
      const maxX = canvas ? canvas.width - initialBox.width : 2000;
      const maxY = canvas ? canvas.height - initialBox.height : 3000;

      setCropBox({
        ...initialBox,
        x: Math.max(0, Math.min(maxX, initialBox.x + dx)),
        y: Math.max(0, Math.min(maxY, initialBox.y + dy))
      });
    } else {
      // Resize Handles: n, s, e, w, nw, ne, sw, se
      let newX = initialBox.x;
      let newY = initialBox.y;
      let newW = initialBox.width;
      let newH = initialBox.height;

      if (dragHandle.includes('e')) newW = Math.max(80, initialBox.width + dx);
      if (dragHandle.includes('s')) newH = Math.max(50, initialBox.height + dy);
      if (dragHandle.includes('w')) {
        const potentialW = initialBox.width - dx;
        if (potentialW > 80) {
          newX = initialBox.x + dx;
          newW = potentialW;
        }
      }
      if (dragHandle.includes('n')) {
        const potentialH = initialBox.height - dy;
        if (potentialH > 50) {
          newY = initialBox.y + dy;
          newH = potentialH;
        }
      }

      setCropBox({ x: newX, y: newY, width: newW, height: newH });
    }
  }, [isDragging, dragHandle, dragStart, initialBox]);

  const handleMouseUp = useCallback(() => {
    setIsDragging(false);
    setDragHandle(null);
  }, []);

  useEffect(() => {
    if (isDragging) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
      return () => {
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
      };
    }
  }, [isDragging, handleMouseMove, handleMouseUp]);

  // 5. Extract Cropped Canvas with Optional Magic Contrast Filter
  const extractCropImage = () => {
    if (!canvasRef.current) return null;

    const sourceCanvas = canvasRef.current;
    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = cropBox.width;
    cropCanvas.height = cropBox.height;
    const ctx = cropCanvas.getContext('2d');

    // Draw cropped region
    ctx.drawImage(
      sourceCanvas,
      cropBox.x, cropBox.y, cropBox.width, cropBox.height,
      0, 0, cropBox.width, cropBox.height
    );

    // Apply CamScanner-style Magic White Contrast
    if (magicContrast) {
      const imgData = ctx.getImageData(0, 0, cropBox.width, cropBox.height);
      const data = imgData.data;

      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const luminance = 0.299 * r + 0.587 * g + 0.114 * b;

        if (luminance > 210) {
          data[i] = 255;
          data[i + 1] = 255;
          data[i + 2] = 255;
        } else if (luminance < 110) {
          data[i] = Math.max(0, r - 30);
          data[i + 1] = Math.max(0, g - 30);
          data[i + 2] = Math.max(0, b - 30);
        }
      }
      ctx.putImageData(imgData, 0, 0);
    }

    return cropCanvas.toDataURL('image/webp', 0.95);
  };

  // 6. Collage Stitcher (Merges Multiple Snips into 1 Single Question Image)
  const handleAddCollagePart = () => {
    const snip = extractCropImage();
    if (!snip) return;
    setCollageSnips(prev => [...prev, snip]);
    setIsCollageMode(true);
    toast.success(`Part ${collageSnips.length + 1} added! Position next box & click Save.`);
  };

  const createStitchedImage = async (snipUrls) => {
    if (snipUrls.length === 1) return snipUrls[0];

    const loadedImages = await Promise.all(
      snipUrls.map(url => new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.src = url;
      }))
    );

    const maxWidth = Math.max(...loadedImages.map(img => img.width));
    const totalHeight = loadedImages.reduce((sum, img) => sum + img.height + 15, 0);

    const stitchCanvas = document.createElement('canvas');
    stitchCanvas.width = maxWidth;
    stitchCanvas.height = totalHeight;
    const ctx = stitchCanvas.getContext('2d');

    // Clean white background for seamless stitching
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, maxWidth, totalHeight);

    let currentY = 0;
    loadedImages.forEach(img => {
      ctx.drawImage(img, 0, currentY);
      currentY += img.height + 15;
    });

    return stitchCanvas.toDataURL('image/webp', 0.95);
  };

  // 7. Save & Advance to Next Question (Assembly-Line Core)
  const handleSaveAndNext = async () => {
    if (savingSnip) return;
    setSavingSnip(true);

    try {
      let finalImage = null;

      if (collageSnips.length > 0) {
        const currentSnip = extractCropImage();
        const allParts = [...collageSnips, currentSnip].filter(Boolean);
        finalImage = await createStitchedImage(allParts);
      } else {
        finalImage = extractCropImage();
      }

      if (!finalImage) {
        toast.error('Failed to capture question image.');
        setSavingSnip(false);
        return;
      }

      // Generate Options array based on optionsCount
      const optionsArray = [];
      for (let i = 1; i <= optionsCount; i++) {
        optionsArray.push(`Option ${i}`);
      }

      // Format correct answer string based on questionType
      let formattedCorrectAnswer = '';
      if (questionType === 'mcq_single') {
        formattedCorrectAnswer = singleCorrectOption;
      } else if (questionType === 'mcq_multiple') {
        formattedCorrectAnswer = JSON.stringify(multipleCorrectOptions);
      } else if (questionType === 'numerical_integer') {
        if (!integerAnswer.trim()) {
          toast.error('Please specify the integer answer.');
          setSavingSnip(false);
          return;
        }
        formattedCorrectAnswer = integerAnswer.trim();
      } else if (questionType === 'numerical_decimal') {
        if (!decimalAnswer.trim()) {
          toast.error('Please specify the decimal answer.');
          setSavingSnip(false);
          return;
        }
        formattedCorrectAnswer = decimalAnswer.trim();
      } else if (questionType === 'true_false') {
        formattedCorrectAnswer = trueFalseAnswer;
      } else if (questionType === 'subjective') {
        formattedCorrectAnswer = subjectiveRubric.trim() || 'Descriptive work required';
      }

      // Section/Subject resolution
      const targetSubject = enableSections 
        ? (sectionName === 'Custom' ? (customSection || 'General') : sectionName) 
        : 'All Questions';

      const token = await getAuthToken();
      const payload = {
        questionNumber: currentQNum,
        image: finalImage,
        questionType,
        options: (questionType === 'mcq_single' || questionType === 'mcq_multiple') ? optionsArray : [],
        correctOption: formattedCorrectAnswer,
        correctAnswers: questionType === 'mcq_multiple' ? multipleCorrectOptions : null,
        marks: positiveMarks,
        negativeMarks: (questionType === 'numerical_integer' || questionType === 'numerical_decimal' || questionType === 'subjective') ? 0 : negativeMarks,
        subject: targetSubject
      };

      const res = await fetch(`${API_BASE_URL}/api/admin/exams/${examId}/snip-question`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'x-admin-token': token || ''
        },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save question');
      }

      // Add to saved questions state
      setSavedQuestions(prev => [...prev, data.question || { id: data.questionId, order_index: currentQNum }]);
      toast.success(`Question ${currentQNum} saved successfully!`);

      // Reset collage & inputs for next question
      setCollageSnips([]);
      setIsCollageMode(false);
      setCurrentQNum(prev => prev + 1);

      // Auto-pan crop box downwards on the page for next question
      const canvas = canvasRef.current;
      const nextY = cropBox.y + cropBox.height + 25;
      if (canvas && (nextY + cropBox.height < canvas.height)) {
        setCropBox(prev => ({ ...prev, y: nextY }));
      } else if (currentPage < totalPages) {
        setCurrentPage(p => p + 1);
        setCropBox(prev => ({ ...prev, y: 50 }));
        toast('Moving to next page for Question ' + (currentQNum + 1), { icon: '📄' });
      }

    } catch (err) {
      console.error('[Studio] Save error:', err);
      toast.error(err.message || 'Failed to save question');
    } finally {
      setSavingSnip(false);
    }
  };

  // Keyboard Shortcuts (1-4 for options, Enter for Save & Next, C for Collage)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;

      if (['1', '2', '3', '4', '5', '6'].includes(e.key)) {
        if (questionType === 'mcq_single') {
          setSingleCorrectOption(e.key);
        } else if (questionType === 'mcq_multiple') {
          toggleMultipleOption(e.key);
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        handleSaveAndNext();
      } else if (e.key === 'c' || e.key === 'C') {
        handleAddCollagePart();
      } else if (e.key === 'ArrowRight' && currentPage < totalPages) {
        setCurrentPage(p => p + 1);
      } else if (e.key === 'ArrowLeft' && currentPage > 1) {
        setCurrentPage(p => p - 1);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [questionType, singleCorrectOption, multipleCorrectOptions, currentPage, totalPages, savingSnip, cropBox, collageSnips]);

  if (loading) {
    return (
      <div data-aegis-screen="" className="min-h-screen bg-[#090D16] flex items-center justify-center text-white font-sans">
        <div className="flex flex-col items-center gap-3">
          <RefreshCw className="w-8 h-8 text-indigo-400 animate-spin" />
          <p className="font-semibold tracking-wide text-sm">Loading Visual Paper Studio...</p>
        </div>
      </div>
    );
  }

  return (
    <div data-aegis-screen=""
      className="min-h-screen bg-black text-slate-100 flex flex-col font-sans select-none"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Drag & Drop Overlay */}
      {isDraggingFile && (
        <div className="fixed inset-0 z-50 bg-indigo-950/80 backdrop-blur-sm border-4 border-dashed border-indigo-400 flex flex-col items-center justify-center pointer-events-none">
          <FileUp className="w-20 h-20 text-indigo-300 animate-bounce mb-4" />
          <h2 className="text-3xl font-black text-white">Drop your PDF paper here!</h2>
          <p className="text-indigo-200 mt-2 font-medium">It will load instantly onto the cropping canvas.</p>
        </div>
      )}

      {/* Top Studio Bar */}
      <header className="min-h-16 border-b border-white/[0.12] bg-[#080d15]/95 px-4 flex flex-wrap items-center justify-between z-20 gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <Link
            to={`/admin/exams/${examId}/questions`}
            className="flex items-center gap-1.5 text-xs font-bold text-slate-400 hover:text-white bg-slate-800 px-3 py-1.5 rounded transition-colors"
          >
            <ArrowLeft className="w-4 h-4" /> Exit Studio
          </Link>
          <div className="h-5 w-px bg-slate-700 mx-1" />
          <h1 data-aegis-title="" className="text-sm font-semibold text-slate-100 tracking-tight flex flex-wrap items-center gap-2">
            <span className="aegis-kicker">Paper editor</span>
            <span>Visual Paper Studio: <span className="text-white">{exam?.title || 'Exam'}</span></span>
          </h1>
          <span className="text-xs bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 px-2 py-0.5 rounded-full font-bold">
            {savedQuestions.length} Questions Saved
          </span>
        </div>
      </header>

      {/* Main Workspace Body */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden min-h-0">
        <aside aria-label="Paper canvas tools" className="order-1 lg:order-none shrink-0 w-full lg:w-[4.5rem] border-b lg:border-b-0 lg:border-r border-white/[0.12] bg-[#080d15] p-2 flex flex-row lg:flex-col items-center gap-2 lg:gap-3">
          <input
            type="file"
            ref={fileInputRef}
            onChange={handlePdfUpload}
            accept=".pdf,application/pdf"
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-w-11 min-h-11 w-11 h-11 flex items-center justify-center border border-cyan-300/30 bg-cyan-400/[0.08] text-cyan-200 hover:bg-cyan-400/[0.14] transition-colors"
            title={pdfDoc ? 'Change source PDF' : 'Upload source PDF'}
            aria-label={pdfDoc ? 'Change source PDF' : 'Upload source PDF'}
          >
            <Upload className="w-4 h-4" />
          </button>
          <span className="hidden lg:block h-px w-7 bg-white/[0.14]" />
          {pdfDoc && (
            <>
              <div className="flex lg:flex-col items-center gap-1.5 lg:gap-2">
                <button
                  type="button"
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  disabled={currentPage <= 1}
                  className="min-w-10 min-h-10 w-10 h-10 flex items-center justify-center text-slate-300 hover:bg-white/[0.06] disabled:opacity-40 transition-colors"
                  title="Previous page (Left Arrow)"
                  aria-label="Previous PDF page"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-[10px] leading-4 text-center font-mono text-slate-400 tabular-nums lg:max-w-[3rem]">
                  <span className="text-white">{currentPage}</span><span className="text-slate-600"> / </span>{totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                  disabled={currentPage >= totalPages}
                  className="min-w-10 min-h-10 w-10 h-10 flex items-center justify-center text-slate-300 hover:bg-white/[0.06] disabled:opacity-40 transition-colors"
                  title="Next page (Right Arrow)"
                  aria-label="Next PDF page"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <span className="hidden lg:block h-px w-7 bg-white/[0.14]" />
              <div className="flex lg:flex-col items-center gap-1.5 lg:gap-2">
                <button
                  type="button"
                  onClick={() => setPageScale(s => Math.max(1.0, s - 0.2))}
                  className="min-w-9 min-h-9 w-9 h-9 flex items-center justify-center text-sm text-slate-300 hover:bg-white/[0.06]"
                  title="Zoom out"
                  aria-label="Zoom out"
                >−</button>
                <span className="text-[10px] font-mono text-slate-300 tabular-nums min-w-10 text-center">{Math.round(pageScale * 100)}%</span>
                <button
                  type="button"
                  onClick={() => setPageScale(s => Math.min(3.0, s + 0.2))}
                  className="min-w-9 min-h-9 w-9 h-9 flex items-center justify-center text-sm text-slate-300 hover:bg-white/[0.06]"
                  title="Zoom in"
                  aria-label="Zoom in"
                >+</button>
              </div>
            </>
          )}
        </aside>

        {/* Left Side: Interactive Canvas Workspace */}
        <div 
          role="region"
          aria-label="PDF question paper canvas"
          ref={containerRef}
          className="flex-1 min-h-[50vh] bg-[#0a1019] overflow-auto flex items-start justify-center p-4 sm:p-8 relative"
        >
          {!pdfDoc ? (
            <div 
              onClick={() => fileInputRef.current?.click()}
              className="m-auto border border-dashed border-white/[0.2] hover:border-cyan-400/60 bg-[#090D16]/35 hover:bg-slate-800/40 transition-colors p-8 sm:p-12 rounded-none flex flex-col items-center justify-center max-w-lg text-center cursor-pointer"
            >
              <div className="w-16 h-16 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center mb-4">
                <FileText className="w-8 h-8 text-indigo-400" />
              </div>
              <h3 className="text-lg font-bold text-white mb-1">Upload or Drag & Drop Question Paper PDF</h3>
              <p className="text-xs text-slate-400 mb-5 leading-relaxed">
                Supports coaching papers from Allen, Resonance, FIITJEE, Akash, or handwritten exams.
                Drop your PDF file anywhere on this window to start cropping.
              </p>
              <button 
                type="button"
                className="bg-indigo-600 hover:bg-indigo-500 text-white px-5 py-2.5 rounded-lg text-xs font-bold uppercase tracking-wider shadow flex items-center gap-2"
              >
                <Upload className="w-4 h-4" /> Select PDF File
              </button>
            </div>
          ) : (
            <div className="relative inline-block shadow-2xl rounded border border-white/[0.08] bg-white">
              {/* PDF High-Resolution Canvas */}
              <canvas ref={canvasRef} className="block" />

              {/* Interactive Bounding Box (Cropper) */}
              <div
                style={{
                  position: 'absolute',
                  left: `${cropBox.x}px`,
                  top: `${cropBox.y}px`,
                  width: `${cropBox.width}px`,
                  height: `${cropBox.height}px`,
                  boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.65)'
                }}
                className="border-2 border-amber-400 pointer-events-auto"
              >
                {/* Drag Handle Overlay (Whole area pan) */}
                <div
                  onMouseDown={(e) => handleMouseDown(e, 'move')}
                  className="absolute inset-0 cursor-move flex items-center justify-center group"
                >
                  <div className="bg-amber-500/90 text-slate-950 text-[10px] font-black uppercase px-2 py-0.5 rounded shadow opacity-70 group-hover:opacity-100 transition-opacity">
                    Q.{currentQNum} Snip Area (Drag to Move)
                  </div>
                </div>

                {/* 8 Resize Handles */}
                {['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w'].map(handle => {
                  const getPos = () => {
                    switch (handle) {
                      case 'nw': return 'top-[-5px] left-[-5px] cursor-nwse-resize';
                      case 'ne': return 'top-[-5px] right-[-5px] cursor-nesw-resize';
                      case 'sw': return 'bottom-[-5px] left-[-5px] cursor-nesw-resize';
                      case 'se': return 'bottom-[-5px] right-[-5px] cursor-nwse-resize';
                      case 'n': return 'top-[-5px] left-1/2 -translate-x-1/2 cursor-ns-resize';
                      case 's': return 'bottom-[-5px] left-1/2 -translate-x-1/2 cursor-ns-resize';
                      case 'w': return 'top-1/2 -translate-y-1/2 left-[-5px] cursor-ew-resize';
                      case 'e': return 'top-1/2 -translate-y-1/2 right-[-5px] cursor-ew-resize';
                      default: return '';
                    }
                  };
                  return (
                    <div
                      key={handle}
                      onMouseDown={(e) => handleMouseDown(e, handle)}
                      className={`absolute w-3 h-3 bg-amber-400 border border-slate-900 rounded-sm ${getPos()} z-10`}
                    />
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right Side: Question Assembly Line Drawer */}
        <aside aria-label="Question assembly controls" className="w-full lg:w-[24rem] shrink-0 max-h-[54vh] lg:max-h-none border-t lg:border-t-0 lg:border-l border-white/[0.12] bg-[#080d15] flex flex-col z-10 overflow-y-auto">
          <div className="p-4 border-b border-white/[0.12] flex items-center justify-between bg-[#0d1420]">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs uppercase font-mono tracking-widest text-indigo-400 font-bold">Assembly Line</span>
                <span className="bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[10px] font-bold px-2 py-0.5 rounded-full">
                  Live
                </span>
              </div>
              <h2 className="text-lg font-black text-white mt-0.5">Question #{currentQNum}</h2>
            </div>
            <div className="text-right">
              <span className="text-[11px] text-slate-400 font-bold block">Page {currentPage}</span>
              <span className="text-xs text-amber-400 font-mono font-bold">
                {cropBox.width} × {cropBox.height}px
              </span>
            </div>
          </div>

          <div className="p-4 space-y-5 flex-1">
            
            {/* Section Mode Toggle ("No Sections" vs "Custom Sections") */}
            <div className="bg-black/35 p-3 border-y border-white/[0.12]">
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                  <Split className="w-3.5 h-3.5 text-indigo-400" /> Paper Sections
                </label>
                <button
                  type="button"
                  onClick={() => setEnableSections(!enableSections)}
                  className={`text-[10px] font-black uppercase px-2 py-0.5 rounded transition-all ${
                    enableSections
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {enableSections ? 'Sections: Enabled' : 'No Sections (Unified)'}
                </button>
              </div>

              {!enableSections ? (
                <div className="text-[11px] text-slate-400 bg-[#090D16] px-3 py-2 rounded-lg border border-white/[0.08] flex items-center gap-2">
                  <FolderMinus className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>All questions flow continuously without section headers.</span>
                </div>
              ) : (
                <div className="space-y-2 mt-2">
                  <div className="grid grid-cols-3 gap-1.5">
                    {['Physics', 'Chemistry', 'Mathematics'].map(sec => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => setSectionName(sec)}
                        className={`py-1 text-xs font-bold rounded border transition-all ${
                          sectionName === sec
                            ? 'bg-indigo-600 text-white border-indigo-500 shadow-sm'
                            : 'bg-[#090D16] text-slate-400 border-white/[0.08] hover:border-white/[0.12]'
                        }`}
                      >
                        {sec}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSectionName('Custom')}
                      className={`px-2.5 py-1 text-xs font-bold rounded border transition-all ${
                        sectionName === 'Custom'
                          ? 'bg-indigo-600 text-white border-indigo-500'
                          : 'bg-[#090D16] text-slate-400 border-white/[0.08]'
                      }`}
                    >
                      Custom
                    </button>
                    {sectionName === 'Custom' && (
                      <input
                        type="text"
                        placeholder="e.g. Logical Reasoning"
                        value={customSection}
                        onChange={(e) => setCustomSection(e.target.value)}
                        className="flex-1 bg-[#090D16] border border-white/[0.12] text-white text-xs px-2.5 py-1 rounded focus:outline-none focus:border-indigo-500 font-medium"
                      />
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Question Type Selection */}
            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1.5 flex items-center justify-between">
                <span>Question Pattern Type</span>
                <span className="text-[10px] text-indigo-400 font-mono uppercase">{questionType}</span>
              </label>
              <select
                value={questionType}
                onChange={(e) => handleQuestionTypeChange(e.target.value)}
                className="w-full bg-black border border-white/[0.08] text-white rounded-lg p-2.5 text-xs font-semibold focus:outline-none focus:border-indigo-500"
              >
                <option value="mcq_single">MCQ (Single Correct Option)</option>
                <option value="mcq_multiple">MCQ (Multiple Options Correct - JEE Adv)</option>
                <option value="numerical_integer">Numerical Value (Integer - e.g. 5, -12)</option>
                <option value="numerical_decimal">Numerical Value (Decimal - 2 decimal places)</option>
                <option value="true_false">True / False</option>
                <option value="subjective">Subjective (Typed + Work Guidelines)</option>
              </select>
            </div>

            {/* Answer Configuration UI based on Question Type */}

            {/* 1. MCQ Single Correct Option */}
            {questionType === 'mcq_single' && (
              <div className="bg-black p-3 rounded-xl border border-white/[0.08]">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-slate-300">Select Correct Option:</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setOptionsCount(prev => Math.min(6, prev + 1))}
                      disabled={optionsCount >= 6}
                      className="text-[10px] bg-slate-800 text-slate-300 hover:text-white px-1.5 py-0.5 rounded font-bold disabled:opacity-30"
                      title="Add Option 5 or 6"
                    >
                      + Option
                    </button>
                    {optionsCount > 4 && (
                      <button
                        type="button"
                        onClick={() => setOptionsCount(prev => Math.max(4, prev - 1))}
                        className="text-[10px] bg-slate-800 text-slate-300 hover:text-white px-1.5 py-0.5 rounded font-bold"
                      >
                        - Option
                      </button>
                    )}
                  </div>
                </div>

                <div className={`grid grid-cols-${optionsCount > 4 ? '5' : '4'} gap-2`}>
                  {Array.from({ length: optionsCount }).map((_, idx) => {
                    const optKey = String(idx + 1);
                    const isSelected = singleCorrectOption === optKey;
                    return (
                      <button
                        key={optKey}
                        type="button"
                        onClick={() => setSingleCorrectOption(optKey)}
                        className={`h-11 rounded-lg font-black text-sm transition-all flex flex-col items-center justify-center ${
                          isSelected
                            ? 'bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-500/20 scale-[1.03]'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        <span>({optKey})</span>
                        <span className="text-[9px] opacity-70 font-mono">[{optKey}]</span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-[10px] text-slate-500 mt-2 text-center">
                  Press keys <kbd className="px-1 bg-slate-800 rounded text-slate-300">1</kbd>-<kbd className="px-1 bg-slate-800 rounded text-slate-300">{optionsCount}</kbd> on keyboard for instant answer selection.
                </p>
              </div>
            )}

            {/* 2. MCQ Multiple Options Correct (JEE Advanced Style) */}
            {questionType === 'mcq_multiple' && (
              <div className="bg-black p-3 rounded-xl border border-indigo-900/40">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-amber-300 flex items-center gap-1">
                    <CheckCircle className="w-3.5 h-3.5" /> Select ALL Correct Options:
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setOptionsCount(prev => Math.min(6, prev + 1))}
                      disabled={optionsCount >= 6}
                      className="text-[10px] bg-slate-800 text-slate-300 hover:text-white px-1.5 py-0.5 rounded font-bold disabled:opacity-30"
                    >
                      + Option
                    </button>
                  </div>
                </div>

                <div className={`grid grid-cols-${optionsCount > 4 ? '5' : '4'} gap-2`}>
                  {Array.from({ length: optionsCount }).map((_, idx) => {
                    const optKey = String(idx + 1);
                    const isSelected = multipleCorrectOptions.includes(optKey);
                    return (
                      <button
                        key={optKey}
                        type="button"
                        onClick={() => toggleMultipleOption(optKey)}
                        className={`h-11 rounded-lg font-black text-sm transition-all flex flex-col items-center justify-center border ${
                          isSelected
                            ? 'bg-emerald-600 text-white border-emerald-400 shadow-md shadow-emerald-500/30'
                            : 'bg-slate-800 text-slate-400 border-white/[0.12] hover:border-slate-600'
                        }`}
                      >
                        <span className="flex items-center gap-1">
                          {isSelected && <Check className="w-3 h-3 stroke-[3]" />} ({optKey})
                        </span>
                        <span className="text-[9px] opacity-70 font-mono">[{optKey}]</span>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2.5 flex items-center justify-between text-xs">
                  <span className="text-[11px] text-slate-400">
                    Selected: <strong className="text-emerald-400 font-mono font-bold">
                      {multipleCorrectOptions.map(x => `(${x})`).join(', ') || 'None'}
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setMultipleCorrectOptions(['1', '2', '3', '4'])}
                    className="text-[10px] text-indigo-400 hover:underline font-bold"
                  >
                    Select All
                  </button>
                </div>
              </div>
            )}

            {/* 3. Numerical Integer Answer */}
            {questionType === 'numerical_integer' && (
              <div className="bg-black p-3 rounded-xl border border-white/[0.08]">
                <label className="text-xs font-bold text-slate-300 block mb-1.5 flex items-center justify-between">
                  <span className="flex items-center gap-1"><Hash className="w-3.5 h-3.5 text-indigo-400" /> Correct Integer Value:</span>
                  <span className="text-[10px] text-slate-500">e.g. 5, -12, 100</span>
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step="1"
                    placeholder="Enter integer answer..."
                    value={integerAnswer}
                    onChange={(e) => setIntegerAnswer(e.target.value)}
                    className="flex-1 bg-[#090D16] border border-white/[0.12] text-white text-sm font-mono font-bold px-3 py-2 rounded-lg focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setIntegerAnswer(prev => prev.startsWith('-') ? prev.substring(1) : '-' + prev)}
                    className="px-2.5 py-2 bg-slate-800 hover:bg-slate-700 text-xs font-mono font-bold text-slate-200 rounded-lg border border-white/[0.12]"
                  >
                    ± Sign
                  </button>
                </div>
              </div>
            )}

            {/* 4. Numerical Decimal Answer (2 Decimal Places) */}
            {questionType === 'numerical_decimal' && (
              <div className="bg-black p-3 rounded-xl border border-white/[0.08]">
                <label className="text-xs font-bold text-slate-300 block mb-1.5 flex items-center justify-between">
                  <span className="flex items-center gap-1"><Hash className="w-3.5 h-3.5 text-indigo-400" /> Correct Decimal Value:</span>
                  <span className="text-[10px] text-amber-400 font-mono font-bold">2 Decimals (e.g. 3.14)</span>
                </label>
                <input
                  type="number"
                  step="0.01"
                  placeholder="e.g. 3.14 or 0.25"
                  value={decimalAnswer}
                  onChange={(e) => setDecimalAnswer(e.target.value)}
                  className="w-full bg-[#090D16] border border-white/[0.12] text-white text-sm font-mono font-bold px-3 py-2 rounded-lg focus:outline-none focus:border-indigo-500"
                />
                <p className="text-[10px] text-slate-500 mt-1.5">
                  HRTA scoring engine evaluates candidate inputs within standard rounding tolerance of ±0.01.
                </p>
              </div>
            )}

            {/* 5. True / False Answer */}
            {questionType === 'true_false' && (
              <div className="bg-black p-3 rounded-xl border border-white/[0.08]">
                <span className="text-xs font-bold text-slate-300 block mb-2">Correct Statement Verdict:</span>
                <div className="grid grid-cols-2 gap-2">
                  {['True', 'False'].map(val => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setTrueFalseAnswer(val)}
                      className={`py-2.5 rounded-lg font-black text-sm transition-all ${
                        trueFalseAnswer === val
                          ? 'bg-emerald-500 text-slate-950 shadow-md scale-[1.02]'
                          : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      {val.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 6. Subjective Evaluation Work */}
            {questionType === 'subjective' && (
              <div className="bg-black p-3 rounded-xl border border-white/[0.08]">
                <label className="text-xs font-bold text-slate-300 block mb-1">
                  Rubric & Model Work (Optional):
                </label>
                <textarea
                  rows={2}
                  placeholder="Key steps or derivation checkpoints..."
                  value={subjectiveRubric}
                  onChange={(e) => setSubjectiveRubric(e.target.value)}
                  className="w-full bg-[#090D16] border border-white/[0.12] text-white text-xs p-2 rounded-lg focus:outline-none focus:border-indigo-500 font-mono"
                />
              </div>
            )}

            {/* Marks Configuration */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Positive Marks (+)</label>
                <input
                  type="number"
                  value={positiveMarks}
                  onChange={(e) => setPositiveMarks(parseInt(e.target.value, 10) || 0)}
                  className="w-full bg-black border border-white/[0.08] text-white font-mono font-bold rounded-lg p-2 text-xs"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-400 block mb-1">Negative Marks (-)</label>
                <input
                  type="number"
                  step="0.5"
                  value={negativeMarks}
                  onChange={(e) => setNegativeMarks(parseFloat(e.target.value) || 0)}
                  disabled={questionType === 'numerical_integer' || questionType === 'numerical_decimal'}
                  className="w-full bg-black border border-white/[0.08] text-white font-mono font-bold rounded-lg p-2 text-xs disabled:opacity-40"
                />
              </div>
            </div>

            {/* CamScanner Magic Contrast Filter Toggle */}
            <div className="flex items-center justify-between p-2.5 bg-black rounded-xl border border-white/[0.08]">
              <div className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-indigo-400" />
                <div>
                  <span className="text-xs font-bold text-white block">Magic White Contrast</span>
                  <span className="text-[10px] text-slate-400">Cleans paper noise to pure white</span>
                </div>
              </div>
              <input
                type="checkbox"
                checked={magicContrast}
                onChange={(e) => setMagicContrast(e.target.checked)}
                className="w-4 h-4 rounded text-indigo-600 bg-[#090D16] border-white/[0.12]"
              />
            </div>

            {/* Multi-Part / Collage Mode Indicator */}
            {collageSnips.length > 0 && (
              <div className="bg-amber-950/40 border border-amber-500/40 p-3 rounded-xl">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5" />
                    Collage Mode: {collageSnips.length} part(s) staged
                  </span>
                  <button
                    onClick={() => { setCollageSnips([]); setIsCollageMode(false); }}
                    className="text-[10px] text-red-400 hover:underline"
                  >
                    Cancel Collage
                  </button>
                </div>
                <p className="text-[10px] text-amber-200/80 mt-1">
                  Position the box over the second part and click "Save & Next" to stitch them vertically into 1 question image.
                </p>
              </div>
            )}

            {/* Action Buttons */}
            <div className="space-y-2 pt-2">
              <button
                type="button"
                onClick={handleSaveAndNext}
                disabled={savingSnip || !pdfDoc}
                className="w-full bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold py-3 px-4 rounded-xl text-xs uppercase tracking-wider shadow-lg shadow-emerald-950/50 flex items-center justify-center gap-2 disabled:opacity-50 transition-all cursor-pointer"
              >
                {savingSnip ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" /> Saving Question...
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" /> Save Question {currentQNum} & Next (Enter)
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleAddCollagePart}
                disabled={savingSnip || !pdfDoc}
                className="w-full bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold py-2 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 border border-white/[0.12] transition-colors"
                title="Use when question is split across two columns or pages"
              >
                <Layers className="w-3.5 h-3.5 text-amber-400" />
                Add Part to Collage (Key: C)
              </button>
            </div>

            {/* Assembly Queue Mini-Log */}
            <div className="border-t border-white/[0.08] pt-3">
              <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
                <span className="font-bold">Recent Paper Questions:</span>
                <span className="font-mono text-indigo-400 font-bold">{savedQuestions.length} total</span>
              </div>
              <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                {savedQuestions.length === 0 ? (
                  <p className="text-[11px] text-slate-500 italic text-center py-2">No questions saved yet in this session.</p>
                ) : (
                  savedQuestions.slice(-5).map((q, idx) => (
                    <div 
                      key={q.id || idx}
                      className="bg-black px-2.5 py-1.5 rounded-lg border border-white/[0.08] flex items-center justify-between text-xs"
                    >
                      <span className="font-bold text-slate-300">Q.{q.order_index || idx + 1}</span>
                      <span className="text-[10px] bg-slate-800 text-slate-400 px-1.5 py-0.5 rounded font-mono">
                        {q.question_type || 'mcq'}
                      </span>
                      <span className="text-emerald-400 text-[10px] font-bold">Saved</span>
                    </div>
                  ))
                )}
              </div>
            </div>

          </div>
        </aside>
      </div>
    </div>
  );
}
