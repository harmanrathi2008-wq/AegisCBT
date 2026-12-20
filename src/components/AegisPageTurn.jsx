import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

const isFocusedRoute = (path) => /^\/student\/(?:exam\/|exams\/[^/]+\/review)/.test(path) ||
  ['/timer', '/study-timer', '/stopwatch'].includes(path);

// Navigation remains immediate. The fold is decorative and can be interrupted
// by the next navigation without keeping an old route mounted.
export default function AegisPageTurn() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const previousPath = useRef(location.pathname);
  const [scene, setScene] = useState(null);

  useEffect(() => {
    const previous = previousPath.current;
    previousPath.current = location.pathname;
    if (previous === location.pathname) {
      setScene(null);
      return undefined;
    }
    if (isFocusedRoute(previous) || isFocusedRoute(location.pathname) ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setScene(null);
      return undefined;
    }
    setScene({ key: location.key, reverse: navigationType === 'POP' });
    const timeout = window.setTimeout(() => setScene(null), 480);
    return () => window.clearTimeout(timeout);
  }, [location.key, location.pathname, navigationType]);

  if (!scene) return null;
  return <div key={scene.key} className={`aegis-page-turn${scene.reverse ? ' aegis-page-turn-reverse' : ''}`} aria-hidden="true"><span /></div>;
}
