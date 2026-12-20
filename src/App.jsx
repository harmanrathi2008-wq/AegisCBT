import React, { useEffect, useLayoutEffect } from 'react'
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { Toaster } from 'sonner'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { apiClient, API_BASE_URL } from './lib/api'
import { generateDynamicCsrf } from './lib/authToken'
import { recordRouteTelemetry, getOrCreateTraceId } from './lib/universalTelemetry'
import { ConfirmDialogHost } from './components/ui/ConfirmDialog'
import AegisPageTurn from './components/AegisPageTurn'

function isFirstPartyApiRequest(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  if (rawUrl.startsWith('/api/') || rawUrl === '/api') return true;
  try {
    const parsed = new URL(rawUrl, window.location.origin);
    const apiOrigin = new URL(API_BASE_URL).origin;
    if (parsed.origin === apiOrigin) return true;
    if (parsed.origin === window.location.origin && parsed.pathname.startsWith('/api/')) return true;
    return false;
  } catch (_) {
    return false;
  }
}

// Global fetch interceptor for dynamic CSRF — scoped strictly to first-party API origins so third-party CORS (Cloudinary, LiveKit, Turnstile) is never disrupted
if (typeof window !== 'undefined' && typeof window.fetch === 'function' && !window.__HRTA_FETCH_PATCHED__) {
  const originalFetch = window.fetch.bind(window);
  const wrappedFetch = async function (resource, options) {
    try {
      const method = (options?.method || 'GET').toUpperCase();
      const url = typeof resource === 'string' ? resource : resource?.url || '';

      if (isFirstPartyApiRequest(url)) {
        options = options ? { ...options } : {};
        if (!options.credentials) {
          options.credentials = 'include';
        }

        if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) {
          if (!options.headers) {
            options.headers = {};
          } else if (options.headers instanceof Headers) {
            const plain = {};
            options.headers.forEach((v, k) => {
              plain[k] = v;
            });
            options.headers = plain;
          } else if (Array.isArray(options.headers)) {
            const plain = {};
            options.headers.forEach(([k, v]) => {
              plain[k] = v;
            });
            options.headers = plain;
          } else {
            options.headers = { ...options.headers };
          }

          const getHeader = (name) => {
            const keys = Object.keys(options.headers);
            const found = keys.find(k => k.toLowerCase() === name.toLowerCase());
            return found ? options.headers[found] : undefined;
          };

          const setHeader = (name, value) => {
            const keys = Object.keys(options.headers);
            const found = keys.find(k => k.toLowerCase() === name.toLowerCase());
            if (found) {
              options.headers[found] = value;
            } else {
              options.headers[name] = value;
            }
          };

          try {
            setHeader('X-HRTA-Trace-ID', getOrCreateTraceId());
            setHeader('X-HRTA-Route', window.location.pathname);
            setHeader('X-HRTA-Telemetry-Active', '1');
          } catch (_) {}

          let sessionSeed = sessionStorage.getItem('hrta_client_csrf');
          if (!sessionSeed) {
            sessionSeed = window.crypto?.randomUUID ? window.crypto.randomUUID() : (Date.now().toString(36) + Math.random().toString(36));
            sessionStorage.setItem('hrta_client_csrf', sessionSeed);
          }

          let token = '';
          const authHeader = getHeader('Authorization') || '';
          if (authHeader && authHeader.startsWith('Bearer ')) {
            token = authHeader.split(' ')[1];
          }
          if (!token) {
            token = sessionStorage.getItem('studentSessionToken') || sessionStorage.getItem('adminToken') || sessionStorage.getItem('sessionToken') || '';
          }
          if (!token) {
            token = sessionStorage.getItem('examStudentId') || sessionStorage.getItem('userId') || '';
          }

          const dynamicCSRF = await generateDynamicCsrf(token || sessionSeed);

          setHeader('X-CSRF-Token', dynamicCSRF);
          setHeader('X-HRTA-CSRF', '1');
          setHeader('X-HRTA-SecToken', dynamicCSRF);
        }
      }
    } catch (err) {
      console.warn("Fetch interceptor non-fatal warning:", err);
    }

    return originalFetch(resource, options);
  };

  try {
    const desc = Object.getOwnPropertyDescriptor(window, 'fetch');
    if (!desc || desc.writable) {
      window.fetch = wrappedFetch;
      window.__HRTA_FETCH_PATCHED__ = true;
    } else if (desc.configurable) {
      Object.defineProperty(window, 'fetch', {
        value: wrappedFetch,
        writable: true,
        configurable: true,
        enumerable: desc.enumerable ?? true
      });
      window.__HRTA_FETCH_PATCHED__ = true;
    }
  } catch (_) {
    // Host environment enforces a non-configurable getter-only window.fetch; apiClient attaches CSRF headers directly
  }
}

