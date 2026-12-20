import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Shield } from 'lucide-react';
import SystemHealthMonitor from '@/components/admin/SystemHealthMonitor';
import '../../styles/landing.css';

export default function SystemStatusPage() {
  return (
    <div data-aegis-screen="" className="aegis-public-status min-h-screen bg-[#080A0F] text-slate-100 px-4 sm:px-6 lg:px-8 py-8 sm:py-12 relative overflow-x-clip">
      <div className="aegis-ambient-glow" />
      <div className="aegis-editorial relative z-10 space-y-6">
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/[0.08] pb-5">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-cyan-500/12 border border-cyan-400/30">
              <Shield className="w-5 h-5 text-cyan-300" />
            </div>
            <div>
              <span className="aegis-kicker mb-1">Service telemetry</span>
              <h1 data-aegis-title="" className="text-xl sm:text-2xl font-bold text-white tracking-tight">
                HRTA AEGIS — Live Platform Status
              </h1>
              <p className="text-xs sm:text-sm text-slate-400">
                Live institutional platform connectivity and service availability
              </p>
            </div>
          </div>

          <Link
            to="/"
            className="aegis-btn-secondary self-start sm:self-auto"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Portal
          </Link>
        </header>

        <SystemHealthMonitor mode="public" />
      </div>
    </div>
  );
}
