import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { 
  Shield, ShieldAlert, Ban, Activity, RefreshCw, Plus, CheckCircle, Database, 
  Zap, Lock, Trash2, Camera, Upload, Sliders, ZoomIn, AlertTriangle, FileText, 
  UserCheck, Crosshair, Eye, Copy, Sparkles, Image as ImageIcon, ExternalLink, 
  Search, ShieldCheck, UserX, Layers, Download, Radio, Fingerprint, Clock,
  CreditCard, Receipt, Ticket
} from 'lucide-react';
import { toast } from 'sonner';
import { supabaseShield } from '@/lib/supabaseShield';
import { confirmDialog } from '@/components/ui/ConfirmDialog';
import SecurityThreatMatrix from '@/components/admin/SecurityThreatMatrix';
import SystemHealthMonitor from '@/components/admin/SystemHealthMonitor';
import { formatMinorCurrency } from '@/lib/printableDocument';

export default function SecurityCommandCenter() {
  const [stats, setStats] = useState(null);
  const [events, setEvents] = useState([]);
  const [blocklist, setBlocklist] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('overview');
  const [selectedVectorCategory, setSelectedVectorCategory] = useState('ALL');
  const [showBanModal, setShowBanModal] = useState(false);
  const [newIp, setNewIp] = useState('');
  const [banReason, setBanReason] = useState('');
  
  // Steganographic Text & Hash Verification States
  const [decodeInput, setDecodeInput] = useState('');
  const [decodeResult, setDecodeResult] = useState(null);
  const [decoding, setDecoding] = useState(false);

  // Optical Photo / Leaked Screenshot Studio States
  const [forensicSubTab, setForensicSubTab] = useState('photo'); // 'photo' | 'text' | 'registry'
  const [selectedImage, setSelectedImage] = useState(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState('');
  const [contrastBoost, setContrastBoost] = useState(24); // 1x to 40x
  const [brightnessOffset, setBrightnessOffset] = useState(5); // -100 to 100
  const [invertColors, setInvertColors] = useState(false);
  const [edgeDetection, setEdgeDetection] = useState(false);
  const [thresholdMode, setThresholdMode] = useState(false);
  const [thresholdValue, setThresholdValue] = useState(128);
  const [manualHashInput, setManualHashInput] = useState('');
  const [analyzingImage, setAnalyzingImage] = useState(false);
  const [opticalDossier, setOpticalDossier] = useState(null);
  const [loupePos, setLoupePos] = useState({ x: 0, y: 0, visible: false });

  // Live Forensic Watermark Registry & Audit Stream States
  const [recentWatermarks, setRecentWatermarks] = useState([]);
  const [recentIncidents, setRecentIncidents] = useState([]);
  const [loadingRegistry, setLoadingRegistry] = useState(false);

  // Exam Integrity, Audit Hash Chain & Governance States
  const [integrityFeed, setIntegrityFeed] = useState({ summary: null, signals: [] });
  const [loadingIntegrityFeed, setLoadingIntegrityFeed] = useState(false);
  const [auditChainStatus, setAuditChainStatus] = useState(null);
  const [verifyingChain, setVerifyingChain] = useState(false);
  const [collusionExamId, setCollusionExamId] = useState('');
  const [collusionReport, setCollusionReport] = useState(null);
  const [runningCollusion, setRunningCollusion] = useState(false);
  const [retentionDaysInput, setRetentionDaysInput] = useState('30');
  const [purgingEvidence, setPurgingEvidence] = useState(false);
  const [exportingSnapshot, setExportingSnapshot] = useState(false);
  const [paymentOrders, setPaymentOrders] = useState([]);
  const [loadingPaymentOrders, setLoadingPaymentOrders] = useState(false);

  // SSRF-Protected Signed Outbound Webhooks State
  const [webhooks, setWebhooks] = useState([]);
  const [webhookAllowedEvents, setWebhookAllowedEvents] = useState([
    'exam.submitted',
    'result.published',
    'proctor.review_required',
    'exam.broadcast_sent',
    'exam.time_extended',
    'bulk.imported',
    'payment.captured',
    'payment.refunded'
  ]);
  const [webhookName, setWebhookName] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookEvents, setWebhookEvents] = useState(['exam.submitted', 'proctor.review_required']);
  const [savingWebhook, setSavingWebhook] = useState(false);
  const [testingWebhookId, setTestingWebhookId] = useState(null);
  const [lastCreatedSecret, setLastCreatedSecret] = useState('');

  // Secure Bulk CSV Importer State
  const [csvImportType, setCsvImportType] = useState('students');
  const [csvExamId, setCsvExamId] = useState('');
  const [csvText, setCsvText] = useState('');
  const [csvPreview, setCsvPreview] = useState(null);
  const [previewingCsv, setPreviewingCsv] = useState(false);
  const [committingCsv, setCommittingCsv] = useState(false);

  const mainCanvasRef = useRef(null);
  const loupeCanvasRef = useRef(null);
  const fileInputRef = useRef(null);
  const imageElementRef = useRef(null);

  const API_BASE_URL = (import.meta.env.VITE_API_URL || (typeof window !== 'undefined' ? window.location.origin : ''));

  // 1. Text & Unicode Steganography Signature Verification
  const handleDecodeSignature = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!decodeInput.trim()) {
      toast.error('Please paste text or enter a watermark signature hash');
      return;
    }
    try {
      setDecoding(true);
      setDecodeResult(null);
      const token = sessionStorage.getItem('adminToken') || sessionStorage.getItem('sessionToken') || '';
      const res = await fetch(`${API_BASE_URL}/api/forensic/decode-signature`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-HRTA-CSRF': '1'
        },
        body: JSON.stringify({ targetString: decodeInput })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setDecodeResult(data);
        toast.success('Forensic watermark verified against sovereign records!');
      } else {
        toast.error(data.error || 'No matching watermark signature found.');
      }
    } catch (err) {
      toast.error('Network error during forensic decode: ' + err.message);
    } finally {
      setDecoding(false);
    }
  };

  // 2. Optical Canvas High-Pass & Forensic Contrast Filter Engine
  const applyOpticalFilters = (img, contrast, brightness, invert, edge, thresh, threshVal) => {
    const canvas = mainCanvasRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const maxDim = 880;
    let w = img.naturalWidth || img.width || 800;
    let h = img.naturalHeight || img.height || 600;
    if (w > maxDim || h > maxDim) {
      const scale = Math.min(maxDim / w, maxDim / h);
      w = Math.round(w * scale);
      h = Math.round(h * scale);
    }
    canvas.width = w;
    canvas.height = h;

    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    const len = data.length;

    // Estimate dark background luminance baseline (for high-pass expansion)
    let sumDark = 0, countDark = 0;
    for (let i = 0; i < len; i += 32) {
      const lum = (data[i] + data[i + 1] + data[i + 2]) / 3;
      if (lum < 60) {
        sumDark += lum;
        countDark++;
      }
    }
    const baseDark = countDark > 10 ? (sumDark / countDark) : 12;
    const factor = contrast;

    for (let i = 0; i < len; i += 4) {
      let r = data[i];
      let g = data[i + 1];
      let b = data[i + 2];

      // Forensic High-Pass Contrast Multiplier
      let newR = (r - baseDark) * factor + brightness;
      let newG = (g - baseDark) * factor + brightness;
      let newB = (b - baseDark) * factor + brightness;

      r = Math.min(255, Math.max(0, newR));
      g = Math.min(255, Math.max(0, newG));
      b = Math.min(255, Math.max(0, newB));

      if (invert) {
        r = 255 - r;
        g = 255 - g;
        b = 255 - b;
      }

      if (thresh) {
        const avg = (r + g + b) / 3;
        const v = avg > threshVal ? 255 : 0;
        r = v;
        g = v;
        b = v;
      }

      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
    }

    if (edge) {
      const edgeData = ctx.createImageData(w, h);
      const ed = edgeData.data;
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const idx = (y * w + x) * 4;
          const up = ((y - 1) * w + x) * 4;
          const down = ((y + 1) * w + x) * 4;
          const left = (y * w + (x - 1)) * 4;
          const right = (y * w + (x + 1)) * 4;

          for (let c = 0; c < 3; c++) {
            const val = 4 * data[idx + c] - data[up + c] - data[down + c] - data[left + c] - data[right + c];
            ed[idx + c] = Math.min(255, Math.max(0, Math.abs(val) * 2));
          }
          ed[idx + 3] = 255;
        }
      }
      ctx.putImageData(edgeData, 0, 0);
    } else {
      ctx.putImageData(imgData, 0, 0);
    }
  };

  // Re-apply optical lens filters whenever sliders or toggles change
  useEffect(() => {
    if (imageElementRef.current) {
      applyOpticalFilters(
        imageElementRef.current,
        contrastBoost,
        brightnessOffset,
        invertColors,
        edgeDetection,
        thresholdMode,
        thresholdValue
      );
    }
  }, [contrastBoost, brightnessOffset, invertColors, edgeDetection, thresholdMode, thresholdValue]);

  // Handle uploaded image file
  const handleImageFileSelected = (file) => {
    if (!file || !file.type.startsWith('image/')) {
      toast.error('Please upload a valid image file (PNG, JPG, WebP)');
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      const dataUrl = e.target.result;
      setImagePreviewUrl(dataUrl);
      setSelectedImage(file);
      setOpticalDossier(null);

      const img = new window.Image();
      img.onload = () => {
        imageElementRef.current = img;
        applyOpticalFilters(
          img,
          contrastBoost,
          brightnessOffset,
          invertColors,
          edgeDetection,
          thresholdMode,
          thresholdValue
        );
        toast.success(`Photo loaded: ${file.name || 'Screenshot'} (${img.naturalWidth}×${img.naturalHeight})`);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  // Listen for global clipboard paste (Ctrl+V) to automatically load screenshots
  useEffect(() => {
    const handlePaste = (e) => {
      if (activeTab !== 'forensics' || forensicSubTab !== 'photo') return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image') !== -1) {
          const file = items[i].getAsFile();
          if (file) {
            handleImageFileSelected(file);
            toast.info('Screenshot captured directly from clipboard!');
          }
          break;
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [activeTab, forensicSubTab]);

  // Magnifier Loupe Tracking
  const handleCanvasMouseMove = (e) => {
    const canvas = mainCanvasRef.current;
    const loupe = loupeCanvasRef.current;
    if (!canvas || !loupe) return;
    const rect = canvas.getBoundingClientRect();
    const clientX = e.clientX;
    const clientY = e.clientY;
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    if (x < 0 || y < 0 || x > rect.width || y > rect.height) {
      setLoupePos(prev => ({ ...prev, visible: false }));
      return;
    }

    setLoupePos({ x: clientX, y: clientY, visible: true });

    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const actualX = x * scaleX;
    const actualY = y * scaleY;

    const lCtx = loupe.getContext('2d');
    if (!lCtx) return;
    const zoomSize = 48; // sample patch width
    lCtx.clearRect(0, 0, loupe.width, loupe.height);
    lCtx.imageSmoothingEnabled = false;
    lCtx.drawImage(
      canvas,
      Math.max(0, actualX - zoomSize / 2),
      Math.max(0, actualY - zoomSize / 2),
      zoomSize,
      zoomSize,
      0,
      0,
      loupe.width,
      loupe.height
    );
  };

  const handleCanvasMouseLeave = () => {
    setLoupePos(prev => ({ ...prev, visible: false }));
  };

  // Decode Leaked Photo / Screenshot Against Sovereign Database
  const handleVerifyImageLeak = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!manualHashInput.trim() && !imagePreviewUrl) {
      toast.error('Please upload a leaked photo or enter the extracted watermark signature hash');
      return;
    }

    try {
      setAnalyzingImage(true);
      setOpticalDossier(null);
      const token = sessionStorage.getItem('adminToken') || sessionStorage.getItem('sessionToken') || '';
      const res = await fetch(`${API_BASE_URL}/api/forensic/decode-image`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-HRTA-CSRF': '1'
        },
        body: JSON.stringify({
          manualHash: manualHashInput.trim(),
          imageBase64: imagePreviewUrl
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setOpticalDossier(data);
        toast.success('Forensic leak provenance confirmed from sovereign database records!');
      } else {
        toast.error(data.error || 'No matching watermark signature found in database.');
      }
    } catch (err) {
      toast.error('Network error during image leak verification: ' + err.message);
    } finally {
      setAnalyzingImage(false);
    }
  };

  // Fetch Live Sovereign Watermark Registry & Leak Incidents
  const loadForensicRegistry = async () => {
    try {
      setLoadingRegistry(true);
      const token = sessionStorage.getItem('adminToken') || sessionStorage.getItem('sessionToken') || '';
      const res = await fetch(`${API_BASE_URL}/api/forensic/watermarks`, {
        headers: { 
          'Authorization': `Bearer ${token}`,
          'X-HRTA-CSRF': '1'
        }
      });
      if (res.ok) {
        const data = await res.json();
        setRecentWatermarks(data.watermarks || []);
        setRecentIncidents(data.incidents || []);
      }
    } catch (err) {
      console.warn('Failed to load forensic registry:', err);
    } finally {
      setLoadingRegistry(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'forensics' && forensicSubTab === 'registry') {
      loadForensicRegistry();
    }
  }, [activeTab, forensicSubTab]);

  // Export Legal Evidentiary Dossier to Clipboard
  const handleCopyLegalEvidence = (dossier, incidents) => {
    if (!dossier) return;
    const st = dossier.studentProfile;
    const reportText = `=====================================================
HRTA SOVEREIGN DIGITAL FORENSICS & LEAK PROVENANCE REPORT
=====================================================
STATUS: 100% CRYPTOGRAPHIC HMAC-SHA256 AUTHENTIC MATCH
EVIDENCE REF ID: ${dossier.id}
INVESTIGATION TIME: ${new Date().toISOString()}

1. CANDIDATE IDENTITY DOSSIER:
- Full Legal Name: ${st?.full_name || dossier.user_identifier || 'Registered Student'}
- Roll Number: ${st?.roll_number || 'N/A'}
- Application Number: ${st?.application_number || 'N/A'}
- Registered Email: ${st?.email || 'N/A'}
- Registered Phone: ${st?.phone || 'N/A'}
- Account Status: ${st?.current_status || 'ACTIVE'}

2. LEAK ENVIRONMENTAL TELEMETRY:
- Originating Route / Page: ${dossier.route_path}
- Client IP Address: ${dossier.ip_address}
- Display Resolution: ${dossier.screen_resolution || 'Desktop'}
- Watermark Generation Timestamp: ${new Date(dossier.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST

3. CRYPTOGRAPHIC PROVENANCE SEALS:
- Watermark Fingerprint Hash: ${dossier.fingerprint_hash}
- HMAC-SHA256 Server Signature: ${dossier.hmac_signature}
- Validation: Authenticated against SUPER_ADMIN_SECRET

4. ASSOCIATED VIOLATION & CAPTURE INCIDENTS (${(incidents || []).length}):
${(incidents || []).map((inc, i) => `  [${i + 1}] Type: ${inc.incident_type} | Time: ${new Date(inc.created_at).toLocaleString('en-IN')} | IP: ${inc.detected_ip}`).join('\n')}

=====================================================
ISSUED UNDER THE AUTHORITY OF HRTA CBT EXAMINATION BOARD
=====================================================`;

    navigator.clipboard.writeText(reportText);
    toast.success('Court/Police Evidentiary Dossier copied to clipboard!');
  };

  // Quick Ban IP from Dossier
  const handleBanCandidateIp = (ip) => {
    if (!ip) return;
    setNewIp(ip);
    setBanReason('Automatic Ban: Leaked exam content detected via Forensic Watermark');
    setShowBanModal(true);
  };

  useEffect(() => {
    loadSecurityData();
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      loadSecurityData();
    }, 20000);
    return () => clearInterval(interval);
  }, []);
  const loadSecurityData = async () => {
    try {
      const token = sessionStorage.getItem('adminToken') || sessionStorage.getItem('studentSessionToken') || sessionStorage.getItem('sessionToken');
      const headers = { 
        'Authorization': `Bearer ${token}`,
        'X-HRTA-CSRF': '1'
      };

      // Fetch telemetry stats from backend API
      const statsRes = await fetch(`${API_BASE_URL}/api/admin/security/stats`, {
        headers,
        credentials: 'include'
      });
      if (statsRes.ok) {
        const statsData = await statsRes.json();
        setStats(statsData);
      }

      // Fetch recent threat events via authenticated backend API (server-side Security DB)
      const eventsRes = await fetch(`${API_BASE_URL}/api/admin/security/events?limit=100`, {
        headers,
        credentials: 'include'
      });
      if (eventsRes.ok) {
        const eventsPayload = await eventsRes.json().catch(() => ({}));
        if (Array.isArray(eventsPayload.events)) {
          setEvents(eventsPayload.events);
        }
      }

      // Fetch blocklist
      const blockRes = await fetch(`${API_BASE_URL}/api/admin/security/blocklist`, {
        headers,
        credentials: 'include'
      });
      if (blockRes.ok) {
        const blockData = await blockRes.json();
        setBlocklist(blockData.blockedIps || []);
      }
      // Fetch recent payment orders for Executive Payment Governance view
      try {
        setLoadingPaymentOrders(true);
        const payRes = await fetch(`${API_BASE_URL}/api/admin/payments/orders?limit=25`, {
          headers,
          credentials: 'include'
        });
        if (payRes.ok) {
          const payData = await payRes.json().catch(() => ({}));
          if (Array.isArray(payData.orders)) {
            setPaymentOrders(payData.orders);
          }
        }
      } catch (_) {
      } finally {
        setLoadingPaymentOrders(false);
      }
    } catch (err) {
      console.error('Failed to load security data:', err);
    } finally {
      setLoading(false);
    }
  };

  const getAdminHeaders = () => {
    const token = sessionStorage.getItem('adminToken') || sessionStorage.getItem('studentSessionToken') || sessionStorage.getItem('sessionToken') || '';
    return {
      'Authorization': `Bearer ${token}`,
      'X-HRTA-CSRF': '1'
    };
  };

  const loadExamIntegrityFeed = async () => {
    try {
      setLoadingIntegrityFeed(true);
      const res = await fetch(`${API_BASE_URL}/api/admin/security/exam-integrity-feed?limit=50`, {
        headers: getAdminHeaders(),
        credentials: 'include'
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        setIntegrityFeed({
          summary: data.summary || null,
          signals: Array.isArray(data.signals) ? data.signals : []
        });
      }
    } catch (err) {
      console.warn('Failed to load exam integrity feed:', err);
    } finally {
      setLoadingIntegrityFeed(false);
    }
  };

  const handleVerifyAuditChain = async () => {
    try {
      setVerifyingChain(true);
      const res = await fetch(`${API_BASE_URL}/api/admin/security/audit-chain-status`, {
        headers: getAdminHeaders(),
        credentials: 'include'
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setAuditChainStatus(data);
        if (data.chainStatus === 'VALID' || data.chainStatus === 'EMPTY_UNINITIALIZED') {
          toast.success(`Audit hash chain verified: ${data.chainStatus} (${data.totalChecked || 0} entries checked)`);
        } else {
          toast.error(`Audit chain anomaly detected: ${data.chainStatus}`);
        }
      } else {
        toast.error(data.error || 'Super-admin role required to verify audit hash chain.');
      }
    } catch (err) {
      toast.error('Failed to verify audit hash chain.');
    } finally {
      setVerifyingChain(false);
    }
  };

  const handleExportSnapshot = async () => {
    try {
      setExportingSnapshot(true);
      const res = await fetch(`${API_BASE_URL}/api/admin/export/snapshot`, {
        headers: getAdminHeaders(),
        credentials: 'include'
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        toast.error(errData.error || 'Super-admin role required to export verified backup snapshot.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `aegiscbt-snapshot-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Verified SHA-256 backup snapshot downloaded.');
    } catch (err) {
      toast.error('Network error while exporting snapshot.');
    } finally {
      setExportingSnapshot(false);
    }
  };

  const handleRunCollusionReport = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    const id = collusionExamId.trim();
    if (!id) {
      toast.error('Enter an Exam ID to analyze shared wrong-answer clusters.');
      return;
    }
    try {
      setRunningCollusion(true);
      setCollusionReport(null);
      const res = await fetch(`${API_BASE_URL}/api/proctoring/collusion-report/${encodeURIComponent(id)}`, {
        headers: getAdminHeaders(),
        credentials: 'include'
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setCollusionReport(data);
        toast.success(`Analyzed ${data.submissionsAnalyzed} submissions (${(data.flaggedPairs || []).length} review lead pairs).`);
      } else {
        toast.error(data.error || 'Failed to compute post-exam collusion report.');
      }
    } catch (err) {
      toast.error('Network error running collusion report.');
    } finally {
      setRunningCollusion(false);
    }
  };

  const handlePurgeExpiredEvidence = async () => {
    const days = Math.max(1, Number(retentionDaysInput) || 30);
    const confirmed = await confirmDialog({
      title: 'Purge Expired Proctoring Evidence?',
      message: `This will permanently delete raw proctoring_events older than ${days} days while preserving exam scores and hash-chained audit logs. Continue?`,
      confirmLabel: `Purge > ${days}d Evidence`,
      tone: 'danger'
    });
    if (!confirmed) return;

    try {
      setPurgingEvidence(true);
      const res = await fetch(`${API_BASE_URL}/api/proctoring/purge-expired`, {
        method: 'POST',
        headers: {
          ...getAdminHeaders(),
          'Content-Type': 'application/json'
        },
        credentials: 'include',
        body: JSON.stringify({ retentionDays: days })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        toast.success(`Purged ${data.purgedCount} expired evidence rows older than ${data.retentionDays} days.`);
        loadExamIntegrityFeed();
      } else {
        toast.error(data.error || 'Super-admin role required to purge expired evidence.');
      }
    } catch (err) {
      toast.error('Failed to execute evidence retention purge.');
    } finally {
      setPurgingEvidence(false);
    }
  };

  const loadWebhooks = async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/admin/webhooks`, {
        headers: getAdminHeaders(),
        credentials: 'include'
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setWebhooks(data.endpoints || []);
        if (Array.isArray(data.allowedEvents) && data.allowedEvents.length > 0) {
          setWebhookAllowedEvents(data.allowedEvents);
        }
      }
    } catch (_) {}
  };

  const handleAddWebhook = async (e) => {
    e.preventDefault();
    if (!webhookUrl.trim()) {
      toast.error('Enter an HTTPS webhook URL.');
      return;
    }
    try {
      setSavingWebhook(true);
      setLastCreatedSecret('');
      const res = await fetch(`${API_BASE_URL}/api/admin/webhooks`, {
        method: 'POST',
        headers: {
          ...getAdminHeaders(),
          'Content-Type': 'application/json'
        },
        credentials: 'include',
        body: JSON.stringify({
          name: webhookName.trim() || 'Institutional ERP Webhook',
          url: webhookUrl.trim(),
          events: webhookEvents
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        toast.success('Signed webhook registered securely.');
        setWebhookName('');
        setWebhookUrl('');
        if (data.signingSecret) setLastCreatedSecret(data.signingSecret);
        loadWebhooks();
      } else {
        toast.error(data.error || 'Webhook registration rejected.');
      }
    } catch (_) {
      toast.error('Network error registering webhook.');
    } finally {
      setSavingWebhook(false);
    }
  };

  const handleTestWebhook = async (id) => {
    try {
      setTestingWebhookId(id);
      const res = await fetch(`${API_BASE_URL}/api/admin/webhooks/${encodeURIComponent(id)}/test`, {
        method: 'POST',
        headers: getAdminHeaders(),
        credentials: 'include'
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        toast.success(`Test ping delivered (HTTP ${data.delivery?.status || 200}).`);
      } else {
        toast.error(data.delivery?.error || data.error || 'Webhook test delivery failed.');
      }
    } catch (_) {
      toast.error('Network error sending test webhook.');
    } finally {
      setTestingWebhookId(null);
    }
  };

  const handleDeleteWebhook = async (ep) => {
    const confirmed = await confirmDialog({
      title: 'Remove Outbound Webhook?',
      message: `Stop delivering signed events to "${ep.name}" (${ep.url})?`,
      confirmLabel: 'Remove Webhook',
      tone: 'danger'
    });
    if (!confirmed) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/admin/webhooks/${encodeURIComponent(ep.id)}`, {
        method: 'DELETE',
        headers: getAdminHeaders(),
        credentials: 'include'
      });
      if (res.ok) {
        toast.success('Webhook endpoint removed.');
        loadWebhooks();
      } else {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error || 'Failed to remove webhook.');
      }
    } catch (_) {
      toast.error('Network error removing webhook.');
    }
  };

  const handlePreviewCsv = async () => {
    if (!csvText.trim()) {
      toast.error('Paste or upload a CSV file first.');
      return;
    }
    try {
      setPreviewingCsv(true);
      setCsvPreview(null);
      const res = await fetch(`${API_BASE_URL}/api/admin/import/preview`, {
        method: 'POST',
        headers: {
          ...getAdminHeaders(),
          'Content-Type': 'application/json'
        },
        credentials: 'include',
        body: JSON.stringify({ type: csvImportType, csvText })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setCsvPreview(data);
        if (data.ok) {
          toast.success(`Validated ${data.validCount} ${csvImportType} rows cleanly (0 errors).`);
        } else {
          toast.error(data.error || `Found ${data.errorCount} validation error(s).`);
        }
      } else {
        toast.error(data.error || 'CSV validation failed.');
      }
    } catch (_) {
      toast.error('Network error validating CSV.');
    } finally {
      setPreviewingCsv(false);
    }
  };

  const handleCommitCsv = async () => {
    if (!csvPreview?.ok) {
      toast.error('Run Dry-Run Preview with 0 errors before committing.');
      return;
    }
    if (csvImportType === 'questions' && !csvExamId.trim()) {
      toast.error('Enter the target Exam UUID before importing questions.');
      return;
    }
    try {
      setCommittingCsv(true);
      const res = await fetch(`${API_BASE_URL}/api/admin/import/commit`, {
        method: 'POST',
        headers: {
          ...getAdminHeaders(),
          'Content-Type': 'application/json'
        },
        credentials: 'include',
        body: JSON.stringify({
          type: csvImportType,
          examId: csvImportType === 'questions' ? csvExamId.trim() : undefined,
          csvText
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        toast.success(`Imported ${data.insertedCount} ${data.type} rows securely.`);
        setCsvText('');
        setCsvPreview(null);
      } else {
        toast.error(data.error || 'Bulk CSV commit failed.');
      }
    } catch (_) {
      toast.error('Network error committing CSV import.');
    } finally {
      setCommittingCsv(false);
    }
  };

  const handleCsvFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast.error('CSV file exceeds 2 MB safety limit.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(String(reader.result || ''));
      setCsvPreview(null);
    };
    reader.readAsText(file);
  };

  useEffect(() => {
    if (activeTab === 'integrity') {
      loadExamIntegrityFeed();
      loadWebhooks();
    }
  }, [activeTab]);

  const handleManualBan = async () => {
    if (!newIp) {
      toast.error('Please enter a valid IP address');
      return;
    }

    try {
      const token = sessionStorage.getItem('adminToken') || sessionStorage.getItem('sessionToken') || '';
      const res = await fetch(`${API_BASE_URL}/api/admin/security/ban`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-HRTA-CSRF': '1'
        },
        credentials: 'include',
        body: JSON.stringify({ ip: newIp, reason: banReason || 'Manual Admin Ban' })
      });

      if (res.ok) {
        toast.success(`IP ${newIp} banned successfully`);
        setShowBanModal(false);
        setNewIp('');
        setBanReason('');
        loadSecurityData();
      } else {
        const err = await res.json();
        toast.error(err.error || 'Failed to ban IP');
      }
    } catch (err) {
      toast.error('Network error banning IP');
    }
  };

  const handleUnban = async (ip) => {
    try {
      const token = sessionStorage.getItem('adminToken') || sessionStorage.getItem('sessionToken') || '';
      const res = await fetch(`${API_BASE_URL}/api/admin/security/unban`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
          'X-HRTA-CSRF': '1'
        },
        credentials: 'include',
        body: JSON.stringify({ ip })
      });

      if (res.ok) {
        toast.success(`IP ${ip} unbanned successfully`);
        loadSecurityData();
      } else {
        toast.error('Failed to unban IP');
      }
    } catch (err) {
      toast.error('Error unbanning IP');
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <RefreshCw className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header Banner */}
      <div className="glass-card rounded-none p-6 relative overflow-hidden bg-gradient-to-r from-slate-900/60 via-indigo-950/30 to-slate-900/15 border-y border-indigo-400/25">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-400">
              <Shield className="w-8 h-8" />
            </div>
            <div>
              <div className="flex items-center gap-3">
                <div>
                  <span className="aegis-kicker mb-2">Security operations / command</span>
                  <h1 data-aegis-title="" className="text-3xl sm:text-4xl font-bold text-white">HRTA Shield Command Center</h1>
                </div>
                <span className={`px-2.5 py-0.5 text-xs font-semibold rounded-full border ${
                  stats?.isIsolated 
                    ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30' 
                    : 'bg-amber-500/10 text-amber-400 border-amber-500/30'
                }`}>
                  <Database className="w-3 h-3 inline mr-1" />
                  {stats?.isIsolated ? 'Dedicated Security DB Isolated' : 'Primary DB Fallback'}
                </span>
              </div>
              <p className="text-sm text-slate-400 mt-1">Dual-Database Isolation WAF & Real-Time Threat Intelligence</p>
            </div>
          </div>
          <button 
            onClick={loadSecurityData} 
            className="flex items-center gap-2 px-4 py-2 text-sm font-medium bg-white/5 hover:bg-white/10 rounded-lg border border-white/10 transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
            Sync Telemetry
          </button>
        </div>
      </div>

      {/* Overview Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-0 border-y border-white/[0.14] bg-[#080d15]/25">
        <div className="glass-card rounded-none p-4 border-r border-b xl:border-b-0 border-white/[0.1] bg-transparent">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Active IP Bans</span>
            <Ban className="w-4 h-4 text-red-400" />
          </div>
          <p className="text-2xl font-bold text-white mt-2">{stats?.cachedBlockCount || blocklist.length || 0}</p>
          <span className="text-xs text-slate-500 mt-1 block">Sub-millisecond RAM Enforcement</span>
        </div>

        <div className="glass-card rounded-none p-4 border-b xl:border-b-0 xl:border-r border-white/[0.1] bg-transparent">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Threat Events Logged</span>
            <ShieldAlert className="w-4 h-4 text-amber-400" />
          </div>
          <p className="text-2xl font-bold text-white mt-2">{stats?.queueStats?.totalProcessed || events.length || 0}</p>
          <span className="text-xs text-slate-500 mt-1 block">Async Non-blocking Queue</span>
        </div>

        <div className="glass-card rounded-none p-4 border-r border-white/[0.1] bg-transparent">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">RAM Cache Latency</span>
            <Zap className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="text-2xl font-bold text-emerald-400 mt-2">
            {stats?.ramLookupLatencyMs != null ? `~${stats.ramLookupLatencyMs} ms` : 'Unavailable'}
          </p>
          <span className="text-xs text-slate-500 mt-1 block">Measured Node.js RAM Engine</span>
        </div>

        <div className="glass-card rounded-none p-4 bg-transparent">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">WAF Status</span>
            <CheckCircle className="w-4 h-4 text-emerald-400" />
          </div>
          <p className={`text-2xl font-bold mt-2 ${stats?.wafStatus === 'ACTIVE' ? 'text-emerald-400' : 'text-amber-400'}`}>
            {stats?.wafStatus || 'UNKNOWN'}
          </p>
          <span className="text-xs text-slate-500 mt-1 block">SQLi / XSS / Canary Traps</span>
        </div>
      </div>

      {/* 6-Plane Aegis Defense & Exam Integrity Matrix */}
      <div className="glass-card rounded-2xl p-5 border border-white/[0.08] bg-[#090D16]/60 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-indigo-400" />
            <h2 className="text-sm font-semibold text-white tracking-wide uppercase">
              Aegis 6-Plane Defense &amp; Exam Integrity Matrix
            </h2>
          </div>
          <span className="text-xs font-mono text-emerald-400">
            {stats?.activePlanesCount != null
              ? `${stats.activePlanesCount}/${stats.totalPlanesCount || 5} Edge Planes + Live Exam Integrity Guard`
              : 'Telemetry Syncing'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          {/* Layer 1: Watch (IDS) */}
          <div className="p-4 rounded-xl bg-black/40 border border-white/[0.08] space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase text-cyan-400 font-semibold">1. Watch • IDS</span>
              <Eye className="w-4 h-4 text-cyan-400" />
            </div>
            <p className="text-lg font-bold text-white">
              {stats?.layers?.watch_ids?.requestsInspected ?? 0}
            </p>
            <p className="text-[11px] text-slate-400">
              Requests watched • {stats?.layers?.watch_ids?.alertsEmitted ?? 0} signals
            </p>
          </div>

          {/* Layer 2: Block (IPS + Edge) */}
          <div className="p-4 rounded-xl bg-black/40 border border-white/[0.08] space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase text-red-400 font-semibold">2. Block • IPS</span>
              <Ban className="w-4 h-4 text-red-400" />
            </div>
            <p className="text-lg font-bold text-white">
              {stats?.layers?.block_ips?.totalBlockedRequests ?? stats?.cachedBlockCount ?? 0}
            </p>
            <p className="text-[11px] text-slate-400">
              Dropped • Edge Sync: {stats?.layers?.block_ips?.cloudflareEdge?.configured ? 'Cloudflare ON' : 'Origin RAM'}
            </p>
          </div>

          {/* Layer 3: Protect Data (DLP) */}
          <div className="p-4 rounded-xl bg-black/40 border border-white/[0.08] space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase text-amber-400 font-semibold">3. Protect • DLP</span>
              <ShieldCheck className="w-4 h-4 text-amber-400" />
            </div>
            <p className="text-lg font-bold text-white">
              {(stats?.layers?.protect_dlp?.secretsBlocked ?? 0) + (stats?.layers?.protect_dlp?.bulkExfilThrottled ?? 0)}
            </p>
            <p className="text-[11px] text-slate-400">
              Leaks stopped • {stats?.layers?.protect_dlp?.responsesChecked ?? 0} checks
            </p>
          </div>

          {/* Layer 4: Manage (SOC / SOAR) */}
          <div className="p-4 rounded-xl bg-black/40 border border-white/[0.08] space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase text-indigo-400 font-semibold">4. Manage • SOAR</span>
              <Shield className="w-4 h-4 text-indigo-400" />
            </div>
            <p className="text-lg font-bold text-white">
              {stats?.layers?.manage_soar?.playbooksTriggered ?? 0}
            </p>
            <p className="text-[11px] text-slate-400">
              Auto-playbooks • {stats?.layers?.manage_soar?.sessionsRevoked ?? 0} sessions revoked
            </p>
          </div>

          {/* Layer 5: Predict (AI Base) */}
          <div className="p-4 rounded-xl bg-black/40 border border-white/[0.08] space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase text-emerald-400 font-semibold">5. Predict • AI</span>
              <Sparkles className="w-4 h-4 text-emerald-400" />
            </div>
            <p className="text-lg font-bold text-white">
              {stats?.layers?.predict_ai?.highRiskBlocks ?? 0}
            </p>
            <p className="text-[11px] text-slate-400">
              Quarantined • {stats?.layers?.predict_ai?.adaptiveRulesInjected ?? 0} adaptive rules
            </p>
          </div>

          {/* Layer 6: Exam Integrity & Anti-Bypass Guard */}
          <button
            type="button"
            onClick={() => setActiveTab('integrity')}
            className="p-4 rounded-xl bg-black/40 border border-emerald-500/25 hover:border-emerald-400/50 text-left space-y-1.5 transition-colors"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono uppercase text-teal-300 font-semibold">6. Integrity • Exam</span>
              <Fingerprint className="w-4 h-4 text-teal-300" />
            </div>
            <p className="text-lg font-bold text-white">
              {stats?.examIntegrity?.replayGuard?.activeSessions ?? 0}
            </p>
            <p className="text-[11px] text-slate-400">
              Active nonces • {(stats?.examIntegrity?.replayGuard?.replaysRejected ?? 0) + (stats?.examIntegrity?.replayGuard?.missingNonceRejected ?? 0) + (stats?.examIntegrity?.replayGuard?.invalidSignaturesRejected ?? 0)} blocked
            </p>
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <nav aria-label="Security command panels" className="flex items-center gap-5 border-b border-white/[0.12] overflow-x-auto">
        <button
          onClick={() => setActiveTab('overview')}
          aria-pressed={activeTab === 'overview'}
          className={`px-1 py-3 text-xs sm:text-sm font-semibold border-b-2 border-transparent whitespace-nowrap transition-colors ${
            activeTab === 'overview' ? 'text-indigo-300 border-b-indigo-400' : 'text-slate-400 hover:text-white'
          }`}
        >
          <Activity className="w-4 h-4 inline mr-2" />
          Live Threat Stream
        </button>
        <button
          onClick={() => setActiveTab('integrity')}
          aria-pressed={activeTab === 'integrity'}
          className={`px-1 py-3 text-xs sm:text-sm font-semibold border-b-2 border-transparent whitespace-nowrap transition-colors ${
            activeTab === 'integrity' ? 'text-teal-300 border-b-teal-400' : 'text-slate-400 hover:text-white'
          }`}
        >
          <Fingerprint className="w-4 h-4 inline mr-2" />
          Exam Integrity &amp; Governance
        </button>
        <button
          onClick={() => setActiveTab('health')}
          aria-pressed={activeTab === 'health'}
          className={`px-1 py-3 text-xs sm:text-sm font-semibold border-b-2 border-transparent whitespace-nowrap transition-colors ${
            activeTab === 'health' ? 'text-cyan-300 border-b-cyan-400' : 'text-slate-400 hover:text-white'
          }`}
        >
          <Database className="w-4 h-4 inline mr-2" />
          API &amp; System Health
        </button>
        <button
          onClick={() => setActiveTab('blocklist')}
          aria-pressed={activeTab === 'blocklist'}
          className={`px-1 py-3 text-xs sm:text-sm font-semibold border-b-2 border-transparent whitespace-nowrap transition-colors ${
            activeTab === 'blocklist' ? 'text-indigo-300 border-b-indigo-400' : 'text-slate-400 hover:text-white'
          }`}
        >
          <Ban className="w-4 h-4 inline mr-2" />
          IP Blocklist Manager ({blocklist.length})
        </button>
        <button
          onClick={() => setActiveTab('rules')}
          aria-pressed={activeTab === 'rules'}
          className={`px-1 py-3 text-xs sm:text-sm font-semibold border-b-2 border-transparent whitespace-nowrap transition-colors ${
            activeTab === 'rules' ? 'text-indigo-300 border-b-indigo-400' : 'text-slate-400 hover:text-white'
          }`}
        >
          <Lock className="w-4 h-4 inline mr-2" />
          WAF Rules & Canary Traps
        </button>
        <button
          onClick={() => setActiveTab('forensics')}
          aria-pressed={activeTab === 'forensics'}
          className={`px-1 py-3 text-xs sm:text-sm font-semibold border-b-2 border-transparent whitespace-nowrap transition-colors ${
            activeTab === 'forensics' ? 'text-cyan-300 border-b-cyan-400' : 'text-slate-400 hover:text-white'
          }`}
        >
          <Shield className="w-4 h-4 inline mr-2" />
          Forensic Leak Decoder & Watermarks
        </button>
      </nav>

      {/* Dedicated Tab: Exam Integrity, Telemetry Guards, Audit Chain & Governance */}
      {activeTab === 'integrity' && (() => {
        const rg = stats?.examIntegrity?.replayGuard || {};
        const lm = stats?.examIntegrity?.livenessMonitor || {};
        const aq = stats?.examIntegrity?.auditQueue || {};
        const pol = stats?.examIntegrity?.policy || {};
        const totalBypassBlocked = (rg.replaysRejected || 0) + (rg.missingNonceRejected || 0) + (rg.invalidSignaturesRejected || 0) + (rg.expiredOrDriftRejected || 0) + (rg.webhookRejected || 0);

        return (
          <div className="space-y-6">
            {/* Live Telemetry Guard & Policy Strip */}
            <div className="glass-card rounded-2xl p-6 border border-white/[0.08] bg-[#090D16]/70 space-y-5">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-white flex items-center gap-2">
                    <Radio className="w-5 h-5 text-teal-400" />
                    Server-Authoritative Exam Integrity &amp; Anti-Bypass Telemetry
                  </h2>
                  <p className="text-xs text-slate-400 mt-1">
                    Every telemetry nonce, heartbeat liveness gap, LiveKit media disconnect, and answer-timing anomaly flows directly into this console and the hash-chained audit log.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 text-[11px] font-mono">
                  <span className={`px-2.5 py-1 rounded-md border ${pol.requireTelemetryNonce !== false ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' : 'bg-amber-500/10 text-amber-300 border-amber-500/30'}`}>
                    NONCE GUARD: {pol.requireTelemetryNonce !== false ? 'STRICT' : 'RELAXED'}
                  </span>
                  <span className="px-2.5 py-1 rounded-md border bg-indigo-500/10 text-indigo-300 border-indigo-500/30">
                    AUTO-DISQUALIFY: DISABLED (HUMAN REVIEW)
                  </span>
                  <span className="px-2.5 py-1 rounded-md border bg-slate-800/70 text-slate-300 border-white/10">
                    RETENTION: {pol.evidenceRetentionDays || 30}d
                  </span>
                  <span className={`px-2.5 py-1 rounded-md border ${pol.livekitWebhookConfigured ? 'bg-cyan-500/10 text-cyan-300 border-cyan-500/30' : 'bg-slate-800/70 text-slate-400 border-white/10'}`}>
                    LIVEKIT WEBHOOK: {pol.livekitWebhookConfigured ? 'ARMED' : 'UNCONFIGURED'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-4 rounded-xl bg-black/40 border border-white/[0.08]">
                  <p className="text-xs text-slate-400 font-medium">Ephemeral Nonce Sessions</p>
                  <p className="text-2xl font-bold text-white mt-1">{rg.activeSessions ?? 0}</p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {rg.sessionsIssued ?? 0} issued • {rg.eventsAccepted ?? 0} verified events
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-black/40 border border-white/[0.08]">
                  <p className="text-xs text-slate-400 font-medium">Replays &amp; Bypasses Blocked</p>
                  <p className="text-2xl font-bold text-rose-400 mt-1">{totalBypassBlocked}</p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {rg.missingNonceRejected ?? 0} missing-nonce • {rg.replaysRejected ?? 0} replay • {rg.invalidSignaturesRejected ?? 0} bad-sig
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-black/40 border border-white/[0.08]">
                  <p className="text-xs text-slate-400 font-medium">Dead-Man&apos;s-Switch Liveness</p>
                  <p className="text-2xl font-bold text-amber-400 mt-1">{lm.silenceAlertsEmitted ?? 0}</p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Silence alerts • {lm.heartbeatsReceived ?? 0} heartbeats • {rg.sequenceGapsDetected ?? 0} seq gaps
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-black/40 border border-white/[0.08]">
                  <p className="text-xs text-slate-400 font-medium">Server Webhooks &amp; Timing</p>
                  <p className="text-2xl font-bold text-cyan-400 mt-1">
                    {(rg.webhookAccepted ?? 0) + (lm.answerTimingAnomaliesDetected ?? 0)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {rg.webhookAccepted ?? 0} LiveKit events ({rg.webhookReplaysRejected ?? 0} replays blocked) • {lm.answerTimingAnomaliesDetected ?? 0} timing flags
                  </p>
                </div>
              </div>
            </div>

            {/* Batch Payments & Anti-Bypass Telemetry */}
            {(() => {
              const pay = stats?.paymentIntegrity || {};
              const configuredGws = Array.isArray(pay.configuredGateways) ? pay.configuredGateways : [];
              return (
                <div className="glass-card rounded-2xl p-6 border border-white/[0.08] bg-[#090D16]/70 space-y-5">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold text-white flex items-center gap-2">
                        <CreditCard className="w-5 h-5 text-cyan-400" />
                        Batch Payment Security, Webhooks &amp; Anti-Bypass Ledger
                      </h3>
                      <p className="text-xs text-slate-400 mt-1">
                        Optional Razorpay / Cashfree / Stripe engine with server-authoritative pricing, raw-bytes HMAC webhook verification, and instant chargeback revocation.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                      <span className={`px-2.5 py-1 rounded-md border ${pay.paymentsEnabled ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' : 'bg-slate-800/70 text-slate-300 border-white/10'}`}>
                        GATEWAYS: {pay.paymentsEnabled ? configuredGws.map((g) => g.id.toUpperCase()).join(' · ') : 'OPTIONAL (MANUAL / PASSCODE MODE)'}
                      </span>
                      <Link
                        to="/admin/dashboard?tab=telemetry-analytics"
                        className="px-2.5 py-1 rounded-md border border-cyan-500/35 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 transition-colors"
                      >
                        Webhook Logs &amp; Analytics →
                      </Link>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="p-4 rounded-xl bg-black/40 border border-white/[0.08]">
                      <p className="text-xs text-slate-400 font-medium">Verified Orders &amp; Webhooks</p>
                      <p className="text-2xl font-bold text-emerald-400 mt-1">{pay.ordersVerified ?? 0}</p>
                      <p className="text-[11px] text-slate-500 mt-1">
                        {pay.webhooksVerified ?? 0} verified webhooks logged
                      </p>
                    </div>
                    <div className="p-4 rounded-xl bg-black/40 border border-white/[0.08]">
                      <p className="text-xs text-slate-400 font-medium">Bad Webhook Signatures Blocked</p>
                      <p className="text-2xl font-bold text-rose-400 mt-1">{pay.webhookSignaturesBlocked ?? 0}</p>
                      <p className="text-[11px] text-slate-500 mt-1">
                        Fail-closed raw-bytes HMAC guard
                      </p>
                    </div>
                    <div className="p-4 rounded-xl bg-black/40 border border-white/[0.08]">
                      <p className="text-xs text-slate-400 font-medium">Price / Passcode Bypasses Blocked</p>
                      <p className="text-2xl font-bold text-amber-400 mt-1">{(pay.clientTamperBlocked ?? 0) + (pay.passcodeBypassBlocked ?? 0)}</p>
                      <p className="text-[11px] text-slate-500 mt-1">
                        {pay.clientTamperBlocked ?? 0} tamper/IDOR • {pay.passcodeBypassBlocked ?? 0} passcode attempts
                      </p>
                    </div>
                    <div className="p-4 rounded-xl bg-black/40 border border-white/[0.08]">
                      <p className="text-xs text-slate-400 font-medium">Auto / Admin Revocations</p>
                      <p className="text-2xl font-bold text-cyan-400 mt-1">{pay.autoRevocations ?? 0}</p>
                      <p className="text-[11px] text-slate-500 mt-1">
                        Instant enrollment suspension on refund/dispute
                      </p>
                    </div>
                  </div>

                  {loadingPaymentOrders ? (
                    <p className="text-xs text-slate-500">Loading recent payment orders...</p>
                  ) : paymentOrders.length > 0 && (
                    <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                      {paymentOrders.slice(0, 8).map((ord) => (
                        <div key={ord.id} className="p-3 rounded-xl bg-black/40 border border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <span className="font-mono font-semibold text-white">{ord.receipt_no}</span>
                            <span className="mx-2 text-slate-500">•</span>
                            <span className="text-slate-300">{ord.student_snapshot?.name || 'Student'} → {ord.batch_snapshot?.title || 'Batch'}</span>
                          </div>
                          <div className="flex items-center gap-2.5 shrink-0 font-mono">
                            <span className="text-cyan-300">{formatMinorCurrency(ord.total_paise, ord.currency)}</span>
                            <span className={`px-2 py-0.5 rounded text-[10px] uppercase ${
                              ord.status === 'verified' ? 'bg-emerald-500/15 text-emerald-300' :
                              ord.status === 'refunded' || ord.status === 'disputed' ? 'bg-rose-500/15 text-rose-300' :
                              'bg-amber-500/15 text-amber-300'
                            }`}>
                              {ord.status}
                            </span>
                            {ord.status === 'verified' && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const ok = await confirmDialog({
                                    title: 'Revoke Payment Access',
                                    message: `Mark receipt ${ord.receipt_no} refunded and suspend student batch access?`,
                                    confirmLabel: 'Revoke Access',
                                    tone: 'danger'
                                  });
                                  if (!ok) return;
                                  const r = await fetch(`${API_BASE_URL}/api/admin/payments/orders/${ord.id}/revoke`, {
                                    method: 'POST',
                                    headers: { ...getAdminHeaders(), 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ reason: 'Revoked from Security Command Center' }),
                                    credentials: 'include'
                                  });
                                  if (r.ok) {
                                    toast.success(`Revoked access for ${ord.receipt_no}`);
                                    loadSecurityData();
                                  } else {
                                    toast.error('Revocation failed.');
                                  }
                                }}
                                className="px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-[10px] cursor-pointer"
                              >
                                Revoke
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Append-Only Audit Chain Verifier + Executive Governance Actions */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Audit Hash Chain Verification */}
              <div className="glass-card rounded-2xl p-6 border border-white/[0.08] bg-[#090D16]/70 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <Lock className="w-4 h-4 text-emerald-400" />
                      Append-Only Audit Log Hash Chain
                    </h3>
                    <p className="text-xs text-slate-400 mt-1">
                      Verifies cryptographic SHA-256 chain linkage across <code className="text-slate-300">signed_audit_logs</code> (Migration 39 blocks UPDATE/DELETE).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleVerifyAuditChain}
                    disabled={verifyingChain}
                    className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${verifyingChain ? 'animate-spin' : ''}`} />
                    {verifyingChain ? 'Verifying...' : 'Verify Chain'}
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-black/40 border border-white/[0.06]">
                    <span className="text-slate-400 block">Queue Processed</span>
                    <span className="text-base font-bold text-white">{aq.totalLogsProcessed ?? 0}</span>
                  </div>
                  <div className="p-3 rounded-xl bg-black/40 border border-white/[0.06]">
                    <span className="text-slate-400 block">Pending Writes</span>
                    <span className="text-base font-bold text-white">{aq.pendingQueueLength ?? 0}</span>
                  </div>
                  <div className="p-3 rounded-xl bg-black/40 border border-white/[0.06]">
                    <span className="text-slate-400 block">Chain Status</span>
                    <span className={`text-sm font-bold font-mono ${
                      !auditChainStatus ? 'text-slate-300' :
                      auditChainStatus.chainStatus === 'VALID' || auditChainStatus.chainStatus === 'EMPTY_UNINITIALIZED'
                        ? 'text-emerald-400'
                        : 'text-rose-400'
                    }`}>
                      {auditChainStatus ? auditChainStatus.chainStatus : 'UNCHECKED'}
                    </span>
                  </div>
                </div>

                {auditChainStatus && (
                  <div className={`p-3 rounded-xl border text-xs ${
                    auditChainStatus.isChainValid
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                      : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                  }`}>
                    Checked <strong>{auditChainStatus.totalChecked}</strong> chained audit entries. Status: <strong>{auditChainStatus.chainStatus}</strong>.
                  </div>
                )}

                <div className="pt-2 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-white">Verified Snapshot Backup &amp; Retention</p>
                    <p className="text-[11px] text-slate-400">Export SHA-256 manifest JSON backup or purge expired raw evidence.</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleExportSnapshot}
                      disabled={exportingSnapshot}
                      className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {exportingSnapshot ? 'Exporting...' : 'Download JSON Snapshot'}
                    </button>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min="1"
                        max="365"
                        value={retentionDaysInput}
                        onChange={(e) => setRetentionDaysInput(e.target.value)}
                        aria-label="Retention days"
                        className="w-16 px-2 py-2 rounded-lg bg-[#090D16] border border-white/15 text-white text-xs text-center"
                      />
                      <button
                        type="button"
                        onClick={handlePurgeExpiredEvidence}
                        disabled={purgingEvidence}
                        className="px-3 py-2 rounded-lg bg-rose-600/90 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {purgingEvidence ? 'Purging...' : 'Purge > Days'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Post-Exam Shared-Wrong-Answer Collusion Lead Analyzer */}
              <div className="glass-card rounded-2xl p-6 border border-white/[0.08] bg-[#090D16]/70 space-y-4">
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <Search className="w-4 h-4 text-cyan-400" />
                    Post-Exam Wrong-Answer Collusion Leads
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Server-side statistical similarity check across submitted answer sheets (resilient to per-candidate seeded option shuffling). Leads require human review.
                  </p>
                </div>

                <form onSubmit={handleRunCollusionReport} className="flex gap-2">
                  <input
                    type="text"
                    value={collusionExamId}
                    onChange={(e) => setCollusionExamId(e.target.value)}
                    placeholder="Enter Exam UUID (e.g. 9f1c...)"
                    className="flex-1 px-3 py-2 rounded-lg bg-[#090D16] border border-white/15 text-white text-sm placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
                  />
                  <button
                    type="submit"
                    disabled={runningCollusion}
                    className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-semibold shrink-0 transition-colors"
                  >
                    {runningCollusion ? 'Analyzing...' : 'Run Report'}
                  </button>
                </form>

                {collusionReport ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-xs text-slate-300 bg-black/40 px-3 py-2 rounded-lg border border-white/[0.06]">
                      <span>Submissions Analyzed: <strong>{collusionReport.submissionsAnalyzed}</strong></span>
                      <span>Review Lead Pairs: <strong className={collusionReport.flaggedPairs?.length ? 'text-amber-400' : 'text-emerald-400'}>{collusionReport.flaggedPairs?.length || 0}</strong></span>
                    </div>
                    {collusionReport.flaggedPairs?.length > 0 ? (
                      <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                        {collusionReport.flaggedPairs.map((pair, idx) => (
                          <div key={idx} className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div>
                              <span className="font-mono text-amber-200 font-semibold">{pair.studentA}</span>
                              <span className="text-slate-400 mx-1.5">↔</span>
                              <span className="font-mono text-amber-200 font-semibold">{pair.studentB}</span>
                            </div>
                            <div className="text-slate-300 font-mono">
                              {pair.sharedWrongAnswers} shared wrong • Jaccard {(pair.wrongSimilarity * 100).toFixed(0)}%
                              {pair.submitDeltaSeconds != null ? ` • Δ${pair.submitDeltaSeconds}s` : ''}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 rounded-lg p-3">
                        No statistically abnormal shared wrong-answer clusters detected for this exam.
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 bg-black/30 rounded-xl p-4 border border-white/[0.05]">
                    Enter any completed Exam ID above to compute a human-reviewable collusion lead report. Every report access is recorded in <code className="text-slate-400">signed_audit_logs</code>.
                  </p>
                )}
              </div>
            </div>

            {/* Live Server-Observed vs Client Exam Integrity Signal Feed */}
            <div className="glass-card rounded-2xl p-6 border border-white/[0.08] bg-[#090D16]/70 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <Clock className="w-4 h-4 text-teal-400" />
                    Unified Exam Integrity Signal Feed (Server-Observed &amp; Client-Reported)
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Distinguishes tamper-resistant server observations (liveness silence, sequence gaps, LiveKit media drops, timing bursts) from untrusted browser signals.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={loadExamIntegrityFeed}
                  disabled={loadingIntegrityFeed}
                  className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 text-xs font-medium flex items-center gap-1.5 self-start sm:self-auto"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingIntegrityFeed ? 'animate-spin' : ''}`} />
                  Refresh Feed
                </button>
              </div>

              {integrityFeed.summary && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-teal-500/10 border border-teal-500/25">
                    <span className="text-teal-300 block">Server-Observed</span>
                    <span className="text-lg font-bold text-white">{integrityFeed.summary.serverObservedCount}</span>
                  </div>
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25">
                    <span className="text-amber-300 block">Client Signals</span>
                    <span className="text-lg font-bold text-white">{integrityFeed.summary.clientReportedCount}</span>
                  </div>
                  <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/25">
                    <span className="text-indigo-300 block">Pending Human Review</span>
                    <span className="text-lg font-bold text-white">{integrityFeed.summary.pendingHumanReview}</span>
                  </div>
                  <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25">
                    <span className="text-emerald-300 block">Cleared False Positives</span>
                    <span className="text-lg font-bold text-white">{integrityFeed.summary.clearedFalsePositives}</span>
                  </div>
                </div>
              )}

              {loadingIntegrityFeed && integrityFeed.signals.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">Loading exam integrity signal feed...</p>
              ) : integrityFeed.signals.length === 0 ? (
                <p className="text-xs text-slate-500 py-8 text-center bg-black/30 rounded-xl border border-white/[0.05]">
                  No exam integrity events recorded yet. Active exam heartbeats, liveness alerts, LiveKit media drops, and human-review signals will stream here automatically.
                </p>
              ) : (
                <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                  {integrityFeed.signals.map((sig) => (
                    <div
                      key={sig.id}
                      className="p-3.5 rounded-xl bg-black/40 border border-white/[0.08] flex flex-col md:flex-row md:items-center justify-between gap-2.5"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`px-2 py-0.5 text-[10px] font-mono font-semibold rounded border ${
                            sig.isServerObserved
                              ? 'bg-teal-500/15 text-teal-300 border-teal-500/35'
                              : 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                          }`}>
                            {sig.isServerObserved ? 'SERVER OBSERVED' : 'CLIENT SIGNAL'}
                          </span>
                          <span className="font-mono text-xs text-white font-semibold">{sig.eventType}</span>
                          <span className={`px-2 py-0.5 text-[10px] font-mono rounded ${
                            sig.reviewStatus === 'CLEARED_FALSE_POSITIVE'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : sig.reviewStatus === 'CONFIRMED_FLAGGED'
                                ? 'bg-rose-500/15 text-rose-300'
                                : 'bg-indigo-500/15 text-indigo-300'
                          }`}>
                            {sig.reviewStatus}
                          </span>
                          {sig.effectiveWeight != null && (
                            <span className="text-[10px] font-mono text-slate-400">weight +{sig.effectiveWeight}</span>
                          )}
                        </div>
                        <p className="text-xs text-slate-300">
                          {sig.detail || `Exam ${sig.examId} • Student ${sig.studentId}`}
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono">
                          Exam: {sig.examId} • Candidate: {sig.studentId}
                        </p>
                      </div>
                      <span className="text-[11px] font-mono text-slate-500 shrink-0">
                        {sig.occurredAt ? new Date(sig.occurredAt).toLocaleString() : '—'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Institutional Ecosystem Governance: Signed Outbound Webhooks + Secure Bulk CSV Importer */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* SSRF-Protected Signed Outbound Webhooks */}
              <div className="glass-card rounded-2xl p-6 border border-white/[0.08] bg-[#090D16]/70 space-y-4">
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <ExternalLink className="w-4 h-4 text-emerald-400" />
                    Signed Outbound Webhooks (SSRF-Protected)
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Push HMAC-SHA256 signed event notifications to your ERP/LMS. Strict HTTPS-only enforcement with automatic DNS &amp; private-IP SSRF blocking.
                  </p>
                </div>

                <form onSubmit={handleAddWebhook} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={webhookName}
                      onChange={(e) => setWebhookName(e.target.value)}
                      placeholder="Endpoint label (e.g. Campus ERP)"
                      className="px-3 py-2 rounded-lg bg-[#090D16] border border-white/15 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                    />
                    <input
                      type="url"
                      value={webhookUrl}
                      onChange={(e) => setWebhookUrl(e.target.value)}
                      placeholder="https://erp.school.edu/hooks/aegis"
                      className="px-3 py-2 rounded-lg bg-[#090D16] border border-white/15 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {webhookAllowedEvents.map((evt) => {
                      const active = webhookEvents.includes(evt);
                      return (
                        <button
                          key={evt}
                          type="button"
                          onClick={() =>
                            setWebhookEvents((prev) =>
                              prev.includes(evt) ? prev.filter((x) => x !== evt) : [...prev, evt]
                            )
                          }
                          className={`px-2.5 py-1 rounded-md text-[11px] font-mono border transition-colors ${
                            active
                              ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200'
                              : 'bg-black/30 border-white/10 text-slate-400 hover:text-white'
                          }`}
                        >
                          {evt}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="submit"
                    disabled={savingWebhook}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
                  >
                    {savingWebhook ? 'Registering...' : 'Register Signed Webhook'}
                  </button>
                </form>

                {lastCreatedSecret && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs space-y-1">
                    <p className="font-semibold text-amber-200">Copy your signing secret now (shown once):</p>
                    <p className="font-mono text-[11px] text-white break-all">{lastCreatedSecret}</p>
                  </div>
                )}

                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {webhooks.length === 0 ? (
                    <p className="text-xs text-slate-500 bg-black/30 rounded-xl p-3 border border-white/[0.05]">
                      No outbound webhooks configured yet. Super-admin role is required to register or test endpoints.
                    </p>
                  ) : (
                    webhooks.map((ep) => (
                      <div key={ep.id} className="p-3 rounded-xl bg-black/40 border border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <p className="font-semibold text-white truncate">{ep.name}</p>
                          <p className="font-mono text-[11px] text-slate-400 truncate">{ep.url}</p>
                          <p className="text-[10px] text-slate-500 font-mono mt-0.5">{(ep.events || []).join(', ')}</p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleTestWebhook(ep.id)}
                            disabled={testingWebhookId === ep.id}
                            className="px-2.5 py-1.5 rounded-lg bg-cyan-600/80 hover:bg-cyan-500 text-white text-[11px] font-semibold"
                          >
                            {testingWebhookId === ep.id ? 'Pinging...' : 'Test Ping'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteWebhook(ep)}
                            className="p-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/40 text-rose-300"
                            aria-label={`Remove webhook ${ep.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Secure Bulk CSV Importer (Dry-Run Preview & Commit) */}
              <div className="glass-card rounded-2xl p-6 border border-white/[0.08] bg-[#090D16]/70 space-y-4">
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <Upload className="w-4 h-4 text-indigo-400" />
                    Secure Bulk CSV Importer (Dry-Run Preview)
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Import up to 500 students or LaTeX-ready exam questions per batch with automatic XSS stripping, formula-injection neutralization, and server-side re-validation on commit.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={csvImportType}
                    onChange={(e) => {
                      setCsvImportType(e.target.value);
                      setCsvPreview(null);
                    }}
                    className="px-3 py-2 rounded-lg bg-[#090D16] border border-white/15 text-white text-xs"
                  >
                    <option value="students">Students Roster CSV</option>
                    <option value="questions">Exam Questions CSV (LaTeX-safe)</option>
                  </select>
                  {csvImportType === 'questions' && (
                    <input
                      type="text"
                      value={csvExamId}
                      onChange={(e) => setCsvExamId(e.target.value)}
                      placeholder="Target Exam UUID"
                      className="flex-1 min-w-[160px] px-3 py-2 rounded-lg bg-[#090D16] border border-white/15 text-white text-xs placeholder:text-slate-500"
                    />
                  )}
                  <label className="px-3 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 text-xs font-medium cursor-pointer">
                    Upload .csv
                    <input type="file" accept=".csv,text/csv" onChange={handleCsvFileUpload} className="hidden" />
                  </label>
                </div>

                <textarea
                  rows={4}
                  value={csvText}
                  onChange={(e) => {
                    setCsvText(e.target.value);
                    setCsvPreview(null);
                  }}
                  placeholder={
                    csvImportType === 'students'
                      ? 'full_name,application_id,email,dob,phone\nAarav Sharma,APP-2026-001,aarav@school.edu,2008-05-14,+919876543210'
                      : 'question_text,question_type,option_a,option_b,option_c,option_d,correct_answer,positive_marks,negative_marks,topic\nSolve $2x+4=10$,mcq_single,2,3,4,5,3,4,1,Algebra'
                  }
                  className="w-full px-3 py-2 rounded-lg bg-[#090D16] border border-white/15 text-slate-200 font-mono text-[11px] placeholder:text-slate-600 focus:outline-none focus:border-indigo-500"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handlePreviewCsv}
                    disabled={previewingCsv}
                    className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
                  >
                    {previewingCsv ? 'Validating...' : 'Dry-Run Preview'}
                  </button>
                  <button
                    type="button"
                    onClick={handleCommitCsv}
                    disabled={committingCsv || !csvPreview?.ok}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold transition-colors"
                  >
                    {committingCsv ? 'Committing...' : `Commit ${csvPreview?.validCount || 0} Valid Rows`}
                  </button>
                </div>

                {csvPreview && (
                  <div className={`p-3 rounded-xl border text-xs space-y-2 ${
                    csvPreview.ok
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                      : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                  }`}>
                    <div className="flex items-center justify-between font-semibold">
                      <span>Total: {csvPreview.totalRows} • Valid: {csvPreview.validCount} • Errors: {csvPreview.errorCount}</span>
                      <span>{csvPreview.ok ? 'READY TO COMMIT' : 'FIX ERRORS'}</span>
                    </div>
                    {csvPreview.errors?.length > 0 && (
                      <ul className="space-y-1 max-h-28 overflow-y-auto font-mono text-[11px] text-rose-200">
                        {csvPreview.errors.slice(0, 8).map((err, i) => (
                          <li key={i}>Line {err.line}: {(err.reasons || []).join('; ')}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Dedicated Tab: Real-Time System Status & API Health Monitor */}
      {activeTab === 'health' && (
        <SystemHealthMonitor mode="admin" />
      )}

      {/* Tab 1: Live Threat Stream & Matrix Visualizer */}
      {activeTab === 'overview' && (() => {
        const filteredEvents = events.filter((evt) => {
          if (selectedVectorCategory === 'ALL') return true;
          const type = String(evt.alert_type || '').toUpperCase();
          const cat = String(evt.attack_category || '').toUpperCase();
          if (selectedVectorCategory === 'HONEYPOT') {
            return type.includes('CANARY') || type.includes('HONEYPOT') || type.includes('LABYRINTH') || cat.includes('CANARY');
          }
          if (selectedVectorCategory === 'INJECTION') {
            return type.includes('SQL') || type.includes('XSS') || type.includes('COMMAND') || cat.includes('INJECTION');
          }
          if (selectedVectorCategory === 'AUTH') {
            return type.includes('AUTH') || type.includes('BRUTE') || cat.includes('AUTHENTICATION');
          }
          if (selectedVectorCategory === 'SCANNER') {
            return type.includes('SCANNER') || type.includes('PROBING') || type.includes('PATH') || cat.includes('SCANNER');
          }
          if (selectedVectorCategory === 'DLP') {
            return type.includes('DLP') || type.includes('EXFILTRATION') || cat.includes('EXFILTRATION');
          }
          if (selectedVectorCategory === 'BAN') {
            return type.includes('BAN') || type.includes('BLOCKED');
          }
          return true;
        });

        return (
          <div className="space-y-6">
            {/* Real-Time System Status & API Health Monitor */}
            <SystemHealthMonitor mode="admin" compact />

            {/* Real-Time Security Threat Matrix Visualization */}
            <SecurityThreatMatrix
              events={events}
              stats={stats}
              blocklist={blocklist}
              selectedCategory={selectedVectorCategory}
              onSelectCategory={setSelectedVectorCategory}
            />

            {/* Live Threat Event Log */}
            <section className="glass-card rounded-none p-5 sm:p-6 border-y border-white/[0.12]">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <div>
                  <span className="aegis-kicker">Security events / chronological record</span>
                  <h2 className="text-lg font-semibold text-white mt-1">Live threat event log</h2>
                  <p className="text-xs text-slate-400">
                    {selectedVectorCategory === 'ALL'
                      ? `Displaying ${events.length} chronological security incidents`
                      : `Filtered by ${selectedVectorCategory} (${filteredEvents.length} of ${events.length} incidents)`}
                  </p>
                </div>
                {selectedVectorCategory !== 'ALL' && (
                  <button
                    onClick={() => setSelectedVectorCategory('ALL')}
                    className="text-xs px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 border border-white/10 transition-colors self-start sm:self-auto"
                  >
                    Clear Filter (Show All)
                  </button>
                )}
              </div>

              {filteredEvents.length === 0 ? (
                <p className="text-slate-500 text-center py-8">
                  {selectedVectorCategory === 'ALL' 
                    ? 'No security threat events recorded recently.' 
                    : `No security incidents match the '${selectedVectorCategory}' filter.`}
                </p>
              ) : (
                <div className="space-y-0">
                  {filteredEvents.map((evt, idx) => (
                    <div key={evt.id || idx} className="p-4 border-b border-white/[0.1] bg-transparent flex flex-col md:flex-row items-start md:items-center justify-between gap-3 hover:bg-white/[0.025] transition-colors">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`px-2 py-0.5 text-xs font-semibold rounded uppercase ${
                            evt.severity === 'critical' ? 'bg-red-500/20 text-red-400 border border-red-500/30' :
                            evt.severity === 'high' ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30' :
                            'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                          }`}>
                            {evt.severity || 'medium'}
                          </span>
                          <span className="font-mono text-xs text-indigo-400 font-semibold">{evt.alert_type}</span>
                          {typeof evt.threat_score === 'number' && (
                            <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-white/5 text-slate-300 border border-white/10">
                              Score: {evt.threat_score}/100
                            </span>
                          )}
                          {evt.mitre_technique && (
                            <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-indigo-950/60 text-indigo-300 border border-indigo-700/40">
                              {evt.mitre_tactic} • {evt.mitre_technique}
                            </span>
                          )}
                          <span className="text-xs text-slate-500">• IP: {evt.ip_address}</span>
                        </div>
                        <p className="text-sm text-slate-300">{evt.description}</p>
                      </div>
                      <span className="text-xs font-mono text-slate-500">{new Date(evt.created_at).toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        );
      })()}

      {/* Tab 2: IP Blocklist Manager */}
      {activeTab === 'blocklist' && (
        <section className="glass-card rounded-none p-5 sm:p-6 border-y border-white/[0.12]">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-5 pb-4 border-b border-white/[0.1]">
            <div>
              <span className="aegis-kicker">Network controls / active denies</span>
              <h2 className="text-xl font-semibold text-white mt-1">Active IP blocklist</h2>
              <p className="text-xs text-slate-400 mt-0.5">IPs in this list are blocked immediately via in-memory server cache</p>
            </div>
            <button
              onClick={() => setShowBanModal(true)}
              className="flex items-center gap-2 px-4 py-2 text-sm font-medium bg-red-600 hover:bg-red-500 text-white rounded-lg transition-colors"
            >
              <Plus className="w-4 h-4" />
              Manually Ban IP
            </button>
          </div>

          {blocklist.length === 0 ? (
            <p className="text-slate-500 text-center py-8">No active IP bans found in blocklist.</p>
          ) : (
            <div className="divide-y divide-white/[0.1]">
              {blocklist.map((ip) => (
                <div key={ip} className="py-3 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <Ban className="w-4 h-4 text-red-400" />
                    <span className="font-mono text-sm text-slate-200">{ip}</span>
                  </div>
                  <button
                    onClick={() => handleUnban(ip)}
                    className="flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-slate-400 hover:text-red-400 hover:bg-red-500/10 rounded transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Unban
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Tab 3: WAF Rules Overview */}
      {activeTab === 'rules' && (
        <div className="glass-card rounded-xl p-6 border border-white/[0.08] space-y-4">
          <h2 className="text-lg font-semibold text-white">Active WAF Rules & Protection Engine</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-[#090D16]/60 border border-white/[0.08]">
              <div className="flex items-center gap-3 mb-2">
                <ShieldAlert className="w-5 h-5 text-red-400" />
                <h3 className="font-medium text-white">SQL Injection (SQLi) Engine</h3>
              </div>
              <p className="text-xs text-slate-400">Detects UNION SELECT, DROP TABLE, OR 1=1, and comments in query parameters and JSON payloads.</p>
            </div>

            <div className="p-4 rounded-xl bg-[#090D16]/60 border border-white/[0.08]">
              <div className="flex items-center gap-3 mb-2">
                <Lock className="w-5 h-5 text-amber-400" />
                <h3 className="font-medium text-white">XSS & Script Injection Filter</h3>
              </div>
              <p className="text-xs text-slate-400">Rejects payload strings containing HTML script tags, onerror/onload attributes, and Javascript evals.</p>
            </div>

            <div className="p-4 rounded-xl bg-[#090D16]/60 border border-white/[0.08]">
              <div className="flex items-center gap-3 mb-2">
                <Zap className="w-5 h-5 text-indigo-400" />
                <h3 className="font-medium text-white">Canary Honeypot System</h3>
              </div>
              <p className="text-xs text-slate-400">Decoy routes (/.env, /secret-admin, /backup.zip) trap automated web scanners and issue instant IP bans.</p>
            </div>

            <div className="p-4 rounded-xl bg-[#090D16]/60 border border-white/[0.08]">
              <div className="flex items-center gap-3 mb-2">
                <Database className="w-5 h-5 text-emerald-400" />
                <h3 className="font-medium text-white">Bot Scanner User-Agent Filter</h3>
              </div>
              <p className="text-xs text-slate-400">Identifies automated pentest tools (sqlmap, nikto, nmap, dirbuster, gobuster) and blocks access.</p>
            </div>
          </div>
        </div>
      )}

      {/* Tab 4: Forensic Leak Decoder & Database Verifier */}
      {activeTab === 'forensics' && (
        <div className="space-y-6">
          {/* Sub-Tab Navigation Header */}
          <div className="glass-card rounded-2xl p-6 border border-white/[0.08] bg-[#090D16]/60">
            <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-400">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-white flex items-center gap-2">
                    Universal Forensic Leak Hunter & Optical Studio
                    <span className="text-[10px] font-mono uppercase bg-cyan-950/80 text-cyan-300 border border-cyan-700/60 px-2 py-0.5 rounded-full">
                      Zero-Simulated • 100% DB Provenance
                    </span>
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Analyze phone camera photos, screenshots, and steganographic clipboard text against HMAC-SHA256 sovereign records.
                  </p>
                </div>
              </div>

              {/* Sub-Tabs Pills */}
              <div className="flex bg-black/60 border border-white/[0.08] rounded-xl p-1 gap-1">
                <button
                  onClick={() => setForensicSubTab('photo')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                    forensicSubTab === 'photo'
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-[0_0_12px_rgba(6,182,212,0.2)]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Optical Photo Lens</span>
                </button>
                <button
                  onClick={() => setForensicSubTab('text')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                    forensicSubTab === 'text'
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-[0_0_12px_rgba(6,182,212,0.2)]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Text Steganography</span>
                </button>
                <button
                  onClick={() => setForensicSubTab('registry')}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                    forensicSubTab === 'registry'
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-[0_0_12px_rgba(6,182,212,0.2)]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>Watermark Registry</span>
                </button>
              </div>
            </div>

            {/* SUB-TAB A: OPTICAL PHOTO / SCREENSHOT LEAK STUDIO */}
            {forensicSubTab === 'photo' && (
              <div className="pt-6 space-y-6">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* Left: Canvas & Photo Inspection Viewport (7 Cols) */}
                  <div className="lg:col-span-7 space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Camera className="w-4 h-4 text-cyan-400" />
                        <span className="text-xs font-bold text-white uppercase tracking-wider">
                          Suspect Photo / Screenshot Viewport
                        </span>
                      </div>
                      {imagePreviewUrl && (
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-mono text-emerald-400 bg-emerald-950/60 border border-emerald-800/60 px-2 py-0.5 rounded">
                            Active Lens
                          </span>
                          <button
                            onClick={() => {
                              setImagePreviewUrl('');
                              setSelectedImage(null);
                              setOpticalDossier(null);
                              imageElementRef.current = null;
                            }}
                            className="text-[11px] text-slate-400 hover:text-red-400 transition-colors cursor-pointer"
                          >
                            Clear Photo
                          </button>
                        </div>
                      )}
                    </div>

                    {!imagePreviewUrl ? (
                      /* Drag & Drop Upload Zone */
                      <div
                        onClick={() => fileInputRef.current?.click()}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (e.dataTransfer.files?.[0]) handleImageFileSelected(e.dataTransfer.files[0]);
                        }}
                        className="border-2 border-dashed border-white/[0.12] hover:border-cyan-500/60 rounded-2xl p-10 flex flex-col items-center justify-center text-center cursor-pointer bg-black/60 hover:bg-[#090D16]/40 transition-all group min-h-[360px]"
                      >
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            if (e.target.files?.[0]) handleImageFileSelected(e.target.files[0]);
                          }}
                        />
                        <div className="w-16 h-16 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 group-hover:scale-110 transition-transform mb-4 shadow-[0_0_20px_rgba(6,182,212,0.15)]">
                          <Upload className="w-8 h-8" />
                        </div>
                        <h4 className="text-sm font-bold text-white mb-1">
                          Upload Leaked Photo or Screenshot
                        </h4>
                        <p className="text-xs text-slate-400 max-w-sm">
                          Drag & drop phone camera photos, Telegram/WhatsApp leaks, or monitor captures.
                        </p>
                        <div className="mt-4 px-3 py-1.5 rounded-lg bg-black/60 border border-white/[0.08] text-[11px] font-mono text-cyan-300">
                          ⚡ Tip: Press <kbd className="px-1.5 py-0.5 bg-slate-800 rounded text-white">Ctrl + V</kbd> to paste clipboard screenshot directly!
                        </div>
                      </div>
                    ) : (
                      /* Interactive Canvas with Magnifier Loupe */
                      <div className="relative rounded-2xl overflow-hidden border border-white/[0.08] bg-black flex items-center justify-center min-h-[380px]">
                        <canvas
                          ref={mainCanvasRef}
                          onMouseMove={handleCanvasMouseMove}
                          onMouseLeave={handleCanvasMouseLeave}
                          className="w-full h-auto max-h-[500px] object-contain cursor-crosshair select-none"
                        />

                        {/* Floating 3.5x Magnifier Loupe HUD */}
                        <div className="absolute bottom-3 left-3 bg-black/90 border border-cyan-500/40 rounded-xl p-2.5 shadow-2xl backdrop-blur-md pointer-events-none z-20 flex items-center gap-3">
                          <div className="w-20 h-20 rounded-lg overflow-hidden border border-cyan-400/50 bg-black shrink-0 relative">
                            <canvas
                              ref={loupeCanvasRef}
                              width={80}
                              height={80}
                              className="w-full h-full object-cover"
                            />
                            <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                              <Crosshair className="w-4 h-4 text-cyan-400/60" />
                            </div>
                          </div>
                          <div className="text-[10px] space-y-0.5">
                            <span className="font-bold text-white block uppercase tracking-wider flex items-center gap-1">
                              <ZoomIn className="w-3 h-3 text-cyan-400" />
                              3.5x Optical Loupe
                            </span>
                            <p className="text-slate-400">Hover over dark areas to inspect micro-text</p>
                            <span className="text-[9px] font-mono text-cyan-300">Target: HRTA • &lt;HASH&gt;</span>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Right: Optical Filter Sliders & Database Provenance Query (5 Cols) */}
                  <div className="lg:col-span-5 space-y-5">
                    {/* Filter Presets & Sliders */}
                    <div className="p-5 rounded-2xl bg-black/40 border border-white/[0.08] space-y-4">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Sliders className="w-4 h-4 text-cyan-400" />
                          <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                            Forensic Optical Enhancer
                          </h4>
                        </div>
                        <button
                          onClick={() => {
                            setContrastBoost(24);
                            setBrightnessOffset(5);
                            setInvertColors(false);
                            setEdgeDetection(false);
                            setThresholdMode(false);
                          }}
                          className="text-[10px] text-slate-400 hover:text-white transition-colors cursor-pointer"
                        >
                          Reset Filters
                        </button>
                      </div>

                      {/* Quick Filter Presets */}
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            setContrastBoost(1);
                            setBrightnessOffset(0);
                            setInvertColors(false);
                            setEdgeDetection(false);
                            setThresholdMode(false);
                          }}
                          className="py-1.5 px-2 rounded-lg bg-[#090D16] border border-white/[0.08] hover:border-white/[0.12] text-slate-300 text-center font-medium transition-colors cursor-pointer"
                        >
                          Default Photo
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setContrastBoost(28);
                            setBrightnessOffset(8);
                            setInvertColors(false);
                            setEdgeDetection(false);
                            setThresholdMode(false);
                          }}
                          className="py-1.5 px-2 rounded-lg bg-cyan-950/40 border border-cyan-800/50 hover:border-cyan-500 text-cyan-300 text-center font-bold transition-colors cursor-pointer"
                        >
                          Forensic High-Pass
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setContrastBoost(25);
                            setBrightnessOffset(0);
                            setInvertColors(true);
                            setEdgeDetection(false);
                          }}
                          className="py-1.5 px-2 rounded-lg bg-[#090D16] border border-white/[0.08] hover:border-white/[0.12] text-slate-300 text-center font-medium transition-colors cursor-pointer"
                        >
                          Negative Inversion
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setContrastBoost(15);
                            setEdgeDetection(true);
                          }}
                          className="py-1.5 px-2 rounded-lg bg-[#090D16] border border-white/[0.08] hover:border-white/[0.12] text-slate-300 text-center font-medium transition-colors cursor-pointer"
                        >
                          Laplacian Edges
                        </button>
                      </div>

                      {/* Contrast Multiplier Slider */}
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-xs">
                          <span className="text-slate-400">Contrast Multiplier:</span>
                          <span className="font-mono font-bold text-cyan-400">{contrastBoost}x</span>
                        </div>
                        <input
                          type="range"
                          min="1"
                          max="40"
                          step="1"
                          value={contrastBoost}
                          onChange={(e) => setContrastBoost(Number(e.target.value))}
                          className="w-full accent-cyan-500 cursor-pointer h-1.5 bg-slate-800 rounded-lg appearance-none"
                        />
                        <p className="text-[10px] text-slate-500">
                          Exposes imperceptible 0.018 opacity tiled watermark letters from phone camera noise.
                        </p>
                      </div>

                      {/* Exposure / Brightness Slider */}
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-xs">
                          <span className="text-slate-400">Exposure Offset:</span>
                          <span className="font-mono font-bold text-cyan-400">{brightnessOffset}</span>
                        </div>
                        <input
                          type="range"
                          min="-50"
                          max="60"
                          step="1"
                          value={brightnessOffset}
                          onChange={(e) => setBrightnessOffset(Number(e.target.value))}
                          className="w-full accent-cyan-500 cursor-pointer h-1.5 bg-slate-800 rounded-lg appearance-none"
                        />
                      </div>

                      {/* Checkboxes */}
                      <div className="flex items-center gap-4 pt-1 text-xs text-slate-300">
                        <label className="flex items-center gap-2 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={invertColors}
                            onChange={(e) => setInvertColors(e.target.checked)}
                            className="rounded border-white/[0.12] accent-cyan-500"
                          />
                          <span>Invert Channels</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={edgeDetection}
                            onChange={(e) => setEdgeDetection(e.target.checked)}
                            className="rounded border-white/[0.12] accent-cyan-500"
                          />
                          <span>Edge Detect</span>
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={thresholdMode}
                            onChange={(e) => setThresholdMode(e.target.checked)}
                            className="rounded border-white/[0.12] accent-cyan-500"
                          />
                          <span>Binarize</span>
                        </label>
                      </div>
                    </div>

                    {/* Sovereign Provenance Verifier Input & Action */}
                    <form onSubmit={handleVerifyImageLeak} className="p-5 rounded-2xl bg-black/40 border border-white/[0.08] space-y-4">
                      <div>
                        <label className="text-xs font-mono text-cyan-400 uppercase tracking-wider block mb-1.5 font-bold flex items-center justify-between">
                          <span>Confirm Extracted Signature Hash</span>
                          <span className="text-[10px] text-slate-400 font-normal">Read from Loupe / Canvas</span>
                        </label>
                        <input
                          type="text"
                          value={manualHashInput}
                          onChange={(e) => setManualHashInput(e.target.value)}
                          placeholder="e.g. 7f9a12b... or full 32-character hash"
                          className="w-full px-4 py-2.5 rounded-xl bg-black border border-white/[0.12] focus:border-cyan-500 text-white font-mono text-sm focus:outline-none transition-colors"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={analyzingImage || (!manualHashInput.trim() && !imagePreviewUrl)}
                        className="w-full py-3 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all shadow-[0_0_20px_rgba(6,182,212,0.3)] cursor-pointer"
                      >
                        <RefreshCw className={`w-4 h-4 ${analyzingImage ? 'animate-spin' : ''}`} />
                        <span>{analyzingImage ? 'Matching Sovereign DB...' : 'Query Sovereign Database & Prove Leak'}</span>
                      </button>
                    </form>
                  </div>
                </div>

                {/* Candidate Provenance Dossier Card (Real Sovereign Match) */}
                {opticalDossier && opticalDossier.dossier && (
                  <div className="p-6 rounded-2xl bg-emerald-950/20 border-2 border-emerald-500/50 shadow-[0_0_35px_rgba(16,185,129,0.15)] animate-in fade-in duration-300 space-y-6">
                    <div className="flex flex-col md:flex-row items-start md:items-center justify-between pb-4 border-b border-emerald-500/30 gap-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400">
                          <CheckCircle className="w-6 h-6" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="text-base font-black text-white tracking-wide">
                              LEAK PROVENANCE CRYPTOGRAPHICALLY CONFIRMED
                            </h3>
                            <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase bg-emerald-900/60 text-emerald-300 border border-emerald-700">
                              HMAC-SHA256 AUTHENTIC
                            </span>
                          </div>
                          <p className="text-xs text-emerald-400 font-mono mt-0.5">
                            Hash: {opticalDossier.dossier.fingerprint_hash}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleCopyLegalEvidence(opticalDossier.dossier, opticalDossier.incidents)}
                          className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy Legal Dossier</span>
                        </button>
                        {opticalDossier.dossier.ip_address && (
                          <button
                            onClick={() => handleBanCandidateIp(opticalDossier.dossier.ip_address)}
                            className="px-3 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>Ban Candidate IP</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Candidate Identity Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 p-4 rounded-xl bg-black/40 border border-emerald-500/20 text-xs">
                      <div>
                        <span className="text-[10px] font-mono uppercase text-slate-400 block">Candidate Legal Name</span>
                        <span className="text-sm font-bold text-white block mt-0.5">
                          {opticalDossier.dossier.studentProfile?.full_name || opticalDossier.dossier.user_identifier || 'Student'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-mono uppercase text-slate-400 block">Roll / App Number</span>
                        <span className="text-sm font-mono font-bold text-cyan-300 block mt-0.5">
                          {opticalDossier.dossier.studentProfile?.roll_number || opticalDossier.dossier.studentProfile?.application_number || 'N/A'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-mono uppercase text-slate-400 block">Registered Email</span>
                        <span className="text-sm font-mono text-slate-200 block truncate mt-0.5">
                          {opticalDossier.dossier.studentProfile?.email || 'N/A'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-mono uppercase text-slate-400 block">Registered Phone</span>
                        <span className="text-sm font-mono text-slate-200 block mt-0.5">
                          {opticalDossier.dossier.studentProfile?.phone || 'N/A'}
                        </span>
                      </div>
                    </div>

                    {/* Leak Environmental Telemetry */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs font-mono">
                      <div className="p-3 rounded-xl bg-black/40 border border-white/5">
                        <span className="text-[10px] uppercase text-slate-400 block">Originating Route / Exam</span>
                        <span className="font-bold text-white block mt-0.5 truncate">{opticalDossier.dossier.route_path}</span>
                      </div>
                      <div className="p-3 rounded-xl bg-black/40 border border-white/5">
                        <span className="text-[10px] uppercase text-slate-400 block">Client IP Address</span>
                        <span className="font-bold text-emerald-400 block mt-0.5">{opticalDossier.dossier.ip_address}</span>
                      </div>
                      <div className="p-3 rounded-xl bg-black/40 border border-white/5">
                        <span className="text-[10px] uppercase text-slate-400 block">Timestamp of Capture</span>
                        <span className="text-slate-300 block mt-0.5">
                          {new Date(opticalDossier.dossier.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                        </span>
                      </div>
                    </div>

                    {/* Associated Incidents Log */}
                    {opticalDossier.incidents && opticalDossier.incidents.length > 0 && (
                      <div className="pt-3 border-t border-emerald-500/20">
                        <span className="text-xs font-bold text-amber-400 uppercase tracking-wider block mb-2">
                          ⚠️ Prior Automated Capture & Leak Incidents ({opticalDossier.incidents.length})
                        </span>
                        <div className="space-y-2">
                          {opticalDossier.incidents.map((inc, i) => (
                            <div key={i} className="p-2.5 rounded-xl bg-amber-950/30 border border-amber-800/40 text-xs flex items-center justify-between font-mono">
                              <span className="text-amber-200 font-bold">{inc.incident_type}</span>
                              <span className="text-slate-400">IP: {inc.detected_ip}</span>
                              <span className="text-slate-400">{new Date(inc.created_at).toLocaleString('en-IN')} IST</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* SUB-TAB B: TEXT & CLIPBOARD STEGANOGRAPHY HUNTER */}
            {forensicSubTab === 'text' && (
              <div className="pt-6 space-y-6">
                <form onSubmit={handleDecodeSignature} className="space-y-4">
                  <div>
                    <label className="text-xs font-mono text-cyan-400 uppercase tracking-wider block mb-1.5 font-bold">
                      Paste Suspect Question Text or Extracted Signature Hash
                    </label>
                    <textarea
                      rows={5}
                      value={decodeInput}
                      onChange={(e) => setDecodeInput(e.target.value)}
                      placeholder="Paste leaked exam text, chat log snippet, or 32-character watermark signature hash..."
                      className="w-full px-4 py-3 rounded-xl bg-black border border-white/[0.12] text-white text-sm focus:outline-none focus:border-cyan-500 font-mono transition-colors"
                    />
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      type="submit"
                      disabled={decoding || !decodeInput.trim()}
                      className="px-6 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-bold uppercase tracking-wider flex items-center gap-2 transition-all shadow-[0_0_15px_rgba(6,182,212,0.3)] cursor-pointer"
                    >
                      <RefreshCw className={`w-4 h-4 ${decoding ? 'animate-spin' : ''}`} />
                      <span>{decoding ? 'Querying Sovereign Records...' : 'Decode & Prove Provenance'}</span>
                    </button>
                    {decodeResult && (
                      <button
                        type="button"
                        onClick={() => { setDecodeResult(null); setDecodeInput(''); }}
                        className="px-4 py-2 text-xs text-slate-400 hover:text-white cursor-pointer"
                      >
                        Clear Results
                      </button>
                    )}
                  </div>
                </form>

                {/* Candidate Dossier Match Card */}
                {decodeResult && decodeResult.dossier && (
                  <div className="p-6 rounded-2xl bg-emerald-950/20 border-2 border-emerald-500/50 shadow-[0_0_35px_rgba(16,185,129,0.15)] animate-in fade-in duration-300 space-y-6">
                    <div className="flex flex-col md:flex-row items-start md:items-center justify-between pb-4 border-b border-emerald-500/30 gap-3">
                      <div className="flex items-center gap-3">
                        <CheckCircle className="w-6 h-6 text-emerald-400" />
                        <div>
                          <h3 className="text-base font-black text-white">
                            TEXT STEGANOGRAPHY PROVENANCE VERIFIED
                          </h3>
                          <p className="text-xs text-emerald-400 font-mono mt-0.5">
                            Hash: {decodeResult.dossier.fingerprint_hash}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleCopyLegalEvidence(decodeResult.dossier, decodeResult.incidents)}
                          className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy Legal Dossier</span>
                        </button>
                        {decodeResult.dossier.ip_address && (
                          <button
                            onClick={() => handleBanCandidateIp(decodeResult.dossier.ip_address)}
                            className="px-3 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>Ban Candidate IP</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 p-4 rounded-xl bg-black/40 border border-emerald-500/20 text-xs">
                      <div>
                        <span className="text-[10px] font-mono uppercase text-slate-400 block">Candidate Legal Name</span>
                        <span className="text-sm font-bold text-white block mt-0.5">
                          {decodeResult.dossier.studentProfile?.full_name || decodeResult.dossier.user_identifier || 'Student'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-mono uppercase text-slate-400 block">Roll / App Number</span>
                        <span className="text-sm font-mono font-bold text-cyan-300 block mt-0.5">
                          {decodeResult.dossier.studentProfile?.roll_number || decodeResult.dossier.studentProfile?.application_number || 'N/A'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-mono uppercase text-slate-400 block">Client IP Address</span>
                        <span className="text-sm font-mono text-emerald-400 block mt-0.5">
                          {decodeResult.dossier.ip_address}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-mono uppercase text-slate-400 block">Originating Route</span>
                        <span className="text-sm font-mono text-slate-200 block truncate mt-0.5">
                          {decodeResult.dossier.route_path}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* SUB-TAB C: LIVE WATERMARK REGISTRY & AUDIT STREAM */}
            {forensicSubTab === 'registry' && (
              <div className="pt-6 space-y-6">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
                    <Database className="w-4 h-4 text-cyan-400" />
                    Live Sovereign Watermarks Issued (Supabase DB)
                  </h3>
                  <button
                    onClick={loadForensicRegistry}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs text-slate-300 transition-colors cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingRegistry ? 'animate-spin' : ''}`} />
                    <span>Sync Registry</span>
                  </button>
                </div>

                {recentWatermarks.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-8">
                    No active watermark tokens registered in database yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-white/[0.08]">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-black/60 text-slate-400 uppercase font-mono text-[10px] border-b border-white/[0.08]">
                        <tr>
                          <th className="px-4 py-3">Timestamp (IST)</th>
                          <th className="px-4 py-3">Candidate / User</th>
                          <th className="px-4 py-3">Role</th>
                          <th className="px-4 py-3">Route Path</th>
                          <th className="px-4 py-3">IP Address</th>
                          <th className="px-4 py-3">Signature Hash</th>
                          <th className="px-4 py-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.08] font-mono">
                        {recentWatermarks.map((wm) => (
                          <tr key={wm.id} className="hover:bg-[#090D16]/40 transition-colors">
                            <td className="px-4 py-3 text-slate-400">
                              {new Date(wm.created_at).toLocaleTimeString('en-IN')}
                            </td>
                            <td className="px-4 py-3 text-white font-bold">
                              {wm.user_identifier || wm.user_id}
                            </td>
                            <td className="px-4 py-3 text-cyan-400 uppercase text-[10px]">
                              {wm.user_role}
                            </td>
                            <td className="px-4 py-3 text-slate-300 max-w-[150px] truncate">
                              {wm.route_path}
                            </td>
                            <td className="px-4 py-3 text-emerald-400">
                              {wm.ip_address}
                            </td>
                            <td className="px-4 py-3 text-cyan-300">
                              {wm.fingerprint_hash?.slice(0, 16)}...
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                onClick={() => {
                                  setManualHashInput(wm.fingerprint_hash);
                                  setForensicSubTab('photo');
                                  toast.info(`Hash loaded into Optical Analyzer: ${wm.fingerprint_hash.slice(0, 12)}...`);
                                }}
                                className="px-2.5 py-1 rounded bg-cyan-500/20 hover:bg-cyan-500/40 text-cyan-300 text-[10px] font-bold uppercase transition-colors cursor-pointer"
                              >
                                Analyze
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Manual Ban Modal */}
      {showBanModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="glass-card rounded-2xl p-6 max-w-md w-full border border-white/[0.08] space-y-4">
            <h3 className="text-lg font-bold text-white">Manually Ban IP Address</h3>
            <div className="space-y-3">
              <div>
                <label className="text-xs text-slate-400 block mb-1">IP Address</label>
                <input
                  type="text"
                  placeholder="e.g. 192.168.1.100"
                  value={newIp}
                  onChange={(e) => setNewIp(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090D16] border border-white/[0.08] text-white text-sm focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">Ban Reason</label>
                <input
                  type="text"
                  placeholder="e.g. Malicious scanning attempt"
                  value={banReason}
                  onChange={(e) => setBanReason(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090D16] border border-white/[0.08] text-white text-sm focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                onClick={() => setShowBanModal(false)}
                className="px-4 py-2 text-sm font-medium text-slate-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                onClick={handleManualBan}
                className="px-4 py-2 text-sm font-medium bg-red-600 hover:bg-red-500 text-white rounded-lg"
              >
                Ban IP Address
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
