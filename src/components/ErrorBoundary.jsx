import React from 'react';
import { AlertTriangle, RefreshCw, Home } from 'lucide-react';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    this.setState({ errorInfo });
    console.error("[ErrorBoundary Caught Error]:", error, errorInfo);

    try {
      const API_BASE_URL = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));
      let studentId = 'N/A';
      let studentName = 'Candidate';
      try {
        studentId = sessionStorage.getItem('userId') || sessionStorage.getItem('examStudentId') || 'N/A';
        studentName = sessionStorage.getItem('userName') || sessionStorage.getItem('userEmail') || 'Candidate';
      } catch (_) {}
      
      const payload = {
        error: error?.message || String(error),
        errorInfo: errorInfo?.componentStack || String(errorInfo),
        studentId,
        studentName,
        url: window.location.href,
        userAgent: navigator.userAgent
      };

      fetch(`${API_BASE_URL}/api/system/report-error`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-HRTA-CSRF': '1'
        },
        body: JSON.stringify(payload)
      }).catch(e => console.warn("Failed to dispatch error report:", e));
    } catch (_) {}
  }

  handleReload = () => {
    window.location.reload();
  };

  handleAutoRecover = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
    const match = window.location.pathname.match(/^\/student\/exam\/([A-Za-z0-9_-]+)/);
    if (match && match[1]) {
      window.location.href = `/student/exam/${encodeURIComponent(match[1])}/login`;
    } else {
      window.location.reload();
    }
  };

  handleGoHome = () => {
    window.location.href = '/';
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6 relative overflow-hidden">
          {/* Background Glow */}
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[500px] h-[500px] bg-cyan-500/10 blur-[140px] rounded-full pointer-events-none" />

          <div className="max-w-md w-full bg-slate-900/90 border border-slate-800 backdrop-blur-xl rounded-2xl p-8 shadow-2xl relative z-10 text-center space-y-6">
            <div className="w-16 h-16 bg-red-500/10 border border-red-500/30 rounded-2xl flex items-center justify-center mx-auto text-red-400 animate-pulse">
              <AlertTriangle className="w-8 h-8" />
            </div>

            <div className="space-y-2">
              <h2 className="text-2xl font-bold tracking-tight text-white">
                Something Went Wrong
              </h2>
              <p className="text-slate-400 text-sm leading-relaxed">
                An unexpected error occurred while rendering this interface. Our portal security shield has contained the issue.
              </p>
            </div>

            {this.state.error?.message && (
              <div className="bg-slate-950/80 border border-slate-800/80 rounded-xl p-3 text-left">
                <p className="text-xs font-mono text-slate-400 truncate">
                  <span className="text-red-400 font-semibold">Error:</span> {this.state.error.message}
                </p>
              </div>
            )}

            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                onClick={this.handleReload}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-sm transition-all duration-200 shadow-lg shadow-cyan-500/20 active:scale-95"
              >
                <RefreshCw className="w-4 h-4" />
                Reload Portal
              </button>

              <button
                onClick={this.handleGoHome}
                className="inline-flex items-center justify-center p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-all duration-200 active:scale-95"
                title="Go to Landing Page"
              >
                <Home className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
