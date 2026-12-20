import React from 'react';

// A proportional rail for measured values. Unknown values stay unknown.
export default function AegisMeasure({ label, value, total, suffix = '' }) {
  const valid = value != null && total != null && Number.isFinite(Number(value)) &&
    Number.isFinite(Number(total)) && Number(total) > 0;
  const ratio = valid ? Math.max(0, Math.min(1, Number(value) / Number(total))) : 0;
  return (
    <div className="aegis-measure">
      <div className="aegis-measure-label"><span>{label}</span><span>{valid ? `${value}${suffix}` : '—'}</span></div>
      <div className="aegis-measure-track" role={valid ? 'meter' : undefined}
        aria-label={valid ? label : undefined} aria-valuemin={valid ? 0 : undefined}
        aria-valuemax={valid ? Number(total) : undefined} aria-valuenow={valid ? Math.max(0, Math.min(Number(total), Number(value))) : undefined}
        aria-hidden={valid ? undefined : true}>
        <span style={{ width: `${ratio * 100}%` }} />
      </div>
    </div>
  );
}
