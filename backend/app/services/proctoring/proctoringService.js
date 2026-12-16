/**
 * HRTA Portal — Real-Time Proctoring & Security Service Abstraction
 * Handles proctoring event normalization, authoritative risk scoring, timeline generation, and warning triggers.
 */

class ProctoringService {
  constructor() {}

  normalizeEvent(raw = {}) {
    const eventType = String(raw.eventType || raw.type || raw.event_type || 'PROCTORING_EVENT').trim().toUpperCase();
    const rawConf = raw.confidence !== undefined && raw.confidence !== null
      ? raw.confidence
      : raw.confidenceScore;
    const parsedConf = rawConf !== undefined && rawConf !== null && rawConf !== '' ? Number(rawConf) : null;
    const confidence = parsedConf !== null && Number.isFinite(parsedConf)
      ? Math.max(0, Math.min(1, parsedConf))
      : null;

    return {
      id: raw.id || raw._id || null,
      event_type: eventType,
      confidence,
      severity: String(raw.severity || raw.level || this.inferSeverity(eventType, confidence)).toUpperCase(),
      metadata: raw.metadata || raw.payload || raw.details || {},
      technical_or_behavioral: raw.technical_or_behavioral || this.classifyEventType(eventType),
      timestamp: raw.timestamp || raw.ts || raw.occurred_at || new Date().toISOString(),
      duration: Number(raw.duration || raw.duration_seconds || 0),
      source: raw.source || 'client-proctoring',
      review_status: raw.review_status || null,
      admin_notes: raw.admin_notes || null
    };
  }

  inferSeverity(eventType, confidence = null) {
    const effectiveConfidence = confidence !== null && Number.isFinite(Number(confidence)) ? Number(confidence) : 1;
    if (/(SCREEN_SHARE_STOPPED|SCREEN_SHARE_INVALID)/i.test(eventType)) {
      return 'CRITICAL';
    }
    if (/(PHONE|MULTIPLE_PERSON|MULTIPLE_FACE|CAMERA_OBSTRUCTED|CAMERA_BLOCKED|FACE_OBSTRUCTION)/i.test(eventType)) {
      return effectiveConfidence >= 0.8 ? 'HIGH' : 'MEDIUM';
    }
    if (/(FULLSCREEN_EXIT|TAB_SWITCH|TAB_HIDDEN|PROLONGED_LOOK_AWAY|FACE_NOT_VISIBLE|FACE_MISSING|HAND_MOVEMENT)/i.test(eventType)) {
      return effectiveConfidence >= 0.8 ? 'MEDIUM' : 'LOW';
    }
    if (/(MIC|AUDIO|NETWORK|DEVICE_LOST|BLACK_SCREEN|FROZEN_VIDEO)/i.test(eventType)) {
      return 'MEDIUM';
    }
    return 'LOW';
  }

  classifyEventType(eventType) {
    if (/(network|device_lost|device_restored|heartbeat|connect)/i.test(eventType)) {
      return 'technical';
    }
    return 'behavioral';
  }