// Main Login Page (JEE Main Style)
import MainLogin from './pages/MainLogin'
import AccessDenied from './pages/AccessDenied'


// Admin Pages (Code-split for instant page load)
const AdminDashboard = React.lazy(() => import('./pages/admin/AdminDashboard'))
const ManageStudents = React.lazy(() => import('./pages/admin/ManageStudents'))
const ExamsList = React.lazy(() => import('./pages/admin/ExamsList'))
const CreateExam = React.lazy(() => import('./pages/admin/CreateExam'))
const EditExam = React.lazy(() => import('./pages/admin/EditExam'))
const ExamQuestions = React.lazy(() => import('./pages/admin/ExamQuestions'))
const VisualPaperStudio = React.lazy(() => import('./pages/admin/VisualPaperStudio'))
const ResultsManagement = React.lazy(() => import('./pages/admin/ResultsManagement'))
const ReviewSubmission = React.lazy(() => import('./pages/admin/ReviewSubmission'))
const AdminScorecard = React.lazy(() => import('./pages/admin/AdminScorecard'))
const ManageSupportTickets = React.lazy(() => import('./pages/admin/ManageSupportTickets'))
const SecurityCommandCenter = React.lazy(() => import('./pages/admin/SecurityCommandCenter'))
const ExecutiveAccess = React.lazy(() => import('./pages/admin/ExecutiveAccess'))

// Student Pages (Code-split for instant page load)
const StudentDashboard = React.lazy(() => import('./pages/student/StudentDashboard'))
const AIDoubtSolverPage = React.lazy(() => import('./pages/student/AIDoubtSolverPage'))
const StudentExams = React.lazy(() => import('./pages/student/StudentExams'))
const ExamInstructions = React.lazy(() => import('./pages/student/ExamInstructions'))
const ExamInterface = React.lazy(() => import('./pages/student/ExamInterface'))
const StudentResults = React.lazy(() => import('./pages/student/StudentResults'))
const Leaderboard = React.lazy(() => import('./pages/student/Leaderboard'))
const StudentProfile = React.lazy(() => import('./pages/student/StudentProfile'))
const StudentMessages = React.lazy(() => import('./pages/student/StudentMessages'))
const StudentMaterials = React.lazy(() => import('./pages/student/StudentMaterials'))
const ExamLogin = React.lazy(() => import('./pages/student/ExamLogin'))
const ExamFaceVerification = React.lazy(() => import('./pages/student/ExamFaceVerification'))
const ExamReviewInterface = React.lazy(() => import('./pages/student/ExamReviewInterface'))

