/**
 * HRTA Portal — Centralized Proctoring Warning & Escalation Engine
 * 
 * Implements a deterministic 5-state hysteresis machine:
 * NOMINAL -> CANDIDATE -> SUSTAINED -> WARNED -> COOLDOWN -> ESCALATED
 * 
 * Features:
 * 1. Configurable temporal thresholds per detector (candidate duration, persistence, cooldown, recovery)
 * 2. Deduplication & frame-by-frame spam suppression
 * 3. Bounded ring buffers for activeWarnings and warningHistory (prevents memory leaks)
 * 4. Distinct handling for immediate security breaches (fullscreen, tab-switch) vs sensory deviations (gaze, face)
 */

export const WarningState = {
  NOMINAL: 'NOMINAL',
  CANDIDATE: 'CANDIDATE',
  SUSTAINED: 'SUSTAINED',
  WARNED: 'WARNED',
  COOLDOWN: 'COOLDOWN',
  ESCALATED: 'ESCALATED'
};

const DEFAULT_EVENT_PROFILES = {
  // Immediate critical security events (instant alert with 2s debounce to prevent render thrashing)
  SCREEN_SHARE_STOPPED: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  SCREEN_SHARE_INVALID_SOURCE: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  FULLSCREEN_EXIT: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  FULLSCREEN_EXITED_UFM: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  TAB_SWITCH: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  TAB_SWITCH_UFM: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  TAB_VISIBILITY_LOST: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },

  // Sensory multi-face & absence (real-time responsiveness)
  MULTIPLE_FACES: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  MULTIPLE_FACES_DETECTED: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  MULTIPLE_PERSONS_UFM: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  MULTIPLE_PERSON_DETECTED: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  NO_FACE_DETECTED: { sustainedDurationSec: 0.5, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15 },
  FACE_MISSING: { sustainedDurationSec: 0.5, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15 },
  NO_FACE_DETECTED_UFM: { sustainedDurationSec: 0.5, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15 },
  FACE_NOT_VISIBLE: { sustainedDurationSec: 0.5, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15 },

  // Posture, unwanted head movements & stealth downward eye gaze (real-time warning)
  SUSPICIOUS_EYE_GAZE: { sustainedDurationSec: 0.3, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15 },
  LOOKING_AWAY: { sustainedDurationSec: 0.4, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15 },
  LOOKING_AWAY_LEFT: { sustainedDurationSec: 0.4, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15 },
  LOOKING_AWAY_RIGHT: { sustainedDurationSec: 0.4, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15 },
  LOOKING_AWAY_UP: { sustainedDurationSec: 0.4, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15 },
  LOOKING_LEFT: { sustainedDurationSec: 0.4, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15 },
  LOOKING_RIGHT: { sustainedDurationSec: 0.4, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15 },
  HEAD_LEFT: { sustainedDurationSec: 0.4, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15 },
  HEAD_RIGHT: { sustainedDurationSec: 0.4, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15 },
  HEAD_UP: { sustainedDurationSec: 0.4, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15 },
  HEAD_DOWN: { sustainedDurationSec: 12.0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 30 },
  LOOKING_DOWN: { sustainedDurationSec: 12.0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 30 },
  SUSPICIOUS_PROLONGED_HEAD_DOWN: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },

  // Device & audio & rapid movement (real-time warning on detection)
  MOBILE_PHONE_SUSPECTED: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  POSSIBLE_MOBILE_PHONE: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  HAND_MOVEMENT: { sustainedDurationSec: 0.5, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15 },
  AUDIO_ACTIVITY: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  VOICE_DETECTED: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  SPEECH_DETECTED: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  SUSPICIOUS_AUDIO_DETECTED: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  RAPID_FACE_MOVEMENT: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  SIGNIFICANT_BODY_MOVEMENT: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  BLACK_SCREEN_OBSTRUCTED_UFM: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  CAMERA_BLOCKED: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  CAMERA_BLOCKED_OR_BLACK: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },
  CAMERA_FEED_BLANK: { sustainedDurationSec: 0, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 15, immediate: true },

  // Default fallback profile (responsive 2s cooldown)
  DEFAULT: { sustainedDurationSec: 0.5, cooldownSec: 2, recoveryClearSec: 1.5, escalationSec: 20 }
};

