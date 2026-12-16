import React, { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import { PORTAL_URL } from '../lib/api';

/**
 * 100% Real, Scannable Client-Side QR Code Generator Component
 */
const QRCodeGenerator = ({ value, size = 150, className = '' }) => {
  const [dataUrl, setDataUrl] = useState('');

  useEffect(() => {
    let isMounted = true;
    const targetUrl = value || `${PORTAL_URL}/verify-scorecard`;

    QRCode.toDataURL(targetUrl, {
      width: size * 2, // High resolution for mobile scanning
      margin: 2,
      color: {
        dark: '#0f172a',  // Deep dark slate
        light: '#ffffff'  // Pure crisp white background
      },
      errorCorrectionLevel: 'M'
    })
      .then(url => {
        if (isMounted) setDataUrl(url);
      })
      .catch(err => {
        console.error('Failed to generate scannable QR code:', err);
      });

    return () => { isMounted = false; };
  }, [value, size]);

  return (
    <div className={`relative flex items-center justify-center bg-white p-2 rounded-xl shadow-md border border-slate-200 ${className}`}>
      {dataUrl ? (
        <img
          src={dataUrl}
          alt="Scannable HRTA Verification QR Code"
          style={{ width: `${size}px`, height: `${size}px` }}
          className="object-contain block rounded"
        />
      ) : (
        <div style={{ width: `${size}px`, height: `${size}px` }} className="animate-pulse bg-slate-100 rounded flex items-center justify-center text-[10px] text-slate-400 font-mono">
          Generating QR...
        </div>
      )}
    </div>
  );
};

export default QRCodeGenerator;