// Public Pages (Code-split for instant page load)
const PrivacyPolicy = React.lazy(() => import('./pages/public/PrivacyPolicy'))
const TermsOfUse = React.lazy(() => import('./pages/public/TermsOfUse'))
const ContactUs = React.lazy(() => import('./pages/public/ContactUs'))
const AboutUs = React.lazy(() => import('./pages/public/AboutUs'))
const FeaturesOverview = React.lazy(() => import('./pages/public/FeaturesOverview'))
const SecurityProtocol = React.lazy(() => import('./pages/public/SecurityProtocol'))
const HowItWorks = React.lazy(() => import('./pages/public/HowItWorks'))
const VerifyScorecardSearch = React.lazy(() => import('./pages/public/VerifyScorecardSearch'))
const ScorecardVerificationView = React.lazy(() => import('./pages/public/ScorecardVerificationView'))
const MobileSubjectiveUpload = React.lazy(() => import('./pages/public/MobileSubjectiveUpload'))
const StudentBatchView = React.lazy(() => import('./pages/student/StudentBatchView'))
const StudentTasks = React.lazy(() => import('./pages/student/StudentTasks'))
const Pricing = React.lazy(() => import('./pages/public/Pricing'))
const StudentApply = React.lazy(() => import('./pages/public/StudentApply'))
const RateLimitExceeded = React.lazy(() => import('./pages/public/RateLimitExceeded'))
const Maintenance = React.lazy(() => import('./pages/public/Maintenance'))
const StudyTimer = React.lazy(() => import('./pages/public/StudyTimer'))
const SystemStatusPage = React.lazy(() => import('./pages/public/SystemStatusPage'))

// Components
import ProtectedRoute from './components/ProtectedRoute'
import PageNotFound from './pages/PageNotFound'
import LandingPage from './pages/LandingPage/LandingPage'
import ErrorBoundary from './components/ErrorBoundary'
import MediaProtectionShield from './components/MediaProtectionShield'
import SEOHead from './components/SEOHead'
import ScrollToTop from './components/ScrollToTop'
import UniversalPreloader from './components/UniversalPreloader'
import PortalMotionField from './components/PortalMotionField'
import OfflineIndicator from './components/OfflineIndicator'

const queryClient = new QueryClient()

// Universal Sovereign Telemetry Observer (fires on every route change, public & private)
function TelemetryObserver() {
  const location = useLocation();

  useEffect(() => {
    recordRouteTelemetry(location.pathname);
  }, [location.pathname, location.search]);

  return null;
}

function resolveDesignFamily(pathname = '/') {
  if (/^\/student\/exam\//.test(pathname) || /^\/student\/exams\/[^/]+\/review$/.test(pathname)) return 'exam';
  if (['/login', '/executive-access', '/admin/login', '/superadmin/login'].includes(pathname)) return 'auth';
  if (pathname === '/access-denied' || pathname === '/403' || pathname === '/404') return 'error';
  if (pathname.startsWith('/admin/')) return 'admin';
  if (pathname.startsWith('/student/')) return 'student';
  if (['/privacy', '/terms'].includes(pathname)) return 'documents';
  if (['/scorecard/verify', '/verify-scorecard'].includes(pathname)) return 'verification';
  if (['/timer', '/study-timer', '/stopwatch', '/upload-paper', '/system-status', '/maintenance', '/429'].includes(pathname)) return 'utility';
  if (['/', '/portal-home', '/about', '/features', '/info', '/how-it-works', '/security', '/pricing', '/contact', '/apply'].includes(pathname)) return 'public';
  return 'error';
}

function DesignProfileObserver() {
  const { pathname } = useLocation();

  useLayoutEffect(() => {
    const family = resolveDesignFamily(pathname);
    const page = pathname === '/' || pathname === '/portal-home'
      ? 'landing'
      : pathname.replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '/:id');
    const previous = {
      bodyFamily: document.body.dataset.aegisFamily,
      bodyPage: document.body.dataset.aegisPage,
      rootFamily: document.documentElement.dataset.aegisFamily,
    };
    const pageRoot = document.querySelector('#root .min-h-screen, #root .h-screen');
    const previousPageRoot = pageRoot ? {
      hadPortalClass: pageRoot.classList.contains('aegis-portal-page'),
      family: pageRoot.dataset.aegisFamily,
      page: pageRoot.dataset.aegisPage,
    } : null;
    document.body.dataset.aegisFamily = family;
    document.body.dataset.aegisPage = page;
    document.documentElement.dataset.aegisFamily = family;
    if (pageRoot) {
      pageRoot.classList.add('aegis-portal-page');
      pageRoot.dataset.aegisFamily = family;
      pageRoot.dataset.aegisPage = page;
    }

    return () => {
      if (previous.bodyFamily === undefined) delete document.body.dataset.aegisFamily;
      else document.body.dataset.aegisFamily = previous.bodyFamily;
      if (previous.bodyPage === undefined) delete document.body.dataset.aegisPage;
      else document.body.dataset.aegisPage = previous.bodyPage;
      if (previous.rootFamily === undefined) delete document.documentElement.dataset.aegisFamily;
      else document.documentElement.dataset.aegisFamily = previous.rootFamily;
      if (pageRoot && previousPageRoot) {
        if (!previousPageRoot.hadPortalClass) pageRoot.classList.remove('aegis-portal-page');
        if (previousPageRoot.family === undefined) delete pageRoot.dataset.aegisFamily;
        else pageRoot.dataset.aegisFamily = previousPageRoot.family;
        if (previousPageRoot.page === undefined) delete pageRoot.dataset.aegisPage;
        else pageRoot.dataset.aegisPage = previousPageRoot.page;
      }
    };
  }, [pathname]);

  return null;
}