export class WarningEngine {
  constructor({
    onWarningTriggered = () => {},
    onWarningCandidate = () => {},
    onWarningResolved = () => {},
    onWarningEscalated = () => {},
    customProfiles = {},
    maxActiveWarnings = 20,
    maxWarningHistory = 50
  } = {}) {
    this.onWarningTriggered = onWarningTriggered;
    this.onWarningCandidate = onWarningCandidate;
    this.onWarningResolved = onWarningResolved;
    this.onWarningEscalated = onWarningEscalated;

    this.profiles = { ...DEFAULT_EVENT_PROFILES, ...customProfiles };
    this.maxActiveWarnings = maxActiveWarnings;
    this.maxWarningHistory = maxWarningHistory;

    this.eventCounts = new Map();
    this.activeWarnings = [];
    this.warningHistory = [];

    // State machine per event key: Map<eventType, StateRecord>
    this.detectorStates = new Map();
  }

  getProfile(eventType) {
    const key = String(eventType || '').toUpperCase();
    return this.profiles[key] || this.profiles.DEFAULT;
  }

  getStateRecord(eventType) {
    const key = String(eventType || '').toUpperCase();
    if (!this.detectorStates.has(key)) {
      this.detectorStates.set(key, {
        state: WarningState.NOMINAL,
        candidateStartTime: null,
        lastActiveTime: null,
        warnedTime: null,
        cooldownStartTime: null,
        continuousDuration: 0,
        escalated: false,
        lastCandidate: null
      });
    }
    return this.detectorStates.get(key);
  }

  /**
   * Process candidate detection from any proctoring detector.
   * Central decision point: candidates are filtered, sustained conditions are confirmed,
   * cooldowns are respected, and duplicate frame spam is strictly suppressed.
   */
  processCandidate(rawEvent = {}) {
    const rawType = String(rawEvent.eventType || rawEvent.type || rawEvent.event_type || 'GENERAL_EVENT').toUpperCase();
    const now = Date.now();
    const profile = this.getProfile(rawType);
    const record = this.getStateRecord(rawType);

    record.lastActiveTime = now;
    record.lastCandidate = rawEvent;

    // 1. Immediate events bypass candidate delay
    if (profile.immediate) {
      if (record.state === WarningState.COOLDOWN) {
        const elapsedSinceCooldown = (now - (record.cooldownStartTime || now)) / 1000;
        if (elapsedSinceCooldown < profile.cooldownSec) {
          // Suppress during cooldown window
          return null;
        }
      }
      return this._issueWarning(rawType, rawEvent, profile, record);
    }

    // 2. State Machine Transitions
    switch (record.state) {
      case WarningState.NOMINAL:
        record.state = WarningState.CANDIDATE;
        record.candidateStartTime = now;
        record.continuousDuration = 0;
        record.escalated = false;
        this.onWarningCandidate?.({
          type: rawType,
          state: WarningState.CANDIDATE,
          timestamp: new Date(now).toISOString(),
          candidate: rawEvent
        });
        return null;

      case WarningState.CANDIDATE: {
        const candidateDurationSec = Math.max(0, (now - record.candidateStartTime) / 1000);
        record.continuousDuration = candidateDurationSec;

        if (candidateDurationSec >= profile.sustainedDurationSec) {
          record.state = WarningState.SUSTAINED;
          return this._issueWarning(rawType, rawEvent, profile, record);
        }
        return null;
      }

      case WarningState.COOLDOWN: {
        const elapsedSinceWarned = (now - (record.warnedTime || now)) / 1000;
        record.continuousDuration += (rawEvent.deltaSec || 0.1);

        // Check for escalation if condition remains active past escalation duration
        if (!record.escalated && elapsedSinceWarned >= profile.escalationSec) {
          record.escalated = true;
          record.state = WarningState.ESCALATED;
          return this._escalateWarning(rawType, rawEvent, profile, record);
        }

        // Check if cooldown window has expired while anomaly is still ongoing
        if (elapsedSinceWarned >= profile.cooldownSec) {
          // Re-warn with incremented strike/count if condition is stubbornly persistent
          return this._issueWarning(rawType, rawEvent, profile, record);
        }

        // Suppressed during active cooldown
        return null;
      }

      case WarningState.ESCALATED:
        // Once escalated, remain silent until candidate clears
        return null;

      default:
        return null;
    }
  }

