import { useState, useEffect, useRef } from 'react'
import { apiClient } from '@/lib/api'
import { toast } from 'sonner'
import { Plus, Trash2, Clock, Flame, Timer, Share2, Send, CheckCircle2, ChevronRight } from 'lucide-react'

// --- Animated Cosmic Particle Wave Background Component ---
const CosmicBackground = () => {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let animationFrameId;

    const resizeCanvas = () => {
      if (canvas.parentElement) {
        canvas.width = canvas.parentElement.offsetWidth;
        canvas.height = canvas.parentElement.offsetHeight;
      }
    };
    
    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    let time = 0;

    const animate = () => {
      if (!canvas) return;
      
      // Dynamic height adjustment to handle layout expansions/collapses
      if (canvas.parentElement && (canvas.width !== canvas.parentElement.offsetWidth || canvas.height !== canvas.parentElement.offsetHeight)) {
        resizeCanvas();
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      
      const numRings = 5;
      time += 0.012; // Controls speed of orbit rotation and breathe rate
      
      const cx = canvas.width / 2;
      const cy = canvas.height / 2;
      const minSize = Math.min(canvas.width, canvas.height);

      for (let r = 0; r < numRings; r++) {
        // Base horizontal and vertical radii for squashed 3D perspective ellipses
        const rx_base = (r + 1) * (minSize / (numRings + 1.2)) * 0.72;
        const ry_base = rx_base * 0.38;
        
        // Pulsing scale factor to make orbits expand/contract sequentially
        // "every second coming closer then reattain elliptical then comes near..."
        const pulse = 1.0 + Math.sin(time * 2.2 - r * 0.95) * 0.38;
        const rx = rx_base * pulse;
        const ry = ry_base * pulse;
        
        // Tilt the ellipses relative to one another to create a beautiful orbital look
        const tilt = -0.28 + r * 0.12 + Math.sin(time * 0.1) * 0.06;

        // 1. Draw faint, elegant orbital path outline
        ctx.beginPath();
        ctx.lineWidth = 0.85;
        const ringHue = (time * 16 + r * 55) % 360;
        ctx.strokeStyle = `hsla(${ringHue}, 75%, 60%, 0.055)`;
        
        for (let angle = 0; angle <= Math.PI * 2 + 0.1; angle += 0.08) {
          const x_local = rx * Math.cos(angle);
          const y_local = ry * Math.sin(angle);
          // Apply 2D rotation matrix for the ellipse tilt
          const x = cx + x_local * Math.cos(tilt) - y_local * Math.sin(tilt);
          const y = cy + x_local * Math.sin(tilt) + y_local * Math.cos(tilt);
          
          if (angle === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        // 2. Draw color-shifting particles orbiting along the ellipse path
        const numParticles = 12 + r * 5;
        for (let p = 0; p < numParticles; p++) {
          // Inner particles revolve faster (Keplerian orbits)
          const speedFactor = 0.32 + (numRings - r) * 0.09;
          const angle = (p / numParticles) * Math.PI * 2 + time * speedFactor;
          
          const x_local = rx * Math.cos(angle);
          const y_local = ry * Math.sin(angle);
          const x = cx + x_local * Math.cos(tilt) - y_local * Math.sin(tilt);
          const y = cy + x_local * Math.sin(tilt) + y_local * Math.cos(tilt);

          // Clip drawing outside visible canvas dimensions
          if (x < -10 || x > canvas.width + 10 || y < -10 || y > canvas.height + 10) {
            continue;
          }

          // Generate hue shifts sequentially wrapping around the ellipse ring
          const hue = (time * 18 + (p / numParticles) * 360 + r * 60) % 360;
          const size = 1.1 + r * 0.38; // Outer ring particles are larger for camera depth
          const opacity = 0.45 + r * 0.12;

          // Outer atmospheric glow
          ctx.beginPath();
          ctx.arc(x, y, size * 2.8, 0, Math.PI * 2);
          ctx.fillStyle = `hsla(${hue}, 85%, 60%, ${opacity * 0.22})`;
          ctx.fill();

          // Inner bright nucleus core
          ctx.beginPath();
          ctx.arc(x, y, size, 0, Math.PI * 2);
          ctx.fillStyle = `hsla(${hue}, 95%, 75%, ${opacity})`;
          ctx.fill();
        }
      }

      animationFrameId = requestAnimationFrame(animate);
    };

    animate();

    return () => {
      window.removeEventListener('resize', resizeCanvas);
      cancelAnimationFrame(animationFrameId);
    };
  }, []);

  return (
    <canvas 
      ref={canvasRef} 
      className="absolute inset-0 w-full h-full pointer-events-none z-0 rounded-lg opacity-90"
    />
  );
};

export default function StudentTasks() {
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0])
  const [tasks, setTasks] = useState([])
  const [loading, setLoading] = useState(true)
  const [showAddModal, setShowAddModal] = useState(false)
  const [studentInfo, setStudentInfo] = useState(null)
  
  // Pomodoro & Streak States
  const [pomodoroTime, setPomodoroTime] = useState(25 * 60)
  const [pomodoroRunning, setPomodoroRunning] = useState(false)
  const [studyStreak, setStudyStreak] = useState(0)
  
  // New Task Form
  const [newTask, setNewTask] = useState({
    title: '',
    subject: 'Physics',
    completion_percentage: 0,
    estimated_minutes: 30
  })

  // Sharing Form
  const [isShared, setIsShared] = useState(false)
  const [shareType, setShareType] = useState('all') 
  const [receiverAppId, setReceiverAppId] = useState('')
  const [shareId, setShareId] = useState(null)

  const studentId = sessionStorage.getItem('userId')

  useEffect(() => {
    if (studentId) {
      loadStudentInfo()
      loadStudyStreak()
    }
  }, [studentId])

  useEffect(() => {
    if (studentId && selectedDate) {
      loadTasks()
      loadShareStatus()
    }
  }, [selectedDate, studentId])

  useEffect(() => {
    let interval
    if (pomodoroRunning && pomodoroTime > 0) {
      interval = setInterval(() => {
        setPomodoroTime(prev => prev - 1)
      }, 1000)
    } else if (pomodoroTime === 0) {
      setPomodoroRunning(false)
      toast.success("Time's up! Take a break.")
    }
    return () => clearInterval(interval)
  }, [pomodoroRunning, pomodoroTime])

  const loadStudentInfo = async () => {
    try {
      const res = await apiClient('/api/student/profile');
      if (res.ok) {
        const data = await res.json();
        if (data) setStudentInfo(data);
      }
    } catch (e) {}
  };

  const loadStudyStreak = async () => {
    try {
      const res = await apiClient('/api/student/profile');
      if (res.ok) {
        const data = await res.json();
        setStudyStreak(data?.study_streak || 0);
      }
    } catch (e) {}
  };

  const loadTasks = async () => {
    setLoading(true);
    try {
      const res = await apiClient(`/api/student/tasks?status=daily_task&due_date=${selectedDate}`);
      if (res.ok) {
        const data = await res.json();
        setTasks(data.tasks || []);
      }
    } catch (err) {
      console.error("Failed to load tasks:", err);
    } finally {
      setLoading(false);
    }
  };

  const loadShareStatus = async () => {
    try {
      const res = await apiClient(`/api/student/tasks?status=task_share&due_date=${selectedDate}`);
      if (res.ok) {
        const data = await res.json();
        const shareTask = (data.tasks || [])[0];
        if (shareTask) {
          setIsShared(true);
          try {
            const parsed = JSON.parse(shareTask.title);
            setShareType(parsed.share_type || 'all');
            setReceiverAppId(parsed.receiver_app_id || '');
          } catch (_) {}
          setShareId(shareTask.id);
        } else {
          setIsShared(false);
          setShareId(null);
          setReceiverAppId('');
        }
      }
    } catch (err) {
      console.error("Failed to load share status:", err);
    }
  };

  const autoUpdateShare = async (currentTasks) => {
    if (!isShared && !shareId) return;

    try {
      const res = await apiClient(`/api/student/tasks?status=task_share&due_date=${selectedDate}`);
      if (!res.ok) return;
      const data = await res.json();
      const existingShare = (data.tasks || [])[0];

      if (existingShare) {
        let parsed = {};
        try { parsed = JSON.parse(existingShare.title); } catch (_) {}
        parsed.tasks = currentTasks.map(t => {
          let payload = {};
          try { payload = JSON.parse(t.title); } catch (_) {}
          return {
            title: payload.title || t.title,
            subject: payload.subject,
            pct: payload.completion_percentage
          };
        });

        await apiClient(`/api/student/tasks/${existingShare.id}`, {
          method: 'PUT',
          body: JSON.stringify({ title: JSON.stringify(parsed) })
        });
      }
    } catch (e) {}
  };

  const addTask = async () => {
    if (!newTask.title.trim()) {
      toast.error('Please enter task title');
      return;
    }

    const payload = {
      title: newTask.title.trim(),
      subject: newTask.subject,
      completion_percentage: newTask.completion_percentage
    };

    try {
      const res = await apiClient('/api/student/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: JSON.stringify(payload),
          status: 'daily_task',
          priority: 'medium',
          due_date: selectedDate,
          estimated_minutes: newTask.estimated_minutes
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        toast.error(data.error || 'Failed to add task');
      } else {
        toast.success('Task added successfully');
        setShowAddModal(false);
        setNewTask({ title: '', subject: 'Physics', completion_percentage: 0, estimated_minutes: 30 });

        const updatedTasks = [...tasks, data.task];
        setTasks(updatedTasks);
        autoUpdateShare(updatedTasks);
      }
    } catch (err) {
      toast.error(err.message || 'Failed to add task');
    }
  };

  const handleUpdatePercentage = async (taskId, newPercentage) => {
    const updated = tasks.map(t => {
      if (t.id === taskId) {
        let payload = {};
        try { payload = JSON.parse(t.title); } catch (_) {}
        payload.completion_percentage = newPercentage;
        return { ...t, title: JSON.stringify(payload) };
      }
      return t;
    });

    const targetTask = updated.find(t => t.id === taskId);
    try {
      const res = await apiClient(`/api/student/tasks/${taskId}`, {
        method: 'PUT',
        body: JSON.stringify({ title: targetTask.title })
      });

      if (res.ok) {
        setTasks(updated);
        autoUpdateShare(updated);
      } else {
        toast.error("Failed to update progress");
      }
    } catch (err) {
      toast.error("Failed to update progress");
    }
  };

  const deleteTask = async (taskId) => {
    try {
      const res = await apiClient(`/api/student/tasks/${taskId}`, {
        method: 'DELETE'
      });

      if (!res.ok) {
        toast.error("Failed to delete task");
      } else {
        toast.success('Task deleted');
        const updated = tasks.filter(t => t.id !== taskId);
        setTasks(updated);
        autoUpdateShare(updated);
      }
    } catch (err) {
      toast.error("Failed to delete task");
    }
  };

  const handleShareToggle = async () => {
    if (isShared && shareId) {
      try {
        const res = await apiClient(`/api/student/tasks/${shareId}`, {
          method: 'DELETE'
        });
        if (res.ok) {
          setIsShared(false);
          setShareId(null);
          toast.success("Task sheet unshared successfully");
        } else {
          toast.error("Failed to unshare task sheet");
        }
      } catch (err) {
        toast.error("Failed to unshare task sheet");
      }
    } else {
      if (shareType === 'specific' && !receiverAppId.trim()) {
        toast.error("Please enter a friend's Application ID");
        return;
      }

      const parsedTasks = tasks.map(t => {
        let payload = {};
        try { payload = JSON.parse(t.title); } catch (_) {}
        return {
          title: payload.title || t.title,
          subject: payload.subject,
          pct: payload.completion_percentage
        };
      });

      const sharePayload = {
        date: selectedDate,
        sender_id: studentId,
        sender_name: studentInfo?.full_name || 'Anonymous Student',
        sender_app_id: studentInfo?.application_id || 'HRTA000',
        share_type: shareType,
        receiver_app_id: shareType === 'specific' ? receiverAppId.toUpperCase().trim() : 'all',
        tasks: parsedTasks
      };

      try {
        const res = await apiClient('/api/student/tasks', {
          method: 'POST',
          body: JSON.stringify({
            title: JSON.stringify(sharePayload),
            status: 'task_share',
            priority: 'low',
            due_date: selectedDate
          })
        });

        const data = await res.json();
        if (!res.ok || !data.success) {
          toast.error("Failed to publish share: " + (data.error || 'Server error'));
        } else {
          setIsShared(true);
          setShareId(data.task?.id || data.id);
          toast.success(shareType === 'all' ? "Shared with all friends!" : `Shared with ${receiverAppId.toUpperCase()}`);
        }
      } catch (err) {
        toast.error("Failed to publish share: " + err.message);
      }
    }
  };

  const calculateOverallCompletion = () => {
    if (tasks.length === 0) return 0
    const total = tasks.reduce((sum, t) => {
      try {
        const payload = JSON.parse(t.title)
        return sum + (payload.completion_percentage || 0)
      } catch (e) {
        return sum
      }
    }, 0)
    return Math.round(total / tasks.length)
  }

  const overallCompletion = calculateOverallCompletion()

  const subjectColors = {
    Physics: 'border-blue-500/20 bg-blue-500/5 text-blue-400',
    Chemistry: 'border-orange-500/20 bg-orange-500/5 text-orange-400',
    Maths: 'border-emerald-500/20 bg-emerald-500/5 text-emerald-400',
    Other: 'border-purple-500/20 bg-purple-500/5 text-purple-400'
  }

  const overallColor = (pct) => {
    if (pct >= 80) return 'text-emerald-400'
    if (pct >= 50) return 'text-yellow-400'
    return 'text-red-400'
  }



  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-10">
      
      {/* Header controls */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-emerald-400">Daily Preparation Log</p>
          <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight mt-0.5">Daily Tasks &amp; Subject Progress</h1>
          <p className="text-sm text-[#94A3B8] mt-0.5">Log, manage, and share your subject-wise tasks daily</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="flex-1 md:flex-initial min-h-[44px] px-4 py-2 rounded-full bg-[#090D16] text-white border border-white/[0.12] focus:outline-none focus:border-emerald-400/60 text-sm font-medium"
          />
          <button
            onClick={() => setShowAddModal(true)}
            className="min-h-[44px] flex items-center justify-center gap-2 px-5 py-2 rounded-full bg-white text-black hover:bg-neutral-200 text-sm font-semibold transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Add Task
          </button>
        </div>
      </div>

      {/* Top dashboard metrics */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Streak details */}
        <div className="bg-[#090D16] border border-white/[0.08] rounded-2xl p-5 flex items-center justify-between text-white">
          <div>
            <p className="text-[11px] text-[#94A3B8] font-semibold uppercase tracking-wider">Your Streak</p>
            <p className="text-3xl font-bold mt-1 text-white">{studyStreak} Days</p>
          </div>
          <div className="w-12 h-12 rounded-2xl bg-amber-500/10 flex items-center justify-center border border-amber-500/25">
            <Flame className="w-6 h-6 text-amber-400" />
          </div>
        </div>

        {/* Pomodoro timer */}
        <div className="bg-[#090D16] border border-white/[0.08] rounded-2xl p-5 flex items-center justify-between text-white">
          <div>
            <p className="text-[11px] text-[#94A3B8] font-semibold uppercase tracking-wider">Pomodoro Timer</p>
            <p className="text-3xl font-bold font-mono mt-1 text-white">{Math.floor(pomodoroTime / 60)}:{(pomodoroTime % 60).toString().padStart(2, '0')}</p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => setPomodoroRunning(!pomodoroRunning)}
              className="min-h-[40px] px-4 py-1.5 rounded-full bg-white hover:bg-neutral-200 text-black text-xs font-semibold transition-colors cursor-pointer"
            >
              {pomodoroRunning ? 'Pause' : 'Start'}
            </button>
            <button
              onClick={() => { setPomodoroTime(25 * 60); setPomodoroRunning(false) }}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full border border-white/15 bg-white/[0.05] hover:bg-white/[0.1] text-white transition-colors cursor-pointer"
              title="Reset timer"
            >
              <Timer className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Day completion rate */}
        <div className="bg-[#090D16] border border-white/[0.08] rounded-2xl p-5 flex items-center justify-between text-white">
          <div>
            <p className="text-[11px] text-[#94A3B8] font-semibold uppercase tracking-wider">Daily Completion</p>
            <p className={`text-3xl font-bold mt-1 ${overallColor(overallCompletion)}`}>{overallCompletion}%</p>
          </div>
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 flex items-center justify-center border border-emerald-500/25">
            <CheckCircle2 className="w-6 h-6 text-emerald-400" />
          </div>
        </div>
      </div>

      {/* Task sharing controls */}
      <div className="bg-[#090D16] border border-white/[0.08] rounded-2xl p-5">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-white">
            <div className="w-10 h-10 rounded-xl bg-white/[0.05] border border-white/[0.08] flex items-center justify-center shrink-0">
              <Share2 className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h3 className="font-semibold text-sm text-white">Share today&apos;s task progress</h3>
              <p className="text-xs text-[#94A3B8] mt-0.5">Share your logged progress with peers to stay accountable.</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
            {!isShared && (
              <>
                <select
                  value={shareType}
                  onChange={(e) => setShareType(e.target.value)}
                  className="min-h-[44px] px-4 py-2 rounded-full bg-[#000000] text-white border border-white/[0.12] text-xs focus:outline-none focus:border-emerald-400/60 font-medium"
                >
                  <option value="all" className="bg-[#090D16]">Share with Everyone</option>
                  <option value="specific" className="bg-[#090D16]">Share with Specific Friend</option>
                </select>

                {shareType === 'specific' && (
                  <input
                    type="text"
                    placeholder="Friend's App ID"
                    value={receiverAppId}
                    onChange={(e) => setReceiverAppId(e.target.value)}
                    className="min-h-[44px] px-4 py-2 rounded-full bg-[#000000] text-white placeholder-[#64748B] border border-white/[0.12] text-xs focus:outline-none focus:border-emerald-400/60 w-full md:w-48 font-medium"
                  />
                )}
              </>
            )}

            <button
              onClick={handleShareToggle}
              className={`min-h-[44px] flex items-center justify-center gap-2 px-5 py-2 rounded-full text-xs font-semibold transition-colors w-full md:w-auto cursor-pointer ${
                isShared
                  ? 'bg-red-500/10 text-red-400 border border-red-500/30 hover:bg-red-500/20'
                  : 'bg-white text-black hover:bg-neutral-200'
              }`}
            >
              {isShared ? (
                <>Stop Sharing</>
              ) : (
                <>
                  <Send className="w-3.5 h-3.5" /> Share Now
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Task lists */}
      <div className="bg-[#090D16] border border-white/[0.08] rounded-2xl p-5 sm:p-6 space-y-4 text-white">
        <h2 className="font-bold text-lg text-white border-b border-white/[0.08] pb-3 tracking-tight">
          Logged Tasks ({tasks.length})
        </h2>

        {loading ? (
          <div className="text-center py-12 text-[#94A3B8] text-sm">Loading tasks...</div>
        ) : tasks.length === 0 ? (
          <div className="text-center py-12 border border-dashed border-white/[0.12] rounded-2xl bg-[#000000]">
            <Clock className="w-10 h-10 text-[#64748B] mx-auto mb-3" />
            <p className="text-sm text-[#94A3B8]">
              No tasks logged for {new Date(selectedDate).toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
            </p>
            <button
              onClick={() => setShowAddModal(true)}
              className="mt-4 min-h-[44px] px-5 py-2 rounded-full bg-white text-black hover:bg-neutral-200 text-xs font-semibold transition-colors cursor-pointer"
            >
              + Create first task
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {tasks.map(task => {
              let payload = { title: task.title || 'Untitled Task', subject: 'Other', completion_percentage: 0 };
              try {
                if (typeof task.title === 'string' && task.title.trim().startsWith('{')) {
                  payload = { ...payload, ...JSON.parse(task.title) };
                }
              } catch (_) {}
              return (
                <div
                  key={task.id}
                  className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-4 rounded-2xl border border-white/[0.08] bg-[#000000] hover:border-white/20 transition-colors"
                >
                  <div className="flex-1 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`text-[10px] font-semibold px-2.5 py-0.5 rounded-full border tracking-wider uppercase ${
                        payload.subject === 'Physics' ? 'text-cyan-300 border-cyan-500/30 bg-cyan-500/10' :
                        payload.subject === 'Chemistry' ? 'text-amber-300 border-amber-500/30 bg-amber-500/10' :
                        payload.subject === 'Maths' ? 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10' : 'text-neutral-300 border-white/15 bg-white/5'
                      }`}>
                        {payload.subject}
                      </span>
                      <p className="text-sm font-semibold text-white">{payload.title}</p>
                    </div>
                    {task.estimated_minutes && (
                      <p className="text-xs text-[#94A3B8]">
                        Est. Duration: {task.estimated_minutes} minutes
                      </p>
                    )}
                  </div>

                  {/* Percentage Progress slider */}
                  <div className="flex items-center gap-4 w-full md:w-auto">
                    <div className="flex-1 md:flex-initial flex items-center gap-3">
                      <input
                        type="range"
                        min="0"
                        max="100"
                        step="10"
                        value={payload.completion_percentage || 0}
                        onChange={(e) => handleUpdatePercentage(task.id, parseInt(e.target.value))}
                        className="w-full md:w-32 h-1.5 rounded-lg appearance-none cursor-pointer accent-emerald-400 bg-white/10"
                      />
                      <span className="text-xs font-bold font-mono w-10 text-right text-emerald-400">
                        {payload.completion_percentage || 0}%
                      </span>
                    </div>

                    <button
                      onClick={() => deleteTask(task.id)}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-red-500/10 text-red-400 border border-red-500/25 hover:bg-red-500/20 transition-colors ml-auto md:ml-0 cursor-pointer"
                      title="Delete task"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Add Task Modal */}
      {showAddModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md flex items-center justify-center z-50 p-4" onClick={() => setShowAddModal(false)}>
          <div className="rounded-3xl border border-white/[0.12] overflow-hidden w-full max-w-md shadow-2xl bg-[#090D16] p-6 space-y-5 text-white" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-bold border-b border-white/[0.08] pb-3 tracking-tight flex items-center gap-2">
              <Plus className="w-5 h-5 text-emerald-400" /> Add New Task
            </h2>
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#94A3B8] uppercase tracking-wider mb-1.5">Subject</label>
                <select
                  value={newTask.subject}
                  onChange={(e) => setNewTask({...newTask, subject: e.target.value})}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#000000] border border-white/[0.12] text-sm focus:outline-none focus:border-emerald-400/60 text-white"
                >
                  <option value="Physics" className="bg-[#090D16]">Physics</option>
                  <option value="Chemistry" className="bg-[#090D16]">Chemistry</option>
                  <option value="Maths" className="bg-[#090D16]">Mathematics</option>
                  <option value="Other" className="bg-[#090D16]">Other Subjects</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#94A3B8] uppercase tracking-wider mb-1.5">Task Description / Title</label>
                <input
                  type="text"
                  placeholder="Enter your study task..."
                  value={newTask.title}
                  onChange={(e) => setNewTask({...newTask, title: e.target.value})}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#000000] border border-white/[0.12] text-sm focus:outline-none focus:border-emerald-400/60 text-white placeholder-[#64748B]"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-[#94A3B8] uppercase tracking-wider mb-1.5">Initial Progress</label>
                  <select
                    value={newTask.completion_percentage}
                    onChange={(e) => setNewTask({...newTask, completion_percentage: parseInt(e.target.value)})}
                    className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#000000] border border-white/[0.12] text-sm focus:outline-none focus:border-emerald-400/60 text-white"
                  >
                    {[0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map(val => (
                      <option key={val} value={val} className="bg-[#090D16]">{val}%</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#94A3B8] uppercase tracking-wider mb-1.5">Est. Duration (mins)</label>
                  <input
                    type="number"
                    min="5"
                    max="480"
                    value={newTask.estimated_minutes}
                    onChange={(e) => setNewTask({...newTask, estimated_minutes: parseInt(e.target.value) || 30})}
                    className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#000000] border border-white/[0.12] text-sm focus:outline-none focus:border-emerald-400/60 text-white font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <button
                onClick={() => setShowAddModal(false)}
                className="flex-1 min-h-[44px] py-2.5 rounded-full bg-white/[0.06] border border-white/15 hover:bg-white/[0.12] text-sm font-semibold text-white transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={addTask}
                className="flex-1 min-h-[44px] py-2.5 rounded-full bg-white hover:bg-neutral-200 text-black text-sm font-semibold transition-colors cursor-pointer"
              >
                Add Task
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