function RouteDesignCanvas({ children }) {
  const { pathname } = useLocation();
  return (
    <div className="aegis-route-canvas" data-design-family={resolveDesignFamily(pathname)}>
      {children}
    </div>
  );
}

function App() {
  useEffect(() => {
    const checkSessionAndHeartbeat = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      let studentId = '';
      let loginLogId = '';
      try {
        studentId = sessionStorage.getItem('userId') || sessionStorage.getItem('examStudentId') || '';
        loginLogId = sessionStorage.getItem('loginLogId') || '';
      } catch (_) {
        return;
      }
      if (!studentId || !loginLogId) return;

      try {
        await apiClient('/api/session-heartbeat', {
          method: 'POST',
          body: JSON.stringify({ logId: loginLogId })
        });
      } catch (_) {
        // Silently swallow transient background connection drops or network resets
      }
    };

    // Send initial heartbeat
    checkSessionAndHeartbeat();

    // Send heartbeat every 45 seconds for visible tabs
    const interval = setInterval(checkSessionAndHeartbeat, 45000);

    return () => clearInterval(interval);
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <MediaProtectionShield>
        <ErrorBoundary>
          <React.Suspense fallback={<UniversalPreloader />}>
            <Router>
              <ScrollToTop />
              <SEOHead />
              <TelemetryObserver />
              <DesignProfileObserver />
              <PortalMotionField />
              <AegisPageTurn />
              <RouteDesignCanvas>
              <Routes>
                {/* Public visitors see the institutional landing page. */}
                <Route path="/" element={<LandingPage />} />
                <Route path="/portal-home" element={<LandingPage />} />
                <Route path="/login" element={<MainLogin />} />
                <Route path="/executive-access" element={<ExecutiveAccess />} />
                <Route path="/admin/login" element={<Navigate to="/executive-access" replace />} />
                <Route path="/superadmin/login" element={<Navigate to="/executive-access" replace />} />

                {/* Admin Routes */}
                <Route element={<ProtectedRoute allowedRoles={['admin', 'super_admin']} />}>
                  <Route path="/admin/dashboard" element={<AdminDashboard />} />
                  <Route path="/admin/students" element={<ManageStudents />} />
                  <Route path="/admin/exams" element={<ExamsList />} />
                  <Route path="/admin/exams/create" element={<CreateExam />} />
                  <Route path="/admin/exams/:examId/edit" element={<EditExam />} />
                  <Route path="/admin/exams/:examId/questions" element={<ExamQuestions />} />
                  <Route path="/admin/exams/:examId/studio" element={<VisualPaperStudio />} />
                  <Route path="/admin/results" element={<ResultsManagement />} />
                  <Route path="/admin/results/:submissionId" element={<ReviewSubmission />} />
                  <Route path="/admin/results/:submissionId/scorecard" element={<AdminScorecard />} />
                  <Route path="/admin/announcements" element={<Navigate to="/admin/dashboard?tab=overview" replace />} />
                  <Route path="/admin/materials" element={<Navigate to="/admin/dashboard?tab=overview" replace />} />
                  <Route path="/admin/messages" element={<Navigate to="/admin/dashboard?tab=mail" replace />} />
                  <Route path="/admin/support" element={<ManageSupportTickets />} />
                  <Route path="/admin/security" element={<SecurityCommandCenter />} />
                </Route>

                {/* Student Routes */}
                <Route element={<ProtectedRoute allowedRoles={['student']} />}>
                  <Route path="/student/dashboard" element={<StudentDashboard />} />
                  <Route path="/student/batch/:batchId" element={<StudentBatchView />} />
                  <Route path="/student/batch/:batchId/ai" element={<AIDoubtSolverPage />} />
                  <Route path="/student/ai-doubt-solver" element={<AIDoubtSolverPage />} />
                  <Route path="/student/exams" element={<StudentExams />} />
                  <Route path="/student/leaderboard" element={<Leaderboard />} />
                  <Route path="/student/profile" element={<StudentProfile />} />
                  <Route path="/student/messages" element={<StudentMessages />} />
                  <Route path="/student/materials" element={<StudentMaterials />} />
                  <Route path="/student/tasks" element={<StudentTasks />} />
                </Route>

                {/* Public Institutional Pages & Scorecard Verification */}
                <Route path="/scorecard/verify" element={<ScorecardVerificationView />} />
                <Route path="/verify-scorecard" element={<VerifyScorecardSearch />} />
                <Route path="/privacy" element={<PrivacyPolicy />} />
                <Route path="/terms" element={<TermsOfUse />} />
                <Route path="/contact" element={<ContactUs />} />
                <Route path="/about" element={<AboutUs />} />
                <Route path="/features" element={<FeaturesOverview />} />
                <Route path="/security" element={<SecurityProtocol />} />
                <Route path="/how-it-works" element={<HowItWorks />} />
                <Route path="/pricing" element={<Pricing />} />
                <Route path="/apply" element={<StudentApply />} />
                <Route path="/timer" element={<StudyTimer />} />
                <Route path="/study-timer" element={<Navigate to="/timer" replace />} />
                <Route path="/stopwatch" element={<Navigate to="/timer" replace />} />
                <Route path="/429" element={<RateLimitExceeded />} />
                <Route path="/maintenance" element={<Maintenance />} />
                <Route path="/system-status" element={<SystemStatusPage />} />

                {/* Secure Public Scorecard Route */}
                <Route path="/student/results" element={<StudentResults />} />
                <Route path="/info" element={<Navigate to="/features" replace />} />
                <Route path="/upload-paper" element={<MobileSubjectiveUpload />} />

                {/* Exam Routes (No Layout) */}
                <Route path="/student/exam/:examId/login" element={<ExamLogin />} />
                <Route path="/student/exam/:examId/verify-face" element={<ExamFaceVerification />} />
                <Route path="/student/exam/:examId/instructions" element={<ExamInstructions />} />
                <Route path="/student/exam/:examId/start" element={<ExamInterface />} />
                <Route path="/student/exam/:examId/review" element={<ExamReviewInterface />} />
                <Route path="/student/exams/:examId/review" element={<ExamReviewInterface />} />

                {/* Security Gate & Error Routes */}
                <Route path="/access-denied" element={<AccessDenied />} />
                <Route path="/403" element={<AccessDenied />} />

                {/* Fallback */}
                <Route path="*" element={<PageNotFound />} />
              </Routes>
              </RouteDesignCanvas>
              <Toaster position="top-right" richColors />
              <ConfirmDialogHost />
              <OfflineIndicator />
            </Router>
          </React.Suspense>
        </ErrorBoundary>
      </MediaProtectionShield>
    </QueryClientProvider>
  )
}

export default App