  /**
   * Authoritative Server-Side Risk Score Calculation & Breakdown
   */
  calculateRiskScore(events = []) {
    const normalizedEvents = events.map((event) => this.normalizeEvent(event));

    const weights = {
      // High/Critical Behavioral Anomaly
      MULTIPLE_FACES: 35,
      MULTIPLE_FACES_DETECTED: 35,
      MULTIPLE_PERSONS_UFM: 35,
      MULTIPLE_PERSON_DETECTED: 35,
      MOBILE_PHONE_SUSPECTED: 30,
      MOBILE_PHONE_DETECTED: 30,
      POSSIBLE_MOBILE_PHONE: 30,
      SCREEN_SHARE_STOPPED: 25,
      SCREEN_SHARE_INVALID_SOURCE: 25,
      DEVTOOLS_OPEN: 30,

      // Moderate Behavioral Anomaly
      FULLSCREEN_EXIT: 15,
      FULLSCREEN_EXITED_UFM: 15,
      TAB_SWITCH: 15,
      TAB_SWITCH_UFM: 15,
      TAB_HIDDEN: 15,
      WINDOW_BLUR_UFM: 10,
      FACE_LOST: 15,
      FACE_MISSING: 15,
      FACE_NOT_VISIBLE: 15,
      NO_FACE_DETECTED_UFM: 15,
      FACE_OBSTRUCTION: 18,
      HAND_MOVEMENT: 12,
      CAMERA_OBSTRUCTED: 18,
      CAMERA_BLOCKED: 18,
      BLACK_SCREEN_OBSTRUCTED_UFM: 18,
      BLACK_SCREEN_DETECTED: 18,
      PROLONGED_LOOK_AWAY: 12,
      LOOKING_AWAY_UFM: 12,
      AUDIO_NOISE: 10,
      POSSIBLE_MULTIPLE_VOICE: 15,

      // Technical Events (Lower risk contribution)
      DEVICE_LOST: 5,
      DEVICE_MUTED: 3,
      FROZEN_VIDEO_FEED: 10,
      NETWORK_INTERRUPTION: 0,
      NETWORK_OFFLINE: 0
    };

    // Aggregate category counts
    const categories = {
      faceEvents: 0,
      multipleFaceEvents: 0,
      phoneEvents: 0,
      movementEvents: 0,
      fullscreenEvents: 0,
      focusEvents: 0,
      cameraEvents: 0,
      screenEvents: 0,
      networkEvents: 0,
      otherEvents: 0
    };

    let totalPoints = 0;

    normalizedEvents.forEach((evt) => {
      const reviewStatus = String(evt.review_status || evt.metadata?.review_status || '').toUpperCase();
      if (reviewStatus === 'CLEARED_FALSE_POSITIVE' || reviewStatus === 'DISMISSED' || reviewStatus === 'APPROVED') {
        return;
      }
      const type = evt.event_type;
      const weight = weights[type] !== undefined ? weights[type] : 8;
      const confidence = evt.confidence !== null && Number.isFinite(evt.confidence) ? evt.confidence : 1;
      
      // Technical events do not contribute to cheating risk score
      if (evt.technical_or_behavioral === 'technical') {
        categories.networkEvents++;
      } else if (type.includes('MULTIPLE_FACE') || type.includes('MULTIPLE_PERSON')) {
        categories.multipleFaceEvents++;
        totalPoints += weight * confidence;
      } else if (type.includes('PHONE') || type.includes('OBJECT')) {
        categories.phoneEvents++;
        totalPoints += weight * confidence;
      } else if (type.includes('FACE')) {
        categories.faceEvents++;
        totalPoints += weight * confidence;
      } else if (type.includes('LOOK') || type.includes('HEAD') || type.includes('MOVEMENT')) {
        categories.movementEvents++;
        totalPoints += weight * confidence;
      } else if (type.includes('FULLSCREEN')) {
        categories.fullscreenEvents++;
        totalPoints += weight * confidence;
      } else if (type.includes('TAB') || type.includes('BLUR') || type.includes('FOCUS')) {
        categories.focusEvents++;
        totalPoints += weight * confidence;
      } else if (type.includes('SCREEN_SHARE')) {
        categories.screenEvents++;
        totalPoints += weight * confidence;
      } else if (type.includes('CAMERA') || type.includes('BLACK_SCREEN') || type.includes('DEVICE')) {
        categories.cameraEvents++;
        totalPoints += weight * confidence;
      } else {
        categories.otherEvents++;
        totalPoints += weight * confidence;
      }
    });

    const riskScore = Math.min(100, Math.round(totalPoints));

    let riskLevel = 'LOW';
    if (riskScore >= 75) riskLevel = 'CRITICAL';
    else if (riskScore >= 50) riskLevel = 'HIGH';
    else if (riskScore >= 25) riskLevel = 'MEDIUM';

    return {
      riskScore,
      riskLevel,
      totalEvents: normalizedEvents.length,
      categories
    };
  }

