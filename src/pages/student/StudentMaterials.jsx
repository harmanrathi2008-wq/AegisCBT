import { useState, useEffect } from 'react'
import { apiClient } from '../../lib/api'
import { sanitizeHrefUrl } from '../../lib/urlSafety'
import { Folder, File, ExternalLink, Search } from 'lucide-react'
import { Link } from 'react-router-dom'

export default function StudentMaterials() {
  const [materials, setMaterials] = useState([])
  const [loading, setLoading] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')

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
      <div data-aegis-screen="" className="min-h-screen bg-[#0C0D10] flex items-center justify-center font-sans">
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

  const normalizedQuery = searchQuery.trim().toLocaleLowerCase()
  const visibleMaterials = materials.filter((material) =>
    `${material.title || ''} ${material.subject || ''} ${material.description || ''}`
      .toLocaleLowerCase()
      .includes(normalizedQuery)
  )

  return (
    <div data-aegis-screen="" className="aegis-student-library min-h-screen bg-[#080A0F] text-white font-sans pb-14 relative overflow-x-hidden">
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
        <div className="aegis-editorial flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <Link
              to="/student/dashboard"
              className="inline-flex items-center min-h-[44px] px-4 py-2 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/15 text-xs font-semibold text-white mb-4 transition-colors"
            >
              &larr; Back to Dashboard
            </Link>
            <p className="aegis-kicker mb-2">Learning library</p>
            <h1 data-aegis-title="" className="aegis-display text-3xl sm:text-4xl text-white">Study Materials</h1>
            <p className="text-sm text-[#94A3B8] mt-1">Access formula sheets, practice files, and verified study notes shared for your batch.</p>
          </div>
        </div>
      </div>

      <div className="aegis-editorial z-10 relative">
        <section aria-labelledby="resource-search-heading" className="mb-5 grid gap-3 border-y border-white/[0.12] py-4 sm:grid-cols-[minmax(0,1fr)_minmax(16rem,25rem)] sm:items-center">
          <div>
            <h2 id="resource-search-heading" className="text-sm font-semibold text-white">Find a resource</h2>
            <p className="mt-1 text-xs text-slate-400">Search by title, subject, or description.</p>
          </div>
          <label className="relative block">
            <span className="sr-only">Search study materials</span>
            <Search aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Title, subject, or keyword"
              className="min-h-11 w-full border border-white/[0.16] bg-white/[0.035] pl-10 pr-3 text-sm text-white placeholder:text-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
            />
          </label>
        </section>
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2 border-y border-white/[0.12] py-3">
          <span className="aegis-kicker">Batch resource index</span>
          <span className="text-xs font-mono text-slate-400 tabular-nums">
            {normalizedQuery ? `${visibleMaterials.length} of ${materials.length}` : materials.length} {materials.length === 1 ? 'resource' : 'resources'}
          </span>
        </div>
        {materials.length === 0 ? (
          <div className="aegis-card p-12 text-center">
            <Folder className="w-12 h-12 mx-auto mb-4 text-[#64748B]" />
            <p className="text-[#94A3B8] font-medium text-sm">No study materials available yet.</p>
          </div>
        ) : visibleMaterials.length === 0 ? (
          <div className="border-y border-white/[0.12] px-4 py-12 text-center" role="status">
            <Search aria-hidden="true" className="mx-auto mb-3 h-7 w-7 text-slate-500" />
            <p className="text-sm font-medium text-white">No matching resources</p>
            <p className="mt-1 text-xs text-slate-400">Try another title, subject, or keyword.</p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.1] border-y border-white/[0.12]">
            {visibleMaterials.map((material) => {
              const absoluteLink = sanitizeHrefUrl(material.file_url || '', { fallback: '', defaultHttps: true });
              if (!absoluteLink) {
                return (
                  <div
                    key={material.id}
                    className="flex flex-col sm:flex-row items-start sm:items-center gap-4 py-5 text-left opacity-70"
                  >
                    <div className="w-10 h-10 bg-white/[0.05] rounded-md flex items-center justify-center shrink-0 border border-white/[0.08]">
                      <File className="w-5 h-5 text-slate-400" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-white line-clamp-2">{material.title}</p>
                      <p className="text-[11px] text-cyan-400 font-semibold tracking-wider uppercase mt-1.5">{material.subject || 'General'}</p>
                    </div>
                    <span className="inline-flex items-center justify-center min-h-[40px] px-4 border border-white/[0.12] text-slate-400 font-semibold text-xs shrink-0">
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
                  className="flex flex-col sm:flex-row items-start sm:items-center gap-4 py-5 text-left transition-colors cursor-pointer group hover:bg-white/[0.025]"
                >
                  <div className="w-10 h-10 bg-white/[0.05] rounded-md flex items-center justify-center shrink-0 border border-white/[0.08] group-hover:border-emerald-400/35 transition-colors">
                    <File className="w-5 h-5 text-emerald-400" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-white line-clamp-2">{material.title}</p>
                    <p className="text-[11px] text-cyan-400 font-semibold tracking-wider uppercase mt-1.5">{material.subject || 'General'}</p>
                    {material.description && <p className="text-xs text-[#94A3B8] mt-2 line-clamp-2">{material.description}</p>}
                  </div>
                  <span className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 border border-white/20 text-white font-semibold text-xs group-hover:border-emerald-300/60 transition-colors shrink-0">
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
