import React from 'react';
import HRTAErrorPage from '../components/HRTAErrorPage';

export default function AccessDenied() {
  return <HRTAErrorPage status={403} />;
}
