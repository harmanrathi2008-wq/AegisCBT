import { useState, useEffect } from 'react'
import { apiClient } from '../../lib/api'
import { sanitizeHrefUrl } from '../../lib/urlSafety'
import { Folder, File, ExternalLink } from 'lucide-react'
import { Link } from 'react-router-dom'

export default function StudentMaterials() {
  const [materials, setMaterials] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    loadMaterials()
  }, [])

  const loadMaterials = async () => {
    try {
      // Fetch study materials (Cloudinary delivery URLs are batch-signed server-side)
      const materialsRes = await apiClient('/api/student/materials');
      const rawRes = materialsRes.ok ? await materialsRes.json() : [];
      const data = Array.isArray(rawRes) ? rawRes : (rawRes?.materials || []);
      setMaterials(data);
    } catch (err) {
      console.error("Error loading study materials:", err)
    } finally {
      setLoading(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#0C0D10] flex items-center justify-center font-sans">
        <div className="text-white font-semibold text-base flex items-center gap-3">
          <svg className="animate-spin h-5 w-5 text-blue-400" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
          </svg>
          Loading Study Materials...
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#080A0F] text-white font-sans pb-14 relative overflow-x-hidden">
      {/* Holographic Crystal Emblem Prism Ambient Glow */}
      <div className="aegis-ambient-glow" />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-[440px] z-0"
        style={{
          background:
            'radial-gradient(ellipse 65% 55% at 45% 0%, rgba(37,99,235,0.24) 0%, rgba(6,182,212,0.18) 45%, rgba(16,185,129,0.12) 72%, transparent 100%)',
        }}
      />

      {/* Header */}
      <div className="border-b border-white/[0.08] px-4 sm:px-8 py-6 mb-8 z-10 relative">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <Link
              to="/student/dashboard"
              className="inline-flex items-center min-h-[44px] px-4 py-2 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 text-xs font-semibold text-white mb-4 transition-colors"
            >
              &larr; Back to Dashboard
            </Link>
            <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">Study Materials</h1>
            <p className="text-sm text-[#94A3B8] mt-1">Access formula sheets, practice files, and verified study notes shared for your batch.</p>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 z-10 relative">
        {materials.length === 0 ? (
          <div className="bg-[#090D16] border border-white/[0.08] rounded-2xl p-12 text-center">
            <Folder className="w-12 h-12 mx-auto mb-4 text-[#64748B]" />
            <p className="text-[#94A3B8] font-medium text-sm">No study materials available yet.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-5">
            {materials.map((material) => {
              const absoluteLink = sanitizeHrefUrl(material.file_url || '', { fallback: '', defaultHttps: true });
              if (!absoluteLink) {
                return (
                  <div
                    key={material.id}
                    className="bg-[#090D16] border border-white/[0.08] rounded-2xl p-5 text-left opacity-70 flex flex-col justify-between"
                  >
                    <div>
                      <div className="w-12 h-12 bg-white/[0.05] rounded-xl flex items-center justify-center mb-4 border border-white/[0.08]">
                        <File className="w-6 h-6 text-slate-400" />
                      </div>
                      <p className="text-sm font-semibold text-white line-clamp-2">{material.title}</p>
                      <p className="text-[11px] text-cyan-400 font-semibold tracking-wider uppercase mt-1.5">{material.subject || 'General'}</p>
                    </div>
                    <span className="inline-flex items-center justify-center min-h-[44px] w-full mt-5 rounded-full bg-white/[0.06] text-slate-400 font-semibold text-xs">
                      Unavailable Link
                    </span>
                  </div>
                );
              }
              return (
                <a
                  key={material.id}
                  href={absoluteLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="bg-[#090D16] border border-white/[0.08] hover:border-white/20 rounded-2xl p-5 text-left transition-all cursor-pointer flex flex-col justify-between group"
                >
                  <div>
                    <div className="w-12 h-12 bg-white/[0.05] rounded-xl flex items-center justify-center mb-4 border border-white/[0.08] group-hover:border-emerald-400/35 transition-colors">
                      <File className="w-6 h-6 text-emerald-400" />
                    </div>
                    <p className="text-sm font-semibold text-white line-clamp-2">{material.title}</p>
                    <p className="text-[11px] text-cyan-400 font-semibold tracking-wider uppercase mt-1.5">{material.subject || 'General'}</p>
                    {material.description && <p className="text-xs text-[#94A3B8] mt-2 line-clamp-2">{material.description}</p>}
                  </div>
                  <span className="inline-flex items-center justify-center gap-1.5 min-h-[44px] w-full mt-5 rounded-full bg-white text-black font-semibold text-xs group-hover:bg-neutral-200 transition-colors">
                    Open File <ExternalLink size={13} />
                  </span>
                </a>
              );
            })}
          </div>
        )}
      </div>
    </div>
  )
}