  /**
   * Generates a complete chronological audit timeline and AI analytical summary
   */
  generatePostExamReport(events = [], examDetails = {}, studentDetails = {}) {
    const normalizedEvents = events.map((event) => this.normalizeEvent(event));
    const riskAnalysis = this.calculateRiskScore(normalizedEvents);

    // Build timeline sorted chronologically
    const timeline = normalizedEvents.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp)).map((evt, idx) => {
      const reviewStatus = String(evt.review_status || evt.metadata?.review_status || '').toUpperCase();
      const isCleared = reviewStatus === 'CLEARED_FALSE_POSITIVE' || reviewStatus === 'DISMISSED' || reviewStatus === 'APPROVED';
      const multiplier = evt.confidence !== null && Number.isFinite(evt.confidence) ? evt.confidence : 1;
      const riskContribution = (isCleared || evt.technical_or_behavioral === 'technical') ? 0 : Math.round(multiplier * (evt.severity === 'CRITICAL' ? 25 : evt.severity === 'HIGH' ? 15 : evt.severity === 'MEDIUM' ? 8 : 2));
      return {
        id: evt.id || `event_${idx + 1}`,
        timestamp: evt.timestamp,
        event_type: evt.event_type,
        detector: evt.metadata?.detector || 'sensor-vision',
        severity: evt.severity,
        confidence: evt.confidence !== null && Number.isFinite(evt.confidence) ? Math.round(evt.confidence * 100) : null,
        duration_seconds: evt.duration || evt.metadata?.duration || 0,
        risk_contribution: riskContribution,
        technical_or_behavioral: evt.technical_or_behavioral,
        metadata: evt.metadata,
        review_status: evt.review_status || ((evt.severity === 'HIGH' || evt.severity === 'CRITICAL') ? 'REVIEW_REQUIRED' : 'AUTO_LOGGED'),
        admin_notes: evt.admin_notes || null
      };
    });

    // High risk review items
    const highRiskItems = timeline.filter(t => t.severity === 'HIGH' || t.severity === 'CRITICAL');

    // Review Summary (client telemetry is strictly a human-review risk signal, never automatic disqualification)
    const aiAnalysis = {
      totalRecordedEvents: normalizedEvents.length,
      summaryText: `The proctoring engine recorded ${normalizedEvents.length} client telemetry signal(s) during the examination. ${highRiskItems.length > 0 ? `${highRiskItems.length} signal(s) queued for human invigilator review.` : 'All signals were low-to-medium severity with nominal session continuity.'}`,
      requiresAdminReview: highRiskItems.length > 0,
      autoDisqualified: false,
      highestRiskEvents: highRiskItems.slice(0, 5),
      trustModelNotice: 'Client-side telemetry is treated as a reviewable risk signal, never standalone proof. Poor lighting, shared rooms, or accessibility accommodations can cause false positives; human review is required before any disciplinary action.'
    };

    return {
      exam: {
        id: examDetails.id,
        title: examDetails.title || 'Examination'
      },
      student: {
        id: studentDetails.id,
        name: studentDetails.full_name || 'Candidate',
        applicationId: studentDetails.application_id || studentDetails.id
      },
      proctoringSummary: {
        overallRisk: riskAnalysis.riskScore,
        riskLevel: riskAnalysis.riskLevel,
        totalEvents: riskAnalysis.totalEvents,
        categories: riskAnalysis.categories,
        status: highRiskItems.length > 0 ? 'REVIEW_REQUIRED' : 'NOMINAL_REVIEW',
        autoDisqualificationEnabled: false
      },
      aiAnalysis,
      timeline,
      generatedAt: new Date().toISOString()
    };
  }

  generateWarningMessage(eventType, count = 1) {
    switch (eventType) {
      case 'TAB_SWITCH':
      case 'TAB_HIDDEN':
      case 'TAB_SWITCH_UFM':
        return `Warning! Tab switching detected ${count} time(s). Please focus exclusively on your exam screen.`;
      case 'FULLSCREEN_EXIT':
      case 'FULLSCREEN_EXITED_UFM':
        return `Attention! You have exited full-screen mode. Please re-enter full-screen immediately.`;
      case 'SCREEN_SHARE_STOPPED':
        return `Critical Alert! Screen sharing has stopped. You must share your entire screen to continue the exam.`;
      case 'SCREEN_SHARE_INVALID_SOURCE':
        return `Invalid screen share. Entire computer screen share is mandatory.`;
      case 'FACE_LOST':
      case 'FACE_MISSING':
      case 'FACE_NOT_VISIBLE':
      case 'NO_FACE_DETECTED_UFM':
        return `Camera Alert! Your face may not be visible. Please ensure your face remains in view.`;
      case 'FACE_OBSTRUCTION':
      case 'HAND_MOVEMENT':
        return `Camera Alert! Face obstruction or unusual hand movement near the camera was detected. Keep your face clearly visible.`;
      case 'MULTIPLE_FACES':
      case 'MULTIPLE_PERSON_DETECTED':
      case 'MULTIPLE_PERSONS_UFM':
        return `Security Alert! Multiple people were detected in the exam environment. Please remain alone during the exam.`;
      case 'MOBILE_PHONE_SUSPECTED':
      case 'MOBILE_PHONE_DETECTED':
      case 'POSSIBLE_MOBILE_PHONE':
        return `Please ensure unauthorized devices are away from your exam area.`;
      case 'AUDIO_NOISE':
      case 'POSSIBLE_MULTIPLE_VOICE':
        return `Microphone Alert! Unusual audio activity detected. Please maintain a silent testing environment.`;
      case 'CAMERA_OBSTRUCTED':
      case 'CAMERA_BLOCKED':
      case 'BLACK_SCREEN_OBSTRUCTED_UFM':
        return `Camera Alert! The camera may be obstructed or not usable. Please check the device camera.`;
      default:
        return `Proctoring Notice: Unusual activity recorded (${eventType}). Please continue your exam adherence.`;
    }
  }

  summarizeIncident(events = []) {
    const normalizedEvents = events.map((event) => this.normalizeEvent(event));
    const risk = this.calculateRiskScore(normalizedEvents);
    return {
      total_events: normalizedEvents.length,
      riskScore: risk.riskScore,
      riskLevel: risk.riskLevel,
      latest: normalizedEvents[normalizedEvents.length - 1] || null
    };
  }
}

export const proctoringService = new ProctoringService();
export default proctoringService;

