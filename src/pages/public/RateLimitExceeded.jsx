import React from 'react';
import HRTAErrorPage from '../../components/HRTAErrorPage';

export default function RateLimitExceeded() {
  return (
    <HRTAErrorPage 
      status={429} 
      title="Request Rate Limit Exceeded"
      message="You have sent too many requests in a short period of time. To protect exam integrity and platform availability, your IP address is temporarily throttled. Please wait 60 seconds before submitting again."
    />
  );
}
