import React, { useId, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { SUPPORT_EMAIL } from '../lib/api';

const STATUS_COPY = {
  403: ['Access is restricted.', 'Your account does not have permission to open this resource.'],
  404: ['This page moved.', 'The address may be incorrect, or the page may no longer be available.'],
  405: ['That action is unavailable.', 'The requested method is not supported for this resource.'],
  429: ['Take a short pause.', 'Too many requests arrived at once. Wait a moment, then try again.'],
  500: ['We hit an unexpected error.', 'The request could not be completed. Please try again later.'],
  502: ['Service is temporarily unavailable.', 'The service did not return a usable response. Please try again shortly.'],
  503: ['Service is temporarily unavailable.', 'The service is under maintenance or handling a high workload. Please try again shortly.'],
};

/** Restrained recovery surface shared by access, not-found and server errors. */
export default function HRTAErrorPage({ status = 403, title, subtitle, message, requestId }) {
  const navigate = useNavigate();
  const gradientId = useId().replace(/:/g, '');
  const details = useMemo(() => {
    const [fallbackTitle, fallbackMessage] = STATUS_COPY[status] || STATUS_COPY[403];
    return {
      code: String(status),
      title: title || fallbackTitle,
      message: message || fallbackMessage,
      note: subtitle || (status === 403 ? 'Your session stays protected.' : 'No assessment data was changed.'),
    };
  }, [status, title, message, subtitle]);
  const traceId = useMemo(() => requestId || `AEGIS-${Math.random().toString(16).slice(2, 10).toUpperCase()}`, [requestId]);

  return (
    <main className="aegis-error-page min-h-screen w-full overflow-hidden text-white" data-aegis-error-code={details.code}>
      <header className="aegis-error-page__header">
        <button type="button" onClick={() => navigate('/')} className="aegis-error-page__brand" aria-label="Go to AEGIS home">
          <img src="/assets/brand/aegis-orbit-logo.png" alt="" />
          <span><strong>AEGIS</strong><small>HRTA ASSESSMENT SYSTEM</small></span>
        </button>
        <span className="aegis-error-page__header-meta">REQUEST RECOVERY / {details.code}</span>
      </header>

      <section className="aegis-error-page__content" aria-labelledby="aegis-error-title">
        <div className="aegis-error-page__message">
          <p className="aegis-error-page__eyebrow"><span /> SYSTEM RESPONSE</p>
          <p className="aegis-error-page__code">{details.code}</p>
          <h1 id="aegis-error-title">{details.title}</h1>
          <p className="aegis-error-page__description">{details.message}</p>
          <p className="aegis-error-page__note">{details.note}</p>
          <div className="aegis-error-page__actions">
            <button type="button" className="aegis-error-page__home" onClick={() => navigate('/')}>Return to AEGIS <span aria-hidden="true">↗</span></button>
            {SUPPORT_EMAIL ? <a href={`mailto:${SUPPORT_EMAIL}`}>Contact support</a> : <a href="/contact">Contact support</a>}
          </div>
          <p className="aegis-error-page__trace">TRACE REFERENCE <span>{traceId}</span></p>
        </div>

        <div className="aegis-error-page__art" aria-hidden="true">
          <svg viewBox="0 0 520 520" role="img" focusable="false">
            <defs>
              <linearGradient id={`${gradientId}-prism`} x1="80" y1="70" x2="430" y2="450" gradientUnits="userSpaceOnUse">
                <stop stopColor="#247BFF" />
                <stop offset=".52" stopColor="#00CFFF" />
                <stop offset="1" stopColor="#00D6A0" />
              </linearGradient>
              <radialGradient id={`${gradientId}-glow`} cx="0" cy="0" r="1" gradientTransform="matrix(0 200 -200 0 260 260)" gradientUnits="userSpaceOnUse">
                <stop stopColor="#00CFFF" stopOpacity=".14" />
                <stop offset="1" stopColor="#00CFFF" stopOpacity="0" />
              </radialGradient>
            </defs>
            <circle cx="260" cy="260" r="230" fill={`url(#${gradientId}-glow)`} />
            <path d="M260 39 434 139v202L260 441 86 341V139L260 39Z" stroke={`url(#${gradientId}-prism)`} strokeOpacity=".48" />
            <path d="M260 77 401 158v164L260 403 119 322V158L260 77Z" stroke="#7892AD" strokeOpacity=".24" />
            <path d="M260 77v326m141-245L119 322m282 0L119 158" stroke="#7892AD" strokeOpacity=".18" />
            <path d="M260 156 351 208v104l-91 52-91-52V208l91-52Z" fill="#0B1420" stroke={`url(#${gradientId}-prism)`} strokeWidth="1.5" />
            <path d="m260 156 91 52-91 52-91-52 91-52Z" fill={`url(#${gradientId}-prism)`} fillOpacity=".1" />
            <path d="m260 260 91-52v104l-91 52V260Z" fill="#00CFFF" fillOpacity=".055" />
            <path d="m260 260-91-52v104l91 52V260Z" fill="#247BFF" fillOpacity=".06" />
            <circle cx="260" cy="260" r="12" fill="#D9F9FF" />
            <circle cx="260" cy="260" r="24" stroke="#00CFFF" strokeOpacity=".55" />
            <path d="M260 222v19m0 38v19m38-38h-19m-38 0h-19" stroke="#8BFFF0" strokeLinecap="round" />
          </svg>
          <span className="aegis-error-page__art-label">AEGIS / RECOVERY STATE</span>
        </div>
      </section>

      <footer className="aegis-error-page__footer"><span>HRTA AEGIS</span><span>Secure assessment infrastructure</span><span>STATUS {details.code}</span></footer>
    </main>
  );
}