  /**
   * Signal from detector that sensory data is clean / nominal.
   * If condition has cleared for >= recoveryClearSec, transition back to NOMINAL.
   */
  processNominal(eventType) {
    const rawType = String(eventType || '').toUpperCase();
    const record = this.detectorStates.get(rawType);
    if (!record || record.state === WarningState.NOMINAL) return;

    const now = Date.now();
    const profile = this.getProfile(rawType);
    const timeSinceLastActive = (now - (record.lastActiveTime || now)) / 1000;

    if (timeSinceLastActive >= profile.recoveryClearSec) {
      const previousState = record.state;
      record.state = WarningState.NOMINAL;
      record.candidateStartTime = null;
      record.cooldownStartTime = null;
      record.continuousDuration = 0;
      record.escalated = false;

      // Auto-remove cleared active warning
      this.activeWarnings = this.activeWarnings.filter(w => w.type !== rawType);

      this.onWarningResolved?.({
        type: rawType,
        previousState,
        resolvedAt: new Date(now).toISOString()
      });
    }
  }

  /**
   * Issue verified warning and transition to COOLDOWN.
   */
  _issueWarning(rawType, rawEvent, profile, record) {
    const now = Date.now();
    const currentCount = (this.eventCounts.get(rawType) || 0) + 1;
    this.eventCounts.set(rawType, currentCount);

    const severity = this._determineSeverity(rawType, currentCount, rawEvent.confidence);
    const message = rawEvent.message || this._generateMessage(rawType, currentCount, severity);

    const warning = {
      warning_id: `warn_${now}_${Math.random().toString(36).substr(2, 6)}`,
      event_id: rawEvent.id || `evt_${now}`,
      type: rawType,
      severity,
      message,
      count: currentCount,
      technical_or_behavioral: rawEvent.technical_or_behavioral || this._classifyType(rawType),
      confidence: rawEvent.confidence ?? null,
      metadata: rawEvent.metadata || {},
      shown_at: new Date(now).toISOString(),
      acknowledged_at: null,
      continuousDurationSec: Number(record.continuousDuration.toFixed(1))
    };

    // Update state to COOLDOWN
    record.state = WarningState.COOLDOWN;
    record.warnedTime = now;
    record.cooldownStartTime = now;

    // Bounded Ring Buffer insertion
    this._pushBounded(this.activeWarnings, warning, this.maxActiveWarnings);
    this._pushBounded(this.warningHistory, warning, this.maxWarningHistory);

    // Trigger callback
    this.onWarningTriggered(warning);
    return warning;
  }

  _escalateWarning(rawType, rawEvent, profile, record) {
    const now = Date.now();
    const warning = {
      warning_id: `warn_esc_${now}_${Math.random().toString(36).substr(2, 6)}`,
      type: rawType,
      severity: 'CRITICAL',
      message: `PERSISTENT SECURITY VIOLATION: Continuous ${rawType.replace(/_/g, ' ')} detected exceeding ${profile.escalationSec}s. Invigilator alerted.`,
      count: (this.eventCounts.get(rawType) || 1),
      technical_or_behavioral: 'behavioral',
      confidence: 0.98,
      metadata: { ...rawEvent.metadata, escalated: true, durationSec: record.continuousDuration },
      shown_at: new Date(now).toISOString(),
      acknowledged_at: null
    };

    this._pushBounded(this.warningHistory, warning, this.maxWarningHistory);
    this.onWarningEscalated?.(warning);
    this.onWarningTriggered(warning);
    return warning;
  }

  /**
   * Safe FIFO bounded array insertion
   */
  _pushBounded(arr, item, limit) {
    arr.push(item);
    while (arr.length > limit) {
      arr.shift();
    }
  }

  /**
   * Backward-compatible direct event entry (routes through candidate state machine)
   */
  processEvent(event = {}) {
    return this.processCandidate(event);
  }

