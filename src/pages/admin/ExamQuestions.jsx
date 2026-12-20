import React, { useState, useEffect, useRef } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { getAuthToken } from '../../lib/authToken';
import { toast } from 'sonner';
import { confirmDialog } from '../../components/ui/ConfirmDialog';

const parseOption = (opt) => {
  if (typeof opt !== 'string') return { text: '', image_url: '', image_public_id: '' };
  const trimmed = opt.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed);
      return {
        text: parsed.text || '',
        image_url: parsed.image_url || '',
        image_public_id: parsed.image_public_id || ''
      };
    } catch (e) {}
  }
  return { text: opt, image_url: '', image_public_id: '' };
};

const formatCorrectAnswerString = (correctAnswerField, questionType) => {
  if (!correctAnswerField) return 'N/A';
  if (questionType === 'mcq_single' || questionType === 'mcq_multiple' || questionType === 'true_false' || questionType === 'subjective') {
    try {
      const parsed = JSON.parse(correctAnswerField);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      return list.map(item => parseOption(item).text).join(', ');
    } catch (e) {
      return correctAnswerField;
    }
  }
  return correctAnswerField;
};

const getCorrectAnswerLabel = (q) => {
  if (!q.correct_answer) return 'N/A';
  if (q.question_type === 'numerical_integer' || q.question_type === 'numerical_decimal') {
    return q.correct_answer;
  }
  try {
    const parsed = JSON.parse(q.correct_answer);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    if (q.options && Array.isArray(q.options) && q.options.length > 0) {
      const labels = [];
      list.forEach(item => {
        const idx = q.options.findIndex(opt => {
          const normOpt = (parseOption(opt).text || '').trim().toLowerCase() || (parseOption(opt).image_url || '').trim().toLowerCase();
          const normItem = (parseOption(item).text || '').trim().toLowerCase() || (parseOption(item).image_url || '').trim().toLowerCase();
          return normOpt === normItem;
        });
        if (idx !== -1) {
          labels.push(String.fromCharCode(65 + idx));
        } else {
          const text = parseOption(item).text;
          if (text) labels.push(text);
        }
      });
      if (labels.length > 0) {
        const textDetails = list.map(item => parseOption(item).text).filter(Boolean).join(', ');
        return `${labels.join(', ')} ${textDetails ? `(${textDetails})` : ''}`;
      }
    }
    return list.map(item => parseOption(item).text).join(', ');
  } catch (e) {
    return q.correct_answer;
  }
};

