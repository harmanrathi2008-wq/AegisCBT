import React from 'react';
import HRTAErrorPage from '../../components/HRTAErrorPage';

export default function Maintenance() {
  return (
    <HRTAErrorPage 
      status={503} 
      title="System Scheduled Maintenance"
      message="The HRTA AEGIS servers are currently undergoing scheduled database maintenance and security upgrades. All examination data and student records remain encrypted and secure. Operations will resume shortly."
    />
  );
}