  _determineSeverity(type, count, confidence = 0.8) {
    if (type === 'SCREEN_SHARE_STOPPED' || type === 'SCREEN_SHARE_INVALID_SOURCE') {
      return 'CRITICAL';
    }
    if (type === 'MULTIPLE_FACES' || type === 'MULTIPLE_PERSONS_UFM' || type === 'MULTIPLE_PERSON_DETECTED') {
      return count >= 2 ? 'CRITICAL' : 'HIGH';
    }
    if (type === 'MOBILE_PHONE_SUSPECTED' || type === 'POSSIBLE_MOBILE_PHONE') {
      return count >= 2 ? 'HIGH' : (confidence >= 0.85 ? 'HIGH' : 'MEDIUM');
    }
    if (type === 'FULLSCREEN_EXIT' || type === 'FULLSCREEN_EXITED_UFM') {
      if (count >= 3) return 'HIGH';
      if (count === 2) return 'MEDIUM';
      return 'LOW';
    }
    if (type === 'TAB_SWITCH' || type === 'TAB_SWITCH_UFM' || type === 'TAB_VISIBILITY_LOST') {
      if (count >= 3) return 'HIGH';
      if (count === 2) return 'MEDIUM';
      return 'LOW';
    }
    if (type === 'FACE_MISSING' || type === 'NO_FACE_DETECTED_UFM' || type === 'FACE_NOT_VISIBLE') {
      if (count >= 4) return 'HIGH';
      if (count >= 2) return 'MEDIUM';
      return 'LOW';
    }
    if (type === 'BLACK_SCREEN_OBSTRUCTED_UFM' || type === 'CAMERA_BLOCKED') {
      return count >= 2 ? 'HIGH' : 'MEDIUM';
    }
    if (type.includes('NETWORK') || type.includes('DEVICE_LOST') || type.includes('FROZEN')) {
      return 'MEDIUM';
    }
    return 'LOW';
  }

  _classifyType(type) {
    if (/(NETWORK|DEVICE|FROZEN|HEARTBEAT|CONNECT)/i.test(type)) {
      return 'technical';
    }
    return 'behavioral';
  }

  _generateMessage(type, count, severity) {
    switch (type) {
      case 'SCREEN_SHARE_STOPPED':
        return 'Mandatory screen sharing has stopped. Please restore your entire screen sharing immediately to continue the exam.';
      case 'SCREEN_SHARE_INVALID_SOURCE':
        return 'Invalid screen share source. You must share your entire screen, not an individual application window or tab.';
      case 'MULTIPLE_FACES':
      case 'MULTIPLE_PERSONS_UFM':
      case 'MULTIPLE_PERSON_DETECTED':
        return `Security Warning: Multiple persons (${count}x) detected in camera view. Ensure you remain alone during the examination.`;
      case 'MOBILE_PHONE_SUSPECTED':
      case 'POSSIBLE_MOBILE_PHONE':
        return 'Prohibited Device Notice: Potential electronic device detected in the camera frame. Please keep all unauthorized items away.';
      case 'FULLSCREEN_EXIT':
      case 'FULLSCREEN_EXITED_UFM':
        return `Fullscreen Notice (Strike #${count}): Fullscreen mode was exited. Please remain in fullscreen mode.`;
      case 'TAB_SWITCH':
      case 'TAB_SWITCH_UFM':
      case 'TAB_VISIBILITY_LOST':
        return `Exam Window Notice (Strike #${count}): Tab switching or backgrounding detected. Focus strictly on your examination screen.`;
      case 'FACE_MISSING':
      case 'NO_FACE_DETECTED_UFM':
      case 'FACE_NOT_VISIBLE':
        return 'Camera Warning: Your face is not clearly visible in the camera frame. Please center yourself in front of the lens.';
      case 'BLACK_SCREEN_OBSTRUCTED_UFM':
      case 'CAMERA_BLOCKED':
        return 'Camera Alert: Camera lens appears obstructed or too dark. Please ensure your webcam is uncovered and well lit.';
      case 'HEAD_ORIENTATION':
      case 'LOOKING_AWAY_UFM':
      case 'LOOKING_AWAY':
        return 'Gaze Notice: Prolonged looking away from the screen detected. Please focus on the exam questions.';
      default:
        return `Proctoring Notice (${type.replace(/_/g, ' ')}): Unusual activity recorded. Please adhere to the examination security guidelines.`;
    }
  }

  acknowledgeWarning(warningId) {
    const w = this.activeWarnings.find(item => item.warning_id === warningId);
    if (w) {
      w.acknowledged_at = new Date().toISOString();
      this.activeWarnings = this.activeWarnings.filter(item => item.warning_id !== warningId);
    }
  }

  clearActiveWarnings() {
    this.activeWarnings = [];
  }

  reset() {
    this.detectorStates.clear();
    this.activeWarnings = [];
    this.eventCounts.clear();
  }
}

export default WarningEngine;