const ExamQuestions = () => {
  const { examId } = useParams();
  const navigate = useNavigate();
  const fileInputRef = useRef(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exam, setExam] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [editingQuestion, setEditingQuestion] = useState(null);
  const [deletedOptionPublicIds, setDeletedOptionPublicIds] = useState([]);
  const [isPrintPreviewOpen, setIsPrintPreviewOpen] = useState(false);
  const [showAnswerKey, setShowAnswerKey] = useState(true);
  const [showMarks, setShowMarks] = useState(true);

  // Form State
  const [questionType, setQuestionType] = useState('mcq_single');
  const [questionText, setQuestionText] = useState('');
  const [topic, setTopic] = useState('');
  const [difficulty, setDifficulty] = useState('Medium');
  
  // Scoring Policies for the Flexible Engine
  const [scoringPolicy, setScoringPolicy] = useState('exact_match');
  const [positiveMarks, setPositiveMarks] = useState(4);
  const [negativeMarks, setNegativeMarks] = useState(1);
  
  // Options & Answers
  const [options, setOptions] = useState(['Option 1', 'Option 2', 'Option 3', 'Option 4']); // For MCQs
  const [correctAnswers, setCorrectAnswers] = useState([]); // Array for multiple correct
  const [numericalAnswer, setNumericalAnswer] = useState(''); // For numerical types
  const [maxImages, setMaxImages] = useState(5); // For subjective types
  const [modelAnswer, setModelAnswer] = useState(''); // For subjective rubric
  
  // Image Upload State & Drag/Drop
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const role = sessionStorage.getItem('role');
        if (role !== 'super_admin' && role !== 'admin') {
          navigate('/');
          return;
        }

        const headers = await getAuthHeaders();
        const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));

        const [examRes, questionsRes] = await Promise.all([
          fetch(`${apiBaseUrl}/api/admin/exams/${examId}`, { headers }),
          fetch(`${apiBaseUrl}/api/admin/exams/${examId}/questions`, { headers })
        ]);

        const examData = await examRes.json();
        const questionsData = await questionsRes.json();

        if (!examRes.ok || !examData.exam) throw new Error(examData.error || "Failed to load exam");
        const loadedExam = examData.exam;
        const loadedQuestions = questionsData.questions || [];

        setExam(loadedExam);
        setQuestions(loadedQuestions);
        setPositiveMarks(loadedExam.correct_marks || 4);
        setNegativeMarks(loadedExam.negative_marks || 1);

        // Auto-set Question number for new question if not editing
        if (!editingQuestion) {
          setQuestionText(`Question ${loadedQuestions.length + 1}: `);
          setOptions(['Option 1', 'Option 2', 'Option 3', 'Option 4']);
        }

      } catch (err) {
        console.error("Error fetching data:", err);
        toast.error("Failed to load exam data.");
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [examId, navigate]);

  const processImageFile = (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error("Please upload a valid image file (PNG, JPG, WEBP, etc.)");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error("Image size must be less than 2MB");
      return;
    }
    setImageFile(file);
    const reader = new FileReader();
    reader.onloadend = () => {
      setImagePreview(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleImageChange = (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) processImageFile(file);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      processImageFile(e.dataTransfer.files[0]);
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handlePaste = (e) => {
    const items = e.clipboardData?.items;
    if (items) {
      for (let i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.indexOf('image') !== -1) {
          const file = items[i].getAsFile();
          if (file) {
            processImageFile(file);
            break;
          }
        }
      }
    }
  };

  const resetForm = (customQuestions = null) => {
    const qList = customQuestions || questions;
    const nextQNum = (qList && qList.length ? qList.length : 0) + 1;
    setQuestionText(`Question ${nextQNum}: `);
    setOptions(['Option 1', 'Option 2', 'Option 3', 'Option 4']);
    setCorrectAnswers([]);
    setNumericalAnswer('');
    setImageFile(null);
    setImagePreview('');
    setIsDragging(false);
    setEditingQuestion(null);
    setDeletedOptionPublicIds([]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const startEditQuestion = (q) => {
    setEditingQuestion(q);
    setQuestionType(q.question_type || 'mcq_single');
    setQuestionText(q.question_text || '');
    setTopic(q.topic || '');
    setDifficulty(q.difficulty || 'Medium');
    setScoringPolicy(q.scoring_policy || 'exact_match');
    setPositiveMarks(q.positive_marks || 4);
    setNegativeMarks(q.negative_marks || 1);
    setDeletedOptionPublicIds([]);
    
    // Parse correct answer
    if (q.question_type === 'subjective') {
      setMaxImages(q.max_images || 5);
      setModelAnswer(q.model_answer || q.correct_answer || '');
      setOptions(['', '', '', '']);
      setCorrectAnswers([]);
      setNumericalAnswer('');
    } else if (q.question_type === 'mcq_single' || q.question_type === 'mcq_multiple' || q.question_type === 'true_false') {
      try {
        const parsed = JSON.parse(q.correct_answer);
        setCorrectAnswers(Array.isArray(parsed) ? parsed : [parsed]);
      } catch (e) {
        setCorrectAnswers([q.correct_answer]);
      }
      setOptions(q.options || ['', '', '', '']);
      setNumericalAnswer('');
    } else {
      setNumericalAnswer(q.correct_answer || '');
      setCorrectAnswers([]);
      setOptions(['', '', '', '']);
    }
    
    // Image preview
    setImageFile(null);
    setImagePreview(q.image_url || '');
  };

  const getAuthHeaders = async () => {
    const token = await getAuthToken();
    const loginLogId = sessionStorage.getItem('loginLogId') || '';
    return {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
      'X-Session-ID': loginLogId
    };
  };

  const uploadImageToCloudinary = async (base64Image) => {
    try {
      const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));
      const response = await fetch(`${apiBaseUrl}/api/upload-image`, {
        method: 'POST',
        headers: await getAuthHeaders(),
        body: JSON.stringify({ image: base64Image })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      return data; // { secure_url, public_id }
    } catch (err) {
      console.error("Cloudinary upload failed:", err);
      throw err;
    }
  };

  const handleSaveQuestion = async (e) => {
    e.preventDefault();
    setSaving(true);

    try {
      // 1. Process Validation
      if (!questionText.trim()) throw new Error("Question text is required.");
      
      let finalOptions = null;
      let finalCorrectAnswer = null;

      if (questionType === 'subjective') {
        finalOptions = null;
        finalCorrectAnswer = modelAnswer || 'Subjective response';
      } else if (questionType === 'mcq_single' || questionType === 'mcq_multiple') {
        const validOptions = options.filter(opt => opt.trim() !== '');
        if (validOptions.length < 2) throw new Error("At least 2 options required for MCQ.");
        if (correctAnswers.length === 0) throw new Error("Select at least one correct answer.");
        finalOptions = validOptions;
        finalCorrectAnswer = JSON.stringify(correctAnswers); 
      } else if (questionType.includes('numerical')) {
        if (!numericalAnswer) throw new Error("Numerical answer is required.");
        finalCorrectAnswer = numericalAnswer;
      } else if (questionType === 'true_false') {
        if (correctAnswers.length === 0) throw new Error("Select True or False as correct.");
        finalOptions = ['True', 'False'];
        finalCorrectAnswer = JSON.stringify(correctAnswers);
      }

      // 2. Image upload / update logic for the main question image
      let imageUrl = editingQuestion ? editingQuestion.image_url : null;
      let imagePublicId = editingQuestion ? editingQuestion.image_public_id : null;

      if (imagePreview) {
        if (imagePreview.startsWith('data:image')) {
          const uploadResult = await uploadImageToCloudinary(imagePreview);
          imageUrl = uploadResult.secure_url || uploadResult.url;
          imagePublicId = uploadResult.public_id;

          if (editingQuestion && editingQuestion.image_public_id) {
            try {
              const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));
              await fetch(`${apiBaseUrl}/api/delete-image`, {
                method: 'POST',
                headers: await getAuthHeaders(),
                body: JSON.stringify({ public_id: editingQuestion.image_public_id })
              });
            } catch (e) {
              console.error("Failed to delete old image:", e);
            }
          }
        }
      } else {
        if (editingQuestion && editingQuestion.image_public_id) {
          try {
            const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));
            await fetch(`${apiBaseUrl}/api/delete-image`, {
              method: 'POST',
              headers: await getAuthHeaders(),
              body: JSON.stringify({ public_id: editingQuestion.image_public_id })
            });
          } catch (e) {
            console.error("Failed to delete old image:", e);
          }
        }
        imageUrl = null;
        imagePublicId = null;
      }

      if (editingQuestion) {
        // Update mode
        const updatedQuestion = {
          question_type: questionType,
          question_text: questionText,
          topic: topic || exam.subject,
          difficulty,
          options: finalOptions,
          correct_answer: finalCorrectAnswer,
          positive_marks: positiveMarks,
          negative_marks: negativeMarks,
          scoring_policy: scoringPolicy,
          image_url: imageUrl,
          image_public_id: imagePublicId,
          max_images: questionType === 'subjective' ? (parseInt(maxImages, 10) || 5) : 5,
          model_answer: questionType === 'subjective' ? modelAnswer : null
        };

        const headers = await getAuthHeaders();
        const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));

        const response = await fetch(`${apiBaseUrl}/api/admin/questions/${editingQuestion.id}`, {
          method: 'PUT',
          headers,
          body: JSON.stringify(updatedQuestion)
        });
        const result = await response.json();
        if (!response.ok || !result.question) throw new Error(result.error || "Failed to update question");

        setQuestions(questions.map(q => q.id === editingQuestion.id ? result.question : q));
      } else {
        // Create mode
        const newQuestion = {
          exam_id: examId,
          question_type: questionType,
          question_text: questionText,
          topic: topic || exam.subject,
          difficulty,
          options: finalOptions,
          correct_answer: finalCorrectAnswer,
          positive_marks: positiveMarks,
          negative_marks: negativeMarks,
          scoring_policy: scoringPolicy,
          image_url: imageUrl,
          image_public_id: imagePublicId,
          order_index: questions.length + 1,
          status: 'active',
          max_images: questionType === 'subjective' ? (parseInt(maxImages, 10) || 5) : 5,
          model_answer: questionType === 'subjective' ? modelAnswer : null
        };

        const headers = await getAuthHeaders();
        const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));

        const response = await fetch(`${apiBaseUrl}/api/admin/exams/${examId}/questions`, {
          method: 'POST',
          headers,
          body: JSON.stringify(newQuestion)
        });
        const result = await response.json();
        if (!response.ok || !result.question) throw new Error(result.error || "Failed to create question");

        setQuestions([...questions, result.question]);
      }

      // Purge deleted option images from Cloudinary on successful save
      if (deletedOptionPublicIds.length > 0) {
        const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));
        for (const pubId of deletedOptionPublicIds) {
          try {
            await fetch(`${apiBaseUrl}/api/delete-image`, {
              method: 'POST',
              headers: await getAuthHeaders(),
              body: JSON.stringify({ public_id: pubId })
            });
          } catch (e) {
            console.error("Failed to delete option image:", e);
          }
        }
      }

      resetForm();
      toast.success(editingQuestion ? "Question Updated Successfully!" : "Question Added Successfully!");

    } catch (err) {
      toast.error(err.message || "Failed to save question.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteQuestion = async (id, imagePublicId) => {
    const confirmed = await confirmDialog({
      title: 'Delete Question Permanently',
      message: 'Are you sure you want to permanently delete this question?',
      confirmLabel: 'Delete Question',
      tone: 'danger'
    });
    if (!confirmed) return;

    const questionToDelete = questions.find(q => q.id === id);
    if (!questionToDelete) return;

    try {
      const apiBaseUrl = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));
      
      // 1. Delete option images if subjective
      if (questionToDelete.question_type === 'subjective' && questionToDelete.options) {
        for (const optStr of questionToDelete.options) {
          const parsed = parseOption(optStr);
          if (parsed.image_public_id) {
            try {
              await fetch(`${apiBaseUrl}/api/delete-image`, {
                method: 'POST',
                headers: await getAuthHeaders(),
                body: JSON.stringify({ public_id: parsed.image_public_id })
              });
            } catch (e) {
              console.error("Failed to delete option image:", e);
            }
          }
        }
      }

      // 2. Delete main question image from Cloudinary if exists
      if (imagePublicId) {
        await fetch(`${apiBaseUrl}/api/delete-image`, {
          method: 'POST',
          headers: await getAuthHeaders(),
          body: JSON.stringify({ public_id: imagePublicId })
        });
      }

      // 3. Delete from DB via Backend Proxy
      const headers = await getAuthHeaders();
      const response = await fetch(`${apiBaseUrl}/api/admin/questions/${id}`, {
        method: 'DELETE',
        headers
      });
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to delete question from database.");
      }

      setQuestions(questions.filter(q => q.id !== id));
      toast.success("Question deleted.");
    } catch (err) {
      console.error("Delete failed:", err);
      toast.error(err.message || "Failed to delete question.");
    }
  };

  if (loading) return (
    <div data-aegis-screen="" className="min-h-screen bg-black text-white flex items-center justify-center p-8">
      <div className="flex items-center gap-3 text-sm font-semibold text-slate-300">
        <span className="w-4 h-4 rounded-full border-2 border-emerald-400 border-t-transparent animate-spin" />
        Loading Question Editor...
      </div>
    </div>
  );

  return (
    <div data-aegis-screen="" className="min-h-screen bg-black text-white font-sans p-4 sm:p-6 relative overflow-x-hidden">
      <div className="aegis-ambient-glow" />
      
      {/* Header */}
      <div className="relative z-10 max-w-7xl mx-auto mb-6 flex flex-col md:flex-row justify-between items-start md:items-center bg-[#090D16]/45 p-5 rounded-none border-y border-white/[0.12] gap-4">
        <div>
          <Link to="/admin/dashboard" className="text-slate-400 hover:text-white text-xs font-semibold uppercase tracking-wider inline-flex items-center gap-1 min-h-[36px]">
            &larr; Back to Command Center
          </Link>
          <span className="aegis-kicker">Assessment / question authoring</span>
          <h1 data-aegis-title="" className="text-2xl sm:text-3xl font-bold text-white tracking-tight mt-1">Manage Questions: {exam?.title}</h1>
        </div>
        <div className="flex items-center gap-3 w-full md:w-auto justify-between md:justify-end flex-wrap">
          <Link
            to={`/admin/exams/${examId}/studio`}
            className="bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-white px-4 py-2.5 min-h-[44px] rounded-full font-semibold transition-all text-xs uppercase tracking-wider flex items-center gap-1.5"
          >
            Paper Studio
          </Link>
          {questions.length > 0 && (
            <button 
              type="button"
              onClick={() => setIsPrintPreviewOpen(true)}
              className="bg-white hover:bg-neutral-200 text-black px-5 py-2.5 min-h-[44px] rounded-full font-semibold transition-colors text-xs uppercase tracking-wider flex items-center gap-2 cursor-pointer"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
              </svg>
              Download PDF
            </button>
          )}
          <div className="text-right bg-black border border-white/[0.08] px-4 py-2 rounded-2xl">
            <span className="block text-[10px] text-slate-400 font-bold uppercase tracking-wider">Total Questions</span>
            <span className="text-xl font-black text-emerald-400">{questions.length}</span>
          </div>
        </div>
      </div>

      <div className="relative z-10 max-w-7xl mx-auto flex flex-col lg:grid lg:grid-cols-[minmax(0,1.25fr)_minmax(19rem,0.75fr)] gap-7 xl:gap-10">
        
        {/* Left Col: Add Question Form */}
        <section className="w-full bg-[#080d15]/65 border-y border-white/[0.14] overflow-hidden h-fit">
          <div className="bg-[#0d1420] border-b border-white/[0.12] text-white px-5 sm:px-6 py-4 flex justify-between items-center gap-4">
            <div>
              <span className="aegis-kicker">Authoring / question record</span>
              <h2 className="text-base font-semibold mt-1">{editingQuestion ? `Edit Question (Q.${questions.indexOf(editingQuestion) + 1})` : 'Add New Question'}</h2>
            </div>
            {editingQuestion && (
              <button type="button" onClick={resetForm} className="bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 px-3 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer">
                Cancel Edit
              </button>
            )}
          </div>
          
          <form onSubmit={handleSaveQuestion} className="p-5 sm:p-7 space-y-6">
            
            {/* Type & Topic row */}
            <div className="border-b border-white/[0.1] pb-3">
              <span className="text-[10px] font-bold tracking-[0.16em] uppercase text-slate-500">01 / Question identity</span>
              <p className="text-xs text-slate-400 mt-1">Choose the response format and the chapter for this question.</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5">Question Type</label>
                <select 
                  value={questionType} 
                  onChange={(e) => { setQuestionType(e.target.value); setCorrectAnswers([]); }}
                  className="w-full bg-black border border-white/[0.12] px-3.5 py-2.5 min-h-[44px] rounded-xl text-white text-sm font-medium focus:outline-none focus:border-emerald-400"
                >
                  <option value="mcq_single">MCQ (Single Correct)</option>
                  <option value="mcq_multiple">MCQ (Multiple Correct)</option>
                  <option value="subjective">Subjective (Typed + Handwritten Work)</option>
                  <option value="numerical_integer">Numerical (Integer)</option>
                  <option value="numerical_decimal">Numerical (Decimal)</option>
                  <option value="true_false">True / False</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5">Topic / Chapter</label>
                <input 
                  type="text" 
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="e.g. Kinematics"
                  className="w-full bg-black border border-white/[0.12] px-3.5 py-2.5 min-h-[44px] rounded-xl text-white placeholder-slate-500 text-sm font-medium focus:outline-none focus:border-emerald-400"
                />
              </div>
            </div>

            {/* Question Text */}
            <div className="border-b border-white/[0.1] pb-3">
              <span className="text-[10px] font-bold tracking-[0.16em] uppercase text-slate-500">02 / Prompt and source material</span>
              <p className="text-xs text-slate-400 mt-1">Write the prompt and optionally attach its supporting image.</p>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5">Question Text</label>
              <textarea 
                required
                rows="4"
                value={questionText}
                onChange={(e) => setQuestionText(e.target.value)}
                className="w-full bg-black border border-white/[0.12] p-3.5 rounded-xl text-white placeholder-slate-500 text-sm font-medium focus:outline-none focus:border-emerald-400"
                placeholder="Enter the question text here..."
              ></textarea>
            </div>

            {/* Image Upload - Drag & Drop or File Upload */}
            <div 
              onDrop={handleDrop}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onPaste={handlePaste}
              className={`border-2 border-dashed rounded-2xl p-5 text-center transition-all ${
                isDragging 
                  ? 'border-emerald-400 bg-emerald-500/10' 
                  : 'border-white/[0.15] bg-black hover:border-white/30'
              }`}
            >
              <div className="flex flex-col items-center justify-center space-y-2">
                <div className="w-10 h-10 rounded-full bg-white/[0.06] border border-white/[0.1] text-emerald-400 flex items-center justify-center font-bold text-sm">
                  IMG
                </div>
                <div className="text-sm font-semibold text-white">
                  Drag & Drop question image here, or{' '}
                  <label className="text-emerald-400 hover:underline cursor-pointer">
                    Browse from computer
                    <input 
                      type="file" 
                      accept="image/*"
                      ref={fileInputRef}
                      onChange={handleImageChange}
                      className="hidden"
                    />
                  </label>
                </div>
                <p className="text-xs text-slate-400 font-medium">
                  Supports PNG, JPG, WEBP (Max 2MB). You can also paste directly with <kbd className="px-1.5 py-0.5 bg-white/[0.08] text-white rounded text-[10px] font-mono border border-white/10">Ctrl+V</kbd>.
                </p>
              </div>

              {imagePreview && (
                <div className="mt-4 p-2 bg-white rounded-xl border border-white/20 inline-block relative">
                  <img src={imagePreview} alt="Preview" className="max-h-40 rounded object-contain mx-auto" />
                  <button 
                    type="button" 
                    onClick={() => { setImagePreview(''); setImageFile(null); if (fileInputRef.current) fileInputRef.current.value=''; }} 
                    className="absolute -top-2 -right-2 bg-red-600 text-white rounded-full w-6 h-6 flex items-center justify-center text-xs font-black shadow hover:bg-red-700 cursor-pointer"
                    title="Remove image"
                  >
                    ✕
                  </button>
                </div>
              )}
            </div>

            {/* Dynamic Inputs based on Type */}
            <div className="bg-black/25 p-4 sm:p-5 border-y border-white/[0.12]">
              <h3 className="text-xs font-bold text-emerald-300 mb-3 uppercase tracking-wider">
                {questionType === 'subjective' ? 'Subjective Question Configuration' : 'Options & Answer Key'}
              </h3>

              {questionType === 'subjective' && (
                <div className="space-y-4 bg-[#090D16] p-4 rounded-xl border border-white/[0.08]">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/[0.08] pb-3">
                    <div>
                      <span className="text-xs font-bold uppercase tracking-wider text-white">Unified Answering Mode</span>
                      <p className="text-xs text-slate-400 mt-0.5">Students can type explanations AND upload handwritten calculations, derivations, and diagrams.</p>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">
                      Max Handwritten Image Uploads Allowed per Student (1 to 10)
                    </label>
                    <div className="flex items-center gap-3">
                      <input
                        type="number"
                        min="1"
                        max="10"
                        value={maxImages}
                        onChange={(e) => setMaxImages(Math.max(1, Math.min(10, parseInt(e.target.value, 10) || 1)))}
                        className="w-28 bg-black border border-white/[0.12] px-3 py-2 min-h-[44px] rounded-xl text-sm font-bold text-white focus:outline-none focus:border-emerald-400"
                      />
                      <span className="text-xs text-slate-400">pages / photos (Default: 5)</span>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-300 mb-1.5">
                      Model Answer / Evaluation Rubric (Optional)
                    </label>
                    <textarea
                      rows="3"
                      value={modelAnswer}
                      onChange={(e) => setModelAnswer(e.target.value)}
                      placeholder="Enter ideal derivation steps, formula rubric, or grading criteria for evaluators..."
                      className="w-full bg-black border border-white/[0.12] p-3 rounded-xl text-sm text-white placeholder-slate-500 font-medium focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                </div>
              )}
              
              {(questionType === 'mcq_single' || questionType === 'mcq_multiple') && (
                <div className="space-y-3">
                  <p className="text-xs text-slate-400 font-medium mb-1">
                    Select the radio button or checkbox next to the correct answer:
                  </p>
                  {options.map((opt, i) => (
                    <div key={i} className="flex items-center space-x-3 bg-[#090D16] p-3 rounded-xl border border-white/[0.08]">
                      <input 
                        type={questionType === 'mcq_single' ? 'radio' : 'checkbox'}
                        name="correct_ans"
                        checked={correctAnswers.includes(opt) && opt !== ''}
                        onChange={(e) => {
                          if (!opt) {
                            toast.warning("Fill the option text first!");
                            return;
                          }
                          if (questionType === 'mcq_single') {
                            setCorrectAnswers([opt]);
                          } else {
                            if (e.target.checked) setCorrectAnswers([...correctAnswers, opt]);
                            else setCorrectAnswers(correctAnswers.filter(a => a !== opt));
                          }
                        }}
                        className="w-5 h-5 accent-emerald-500 cursor-pointer shrink-0"
                      />
                      <input 
                        type="text"
                        value={opt}
                        onChange={(e) => {
                          const newOpts = [...options];
                          newOpts[i] = e.target.value;
                          setOptions(newOpts);
                          if (correctAnswers.includes(opt)) {
                            setCorrectAnswers(correctAnswers.map(a => a === opt ? e.target.value : a));
                          }
                        }}
                        placeholder={`Option ${i + 1} Text`}
                        className="flex-1 bg-black border border-white/[0.12] px-3 py-2 min-h-[44px] rounded-xl text-white placeholder-slate-500 text-sm font-semibold focus:outline-none focus:border-emerald-400"
                      />
                    </div>
                  ))}
                  <button 
                    type="button" 
                    onClick={() => setOptions([...options, `Option ${options.length + 1}`])}
                    className="text-xs text-emerald-400 font-bold hover:underline cursor-pointer min-h-[36px] inline-flex items-center"
                  >
                    + Add Another Option
                  </button>
                </div>
              )}

              {questionType.includes('numerical') && (
                <div className="bg-[#090D16] p-4 rounded-xl border border-white/[0.08] space-y-2.5">
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider">
                    Correct Numerical Answer Value / Range *
                  </label>
                  <input 
                    type="text"
                    value={numericalAnswer}
                    onChange={(e) => setNumericalAnswer(e.target.value)}
                    className="w-full max-w-md bg-black border border-white/[0.15] px-3.5 py-2.5 min-h-[44px] rounded-xl text-white placeholder-slate-500 font-black text-base focus:border-emerald-400 outline-none"
                    placeholder="e.g. 25, 9.80-9.82, or -2.50 to -2.40"
                  />
                  {numericalAnswer !== '' && (
                    <div className="text-xs font-bold text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-3 py-1 rounded-full inline-block">
                      Key Set: <span className="font-mono font-black">{numericalAnswer}</span>
                    </div>
                  )}
                  <p className="text-[11px] text-slate-400 font-medium">
                    Enter a single number (e.g. <strong className="text-white">25</strong>) or an acceptable numerical tolerance range (e.g. <strong className="text-white">9.80-9.82</strong> or <strong className="text-white">-2.50 to -2.40</strong>).
                  </p>
                </div>
              )}

              {questionType === 'true_false' && (
                <div className="flex space-x-6 bg-[#090D16] p-4 rounded-xl border border-white/[0.08]">
                  {['True', 'False'].map(val => (
                    <label key={val} className="flex items-center space-x-2.5 font-bold text-white cursor-pointer min-h-[44px]">
                      <input 
                        type="radio" 
                        name="tf_ans" 
                        checked={correctAnswers.includes(val)}
                        onChange={() => setCorrectAnswers([val])}
                        className="w-5 h-5 accent-emerald-500"
                      />
                      <span>{val}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* Flexible Marking Rules Config */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-white/[0.08] pt-4">
              <div>
                <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5">Scoring Policy</label>
                <select 
                  value={scoringPolicy} 
                  onChange={(e) => setScoringPolicy(e.target.value)} 
                  className="w-full bg-black border border-white/[0.12] rounded-xl px-3 py-2.5 min-h-[44px] text-sm text-white font-medium focus:outline-none focus:border-emerald-400"
                >
                  <option value="exact_match">Exact Match</option>
                  {(questionType === 'mcq_multiple' || questionType === 'subjective') && <option value="partial_positive">Partial (Positive Only)</option>}
                  {(questionType === 'mcq_multiple' || questionType === 'subjective') && <option value="partial_negative">Partial (+ Negative)</option>}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5">+ Marks</label>
                <input 
                  type="number" 
                  value={positiveMarks} 
                  onChange={(e) => setPositiveMarks(e.target.value)} 
                  className="w-full bg-black border border-white/[0.12] rounded-xl px-3 py-2.5 min-h-[44px] text-sm text-white font-bold focus:outline-none focus:border-emerald-400" 
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider mb-1.5">- Marks</label>
                <input 
                  type="number" 
                  value={negativeMarks} 
                  onChange={(e) => setNegativeMarks(e.target.value)} 
                  className="w-full bg-black border border-white/[0.12] rounded-xl px-3 py-2.5 min-h-[44px] text-sm text-white font-bold focus:outline-none focus:border-emerald-400" 
                />
              </div>
            </div>

            <button type="submit" disabled={saving} className="w-full bg-white hover:bg-neutral-200 text-black py-3.5 min-h-[48px] font-bold rounded-full transition disabled:opacity-50 cursor-pointer text-sm">
              {saving ? 'Saving & Uploading...' : editingQuestion ? 'Update Question' : 'Add Question to Exam'}
            </button>
          </form>
        </section>

        {/* Right Col: Question List */}
        <aside aria-label="Saved exam questions" className="w-full border-t lg:border-t-0 lg:border-l border-white/[0.12] lg:pl-6 pt-4 lg:pt-0 lg:h-[calc(100vh-140px)] lg:overflow-y-auto pr-1 custom-scrollbar">
          <div className="flex items-end justify-between gap-3 mb-2 pb-4 border-b border-white/[0.12]">
            <div>
              <span className="aegis-kicker">Assessment / question index</span>
              <h2 className="text-lg font-semibold text-white mt-1">Saved questions</h2>
            </div>
            <span className="text-2xl font-semibold text-white tabular-nums">{questions.length}</span>
          </div>
          <div className="space-y-0">
          {questions.length === 0 ? (
            <div className="py-10 text-slate-400 border-b border-dashed border-white/[0.14] text-sm">
              No questions added yet. Start by using the form.
            </div>
          ) : (
            questions.map((q, index) => (
              <article key={q.id} className={`py-4 border-b relative group transition-colors ${editingQuestion?.id === q.id ? 'border-emerald-400/50 bg-emerald-500/[0.04]' : 'border-white/[0.1] hover:bg-white/[0.025]'}`}>
                
                <div className="flex justify-between items-start mb-2.5">
                  <span className="bg-white/[0.08] text-white text-xs font-bold px-2.5 py-1 rounded-full border border-white/10">Q.{index + 1}</span>
                  <div className="flex space-x-2">
                    <button onClick={() => startEditQuestion(q)} className="text-cyan-300 hover:text-white bg-cyan-500/15 border border-cyan-500/25 px-3 py-1 rounded-full text-xs font-bold cursor-pointer">Edit</button>
                    <button onClick={() => handleDeleteQuestion(q.id, q.image_public_id)} className="text-red-300 hover:text-white bg-red-500/15 border border-red-500/25 px-3 py-1 rounded-full text-xs font-bold cursor-pointer">Delete</button>
                  </div>
                </div>

                <div className="text-sm font-semibold text-slate-100 mb-3 whitespace-normal line-clamp-3">
                  {q.question_text}
                </div>
                
                {q.image_url && (
                  <div className="mb-3">
                    <span className="text-[11px] text-cyan-400 font-bold block mb-1">Image Attached</span>
                    <div className="max-w-xs border border-white/10 rounded-xl p-1.5 bg-white flex items-center justify-center">
                      <img src={q.image_url} alt="Question Graphic" className="max-h-24 object-contain" />
                    </div>
                  </div>
                )}
                
                <div className="bg-black/50 p-2.5 text-xs border-y border-white/[0.1] flex flex-wrap justify-between items-center gap-2">
                  <span className="font-semibold text-slate-400 truncate">Key: <span className="text-emerald-400">{formatCorrectAnswerString(q.correct_answer, q.question_type)}</span></span>
                  <span className="font-mono font-bold text-slate-300 shrink-0">[+{q.positive_marks} / -{q.negative_marks}]</span>
                </div>
              </article>
            ))
          )}
          </div>
        </aside>

      </div>

      {isPrintPreviewOpen && (
        <div className="fixed inset-0 bg-black/85 backdrop-blur-md z-50 overflow-y-auto p-4 md:p-8 print-preview-modal-wrapper">
          {/* Controls Header */}
          <div className="max-w-4xl mx-auto bg-[#090D16] text-white rounded-t-2xl border border-white/[0.1] p-4 sticky top-0 flex flex-wrap justify-between items-center gap-4 z-10 no-print">
            <div className="flex items-center gap-3">
              <h2 className="text-base font-bold text-white">Print Preview</h2>
              <span className="text-[11px] bg-white/[0.08] text-slate-300 px-2.5 py-1 rounded-full font-bold uppercase">A4 Format</span>
            </div>
            <div className="flex items-center gap-4 flex-wrap">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-300 cursor-pointer">
                <input 
                  type="checkbox" 
                  checked={showAnswerKey} 
                  onChange={(e) => setShowAnswerKey(e.target.checked)}
                  className="rounded accent-emerald-500 w-4 h-4 cursor-pointer"
                />
                Show Answer Key
              </label>
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-300 cursor-pointer">
                <input 
                  type="checkbox" 
                  checked={showMarks} 
                  onChange={(e) => setShowMarks(e.target.checked)}
                  className="rounded accent-emerald-500 w-4 h-4 cursor-pointer"
                />
                Show Marking Scheme
              </label>
              <button 
                type="button"
                onClick={() => window.print()} 
                className="bg-white hover:bg-neutral-200 text-black px-4 py-2 min-h-[40px] rounded-full font-bold text-xs uppercase transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                </svg>
                Print / Save PDF
              </button>
              <button 
                type="button"
                onClick={() => setIsPrintPreviewOpen(false)} 
                className="bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-white px-4 py-2 min-h-[40px] rounded-full font-bold text-xs uppercase transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>

          {/* Printable Page Layout */}
          <div id="print-area" className="max-w-4xl mx-auto bg-white shadow-2xl p-8 md:p-12 min-h-[29.7cm] border border-gray-200 print:shadow-none print:border-none print:p-0">
            
            {/* CSS Stylesheet Injector */}
            <style>{`
              @media print {
                body {
                  visibility: hidden;
                  background: white !important;
                  overflow: visible !important;
                  height: auto !important;
                }
                .print-preview-modal-wrapper {
                  position: static !important;
                  width: 100% !important;
                  height: auto !important;
                  background: white !important;
                  padding: 0 !important;
                  margin: 0 !important;
                  overflow: visible !important;
                  display: block !important;
                  inset: auto !important;
                }
                #print-area, #print-area * {
                  visibility: visible;
                }
                #print-area {
                  position: static !important;
                  width: 100% !important;
                  margin: 0 !important;
                  padding: 0 !important;
                  box-shadow: none !important;
                  border: none !important;
                  background: white !important;
                  overflow: visible !important;
                  height: auto !important;
                }
                .no-print {
                  display: none !important;
                }
              }
              .print-no-break {
                page-break-inside: avoid !important;
                break-inside: avoid !important;
              }
            `}</style>

             {/* Header Banner - HRTA style */}
            <div className="border-b-2 border-black pb-4 mb-6 flex justify-center items-center">
              <div className="text-center flex-1 px-4">
                <h2 className="text-[#005fa7] text-2xl font-black uppercase tracking-wide">HRTA AEGIS</h2>
                <p className="text-gray-700 font-bold text-xs mt-0.5 uppercase tracking-wider">Excellence in Assessment</p>
                <div className="text-sm font-bold text-gray-800 mt-2.5 uppercase tracking-wide">
                  {exam?.title} — Question Paper
                </div>
                <div className="flex justify-center items-center gap-4 text-xs font-bold text-gray-500 mt-1">
                  <span>Subject: {exam?.subject}</span>
                  <span>•</span>
                  <span>Duration: {exam?.duration_minutes} Mins</span>
                  <span>•</span>
                  <span>Total Questions: {questions.length}</span>
                </div>
              </div>
            </div>

            {/* General Instructions */}
            <div className="border border-gray-300 p-3 rounded mb-6 text-xs text-gray-750 bg-gray-50 print:bg-white print:border-black">
              <h3 className="font-bold uppercase mb-1 text-gray-800">General Instructions:</h3>
              <ol className="list-decimal list-inside space-y-0.5 font-semibold">
                <li>This question paper contains {questions.length} questions.</li>
                <li>All questions are compulsory.</li>
                <li>Read each question carefully before attempting.</li>
              </ol>
            </div>

            {/* Questions List */}
            <div className="space-y-6">
              {questions.map((q, idx) => {
                const isNumerical = q.question_type === 'numerical_integer' || q.question_type === 'numerical_decimal';
                const isTrueFalse = q.question_type === 'true_false';
                
                return (
                  <div key={q.id} className="print-no-break border-b border-gray-200 pb-4 last:border-b-0">
                    <div className="flex justify-between items-start mb-2">
                      <span className="font-bold text-sm text-gray-900 mr-2">Q.{idx + 1}</span>
                      {showMarks && (
                        <span className="text-[10px] font-bold text-gray-500 bg-gray-150 px-2 py-0.5 rounded print:bg-transparent print:border print:border-gray-300">
                          Marks: +{q.positive_marks} / -{q.negative_marks}
                        </span>
                      )}
                    </div>

                    {/* Question Text */}
                    <div className="text-sm font-semibold text-gray-800 mb-3 leading-relaxed whitespace-pre-wrap">
                      {q.question_text}
                    </div>

                    {/* Question Image */}
                    {q.image_url && (
                      <div className="mb-4 max-w-md">
                        <img 
                          src={q.image_url} 
                          alt={`Question ${idx + 1} graphic`} 
                          className="max-h-64 object-contain rounded border p-1 bg-white"
                        />
                      </div>
                    )}

                    {/* Options Section */}
                    {!isNumerical && q.options && q.options.length > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
                        {q.options.map((opt, oIdx) => {
                          const parsed = parseOption(opt);
                          return (
                            <div key={oIdx} className="flex items-start gap-2 p-1.5 border border-transparent">
                              <span className="font-bold text-sm text-gray-700">({String.fromCharCode(65 + oIdx)})</span>
                              <div className="flex-1">
                                {parsed.text && (
                                  <span className="text-sm text-gray-800 font-semibold">{parsed.text}</span>
                                )}
                                {parsed.image_url && (
                                  <div className="mt-1.5">
                                    <img 
                                      src={parsed.image_url} 
                                      alt={`Option ${String.fromCharCode(65 + oIdx)} graphic`} 
                                      className="max-h-32 object-contain rounded border p-1 bg-white"
                                    />
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* True/False option rendering */}
                    {isTrueFalse && (
                      <div className="flex gap-6 mb-3 font-semibold text-sm">
                        <div>(A) True</div>
                        <div>(B) False</div>
                      </div>
                    )}

                    {/* Numerical line rendering */}
                    {isNumerical && (
                      <div className="mb-3">
                        <span className="text-xs font-bold text-gray-400 uppercase">Answer Box:</span>
                        <div className="w-48 h-8 border border-dashed border-gray-400 mt-1 rounded bg-white"></div>
                      </div>
                    )}

                    {/* Answer Key */}
                    {showAnswerKey && (
                      <div className="mt-2 bg-green-50 border border-green-200 p-2 rounded text-xs text-green-800 font-bold flex items-center gap-1.5 print:bg-transparent print:border-green-300">
                        <svg className="w-4 h-4 text-green-600 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        <span>Correct Answer: {getCorrectAnswerLabel(q)}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

    </div>
  );
};

export default ExamQuestions;
