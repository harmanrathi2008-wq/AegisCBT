import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Navbar from '../LandingPage/components/Navbar';
import InstitutionalFooter from '../LandingPage/components/InstitutionalFooter';
import { 
  CheckCircle2, 
  ArrowRight,
  HelpCircle,
  Award,
  SlidersHorizontal
} from 'lucide-react';
import { estimateInstitutionalPlan } from '../../utils/pricingEstimator';
import { SUPPORT_EMAIL } from '../../lib/api';
import '../../styles/landing.css';

export default function Pricing() {
  const navigate = useNavigate();
  const [candidateCapacity, setCandidateCapacity] = useState(2500);
  const estimate = estimateInstitutionalPlan(candidateCapacity);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const pricingTiers = [
    {
      id: 'simple-batch',
      title: 'Simple Batch',
      subtitle: 'Standard Academic Preparation Tier',
      price: '₹1,000',
      period: 'per student / year',
      badge: 'FOUNDATION',
      description: 'Annual enrollment for standardized practice assessments, chapter-wise mock tests, and verified digital scorecards.',
      features: [
        'Standardized digital examination interface',
        'Official question navigation palette',
        'Real-time examination countdown & continuous response saving',
        'Instant digital scorecards with online authenticity link',
        'Chapter-wise & subject-wise practice assessments',
        'Guided pre-assessment readiness flow',
        '24/7 access to student workspace & test history'
      ],
      ctaText: 'Enroll in Simple Batch',
      ctaAction: () => navigate('/apply'),
      highlight: false
    },
    {
      id: 'advanced-batch',
      title: 'Advanced Batch',
      subtitle: 'Premier Multi-Pattern Exam Preparation',
      price: '₹1,500',
      period: 'per student / year',
      badge: 'MOST POPULAR',
      description: 'Comprehensive high-stakes examination preparation featuring full-length multi-pattern mocks, subjective evaluation, and deep analytics.',
      features: [
        'All features of Simple Batch included',
        'Full-length institutional examination mock series (STEM, Medical, University & Enterprise patterns)',
        'Authorized institutional invigilation & fairness review',
        'Subjective handwritten answer sheet upload support',
        'In-depth graphical performance & accuracy analytics',
        'Comparative batch rankings, percentiles & insights',
        'AI-assisted academic problem-solving workspace',
        'Priority technical & examination administration assistance'
      ],
      ctaText: 'Enroll in Advanced Batch',
      ctaAction: () => navigate('/apply'),
      highlight: true
    },
    {
      id: 'institutional-batch',
      title: 'Institutional Tier',
      subtitle: 'Schools, Academies & Coaching Centers',
      price: 'Custom',
      period: 'institutional agreement',
      badge: 'ENTERPRISE',
      description: 'Dedicated examination infrastructure, custom question paper authoring, invigilation operations, and centralized batch administration.',
      features: [
        'Dedicated multi-center institutional batch isolation',
        'Custom examination authoring with mathematical formula rendering',
        'Centralized institutional administration & oversight console',
        'Institutional branding on candidate admission slips & portals',
        'Bulk candidate onboarding & automated credential issuance',
        'Dedicated account manager & 24/7 operational helpline'
      ],
      ctaText: 'Contact Admissions Council',
      ctaAction: () => {
        if (SUPPORT_EMAIL) {
          window.location.href = `mailto:${SUPPORT_EMAIL}?subject=HRTA%20Institutional%20Access%20Inquiry`;
        } else {
          navigate('/contact');
        }
      },
      highlight: false
    }
  ];

  const faqs = [
    {
      q: 'What is included in the ₹1,000/year Simple Batch?',
      a: 'The Simple Batch provides 365-day access to standardized digital assessments, chapter-wise practice tests, continuous autosave response recording, and official digitally verifiable scorecards.'
    },
    {
      q: 'What additional benefits does the ₹1,500/year Advanced Batch provide?',
      a: 'The Advanced Batch includes full-length multi-pattern mock examinations (STEM, Medical, University, and Enterprise formats), subjective answer sheet uploads, subject-wise accuracy analytics, batch percentiles, and AI-assisted doubt clarification.'
    },
    {
      q: 'Can students access HRTA examination batches for 100% Free?',
      a: 'Yes. Under our Institutional Equity Policy, any student, school, or study center can request a 100% Free Complete Access Grant. Upon review and approval by the HRTA Super Administrator, the entire enrollment fee is waived and complete full-tier access is granted at zero cost.'
    },
    {
      q: 'How can an institution or candidate apply for the 100% Free SuperAdmin Grant?',
      a: 'During enrollment at /apply, candidates or institutions can toggle the Fee Waiver / Scholarship Grant option before submitting their application for review.'
    },
    {
      q: 'Are there any hidden charges, recurring subscriptions, or surprise renewal fees?',
      a: 'No. All HRTA pricing is strictly fixed and transparent. Simple Batch is exactly ₹1,000/student/year and Advanced Batch is exactly ₹1,500/student/year, or 100% free if granted by the Super Administrator.'
    },
    {
      q: 'How are examination scorecards verified by external institutions?',
      a: 'Every scorecard generated by HRTA includes an official digital verification link and QR code that can be verified publicly at /verify-scorecard by entering the candidate Roll Number and Date of Birth.'
    }
  ];

  return (
    <div data-aegis-screen="" className="min-h-screen bg-[#080A0F] text-white font-sans flex flex-col relative overflow-x-hidden landing-scroll">
      <div className="aegis-ambient-glow" />
      <Navbar />

      {/* Page Header */}
      <div className="relative pt-16 pb-12 border-b border-white/5 z-10">
        <div className="aegis-editorial max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-left space-y-4">
          <div className="aegis-kicker">
            <Award className="w-3.5 h-3.5 text-blue-400" />
            <span>EXAMINATION ENROLLMENT TIERS</span>
          </div>

          <h1 data-aegis-title="" className="aegis-display text-3xl sm:text-5xl font-black text-white tracking-tight uppercase font-sans">
            Transparent Pricing &amp; Institutional Grants
          </h1>

          <p className="text-xs sm:text-sm text-neutral-400 max-w-2xl font-normal leading-relaxed">
            Accessible, state-of-the-art institutional assessments for candidates and academic organizations nationwide. Transparent annual pricing with full academic fee waiver grants.
          </p>
        </div>
      </div>

      <main data-aegis-content="" className="aegis-editorial flex-grow max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-12 z-10 space-y-12">
        <nav aria-label="Pricing page sections" className="flex flex-wrap gap-x-6 gap-y-2 border-y border-white/10 py-3">
          <a href="#capacity-estimator" className="min-h-9 inline-flex items-center text-xs text-slate-400 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200">01 / Capacity estimator</a>
          <a href="#institutional-tiers" className="min-h-9 inline-flex items-center text-xs text-slate-400 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200">02 / Institutional tiers</a>
          <a href="#pricing-faq" className="min-h-9 inline-flex items-center text-xs text-slate-400 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200">03 / Questions</a>
        </nav>

        {/* 100% FREE SUPERADMIN GRANT BANNER */}
        <section aria-labelledby="institutional-grant-title" className="aurora-border-card p-6 sm:p-8 flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="flex items-start gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[10px] font-mono font-bold uppercase tracking-wider">
                <span>★ 100% Free Full-Access Provision</span>
              </div>
              <h2 id="institutional-grant-title" className="text-lg sm:text-xl font-bold text-white tracking-wide uppercase">
                Special Institutional Grant &amp; SuperAdmin Fee Waiver
              </h2>
              <p className="text-xs text-neutral-300 leading-relaxed font-normal max-w-3xl">
                Every candidate, school, or study center is eligible to receive <strong className="text-white">100% FREE Complete Access</strong> to both Simple and Advanced examination batches upon application review and approval by the <strong>HRTA Super Administrator</strong>. Zero hidden costs or commercial restrictions.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => navigate('/apply?grant=1')}
            className="apple-pill-btn shrink-0 cursor-pointer"
          >
            <span>Apply for Free Grant</span>
            <ArrowRight className="w-4 h-4 ml-1" />
          </button>
        </section>

        {/* INTERACTIVE INSTITUTIONAL CAPACITY ESTIMATOR */}
        <section id="capacity-estimator" aria-labelledby="capacity-estimator-title" className="aurora-border-card p-6 sm:p-8 space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-white/[0.08] pb-5">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 text-[11px] font-mono font-bold uppercase tracking-[0.18em] text-cyan-300">
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Interactive Batch Capacity Estimator</span>
              </div>
              <h2 id="capacity-estimator-title" className="text-lg sm:text-xl font-bold text-white tracking-tight">
                Right-Size Your Examination Cohort
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {[500, 2500, 10000, 25000].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setCandidateCapacity(preset)}
                  aria-pressed={candidateCapacity === preset}
                  className={`min-h-[40px] px-3.5 py-1.5 rounded-sm text-xs font-mono font-semibold transition-colors cursor-pointer tabular-nums ${
                    candidateCapacity === preset
                      ? 'bg-cyan-200 text-[#071018] border border-cyan-100'
                      : 'bg-white/[0.05] text-neutral-300 border border-white/10 hover:bg-white/[0.1] hover:text-white'
                  }`}
                >
                  {preset.toLocaleString('en-IN')}{preset === 25000 ? '+' : ''}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-6 space-y-3">
              <div className="flex items-baseline justify-between">
                <label htmlFor="capacity-slider" className="text-xs font-mono uppercase tracking-wider text-neutral-300">
                  Annual Enrolled Candidates
                </label>
                <output htmlFor="capacity-slider" className="text-2xl sm:text-3xl font-extrabold text-white font-mono tabular-nums">
                  {estimate.candidates.toLocaleString('en-IN')}
                </output>
              </div>
              <input
                id="capacity-slider"
                type="range"
                min={500}
                max={50000}
                step={500}
                value={candidateCapacity}
                onChange={(e) => setCandidateCapacity(Number(e.target.value))}
                aria-label="Estimated Annual Candidates"
                className="w-full h-2 rounded-full bg-white/10 accent-cyan-400 cursor-pointer"
              />
              <div className="flex justify-between text-[11px] font-mono text-neutral-400 tabular-nums">
                <span>500</span>
                <span>15,000</span>
                <span>35,000</span>
                <span>50,000+</span>
              </div>
            </div>

            <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="border-l border-white/10 py-2 pl-4 space-y-1 first:border-0 first:pl-0">
                <div className="text-[10px] font-mono uppercase tracking-wider text-cyan-300">Recommended Tier</div>
                <div className="text-sm font-bold text-white">{estimate.recommendedTierName}</div>
                <div className="text-[11px] text-neutral-400">{estimate.shiftRecommendation}</div>
              </div>
              <div className="border-l border-white/10 py-2 pl-4 space-y-1">
                <div className="text-[10px] font-mono uppercase tracking-wider text-emerald-300">Concurrent Capacity</div>
                <div className="text-lg font-extrabold text-white font-mono tabular-nums">
                  {estimate.concurrentStreams.toLocaleString('en-IN')}
                </div>
                <div className="text-[11px] text-neutral-400">Simultaneous seats</div>
              </div>
              <div className="border-l border-white/10 py-2 pl-4 space-y-1">
                <div className="text-[10px] font-mono uppercase tracking-wider text-blue-300">Estimated Annual</div>
                <div className="text-sm sm:text-base font-extrabold text-white font-mono tabular-nums">
                  {estimate.formattedAnnualCost}
                </div>
                <div className="text-[11px] text-emerald-400/90">Grant waiver eligible</div>
              </div>
            </div>
          </div>
        </section>

        {/* THREE PRIMARY PRICING TIERS */}
        <section id="institutional-tiers" aria-labelledby="pricing-tiers-title" className="grid grid-cols-1 md:grid-cols-3 gap-x-8 gap-y-3 items-stretch">
          <header className="md:col-span-3 border-b border-white/10 pb-5">
            <div className="aegis-kicker mb-2">Institutional plans</div>
            <h2 id="pricing-tiers-title" className="text-2xl sm:text-3xl font-bold tracking-tight text-white">Compare assessment tiers</h2>
          </header>
          {pricingTiers.map((tier) => {
            const isMatched = tier.id === estimate.recommendedTierId;
            return (
              <div
                key={tier.id}
                className={`p-6 sm:p-8 flex flex-col justify-between ${
                  isMatched ? 'aurora-border-card-active' : 'aurora-border-card'
                }`}
              >
                {isMatched && (
                  <p className="mb-4 inline-flex items-center gap-2 border-l-2 border-emerald-300 pl-3 font-mono text-[10px] font-bold uppercase tracking-wider text-emerald-200">
                    Recommended for {estimate.candidates.toLocaleString('en-IN')} candidates
                  </p>
                )}

              <div className="space-y-6">
                
                {/* Header */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="border-l border-cyan-300/60 pl-2 text-[10px] font-mono font-bold uppercase tracking-wider text-neutral-300">
                      {tier.badge}
                    </span>
                  </div>
                  <h3 className="text-2xl font-bold text-white uppercase tracking-tight">
                    {tier.title}
                  </h3>
                  <p className="text-xs text-neutral-400 font-normal">
                    {tier.subtitle}
                  </p>
                </div>

                {/* Price Display */}
                <div className="py-4 border-y border-white/5">
                  <div className="flex items-baseline space-x-2">
                    <span className="text-4xl sm:text-5xl font-extrabold text-white font-mono">
                      {tier.price}
                    </span>
                    <span className="text-xs font-semibold text-neutral-400 uppercase tracking-wider">
                      {tier.period}
                    </span>
                  </div>
                  <p className="text-[11px] text-neutral-500 mt-2 font-normal">
                    * Eligible for 100% Free Grant upon SuperAdmin review.
                  </p>
                </div>

                {/* Description */}
                <p className="text-xs text-neutral-300 leading-relaxed font-normal">
                  {tier.description}
                </p>

                {/* Features List */}
                <div className="space-y-3 pt-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-neutral-400 block font-mono">
                    What is Included:
                  </span>
                  <ul className="space-y-2.5 text-xs text-neutral-300 font-normal">
                    {tier.features.map((feat, idx) => (
                      <li key={idx} className="flex items-start space-x-2.5">
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                        <span className="leading-snug">{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

              </div>

              {/* Action Button */}
              <div className="pt-8 mt-6 border-t border-white/5">
                <button
                  type="button"
                  onClick={tier.ctaAction}
                  className={`min-h-[46px] w-full border px-4 py-3 text-xs font-bold uppercase tracking-wider transition-colors flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-200 ${
                    isMatched
                      ? 'border-cyan-200/55 bg-gradient-to-r from-cyan-200 to-emerald-200 text-slate-950 hover:brightness-110'
                      : 'border-white/15 text-slate-300 hover:border-cyan-300/40 hover:text-white'
                  }`}
                >
                  <span>{tier.ctaText}</span>
                  <ArrowRight className="w-4 h-4 ml-1" />
                </button>
              </div>

            </div>
            );
          })}
        </section>

        {/* INSTITUTIONAL GUARANTEES */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-6">
          <div className="aurora-border-card group p-6 rounded-3xl space-y-3">
            <span className="block h-[2px] w-10 rounded-full bg-gradient-to-r from-blue-500 to-cyan-400" />
            <h4 className="text-sm font-bold text-white uppercase tracking-wider">Zero Commercial Paywalls</h4>
            <p className="text-xs text-neutral-400 leading-relaxed font-normal">
              HRTA maintains an academic mission. We do not impose hidden penalties, dynamic price surges, or paywalled scorecards.
            </p>
          </div>

          <div className="aurora-border-card group p-6 rounded-3xl space-y-3">
            <span className="block h-[2px] w-10 rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400" />
            <h4 className="text-sm font-bold text-white uppercase tracking-wider">Authentic Scorecard Verification</h4>
            <p className="text-xs text-neutral-400 leading-relaxed font-normal">
              Every examination result is tamper-evident and publicly verifiable by universities, employers, and schools.
            </p>
          </div>

          <div className="aurora-border-card group p-6 rounded-3xl space-y-3">
            <span className="block h-[2px] w-10 rounded-full bg-gradient-to-r from-indigo-400 via-blue-500 to-emerald-400" />
            <h4 className="text-sm font-bold text-white uppercase tracking-wider">Direct SuperAdmin Review</h4>
            <p className="text-xs text-neutral-400 leading-relaxed font-normal">
              All batch approvals and fee waiver grant evaluations are governed directly by the Super Administrator for maximum transparency.
            </p>
          </div>
        </div>

        {/* FAQ SECTION */}
        <section id="pricing-faq" aria-labelledby="pricing-faq-title" className="pt-10 border-t border-white/5 space-y-8">
          <div className="text-center space-y-2">
            <h2 id="pricing-faq-title" className="text-2xl sm:text-3xl font-bold text-white uppercase tracking-tight">
              Frequently Asked Questions
            </h2>
            <p className="text-xs text-neutral-400 font-normal">
              Transparent answers regarding enrollment fees, grants, and examination policies.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-5xl mx-auto">
            {faqs.map((faq, idx) => (
              <article
                key={idx}
                className="border-t border-white/10 py-5 space-y-2 hover:border-cyan-300/30 transition-colors"
              >
                <div className="flex items-start space-x-2.5">
                  <HelpCircle className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                  <h4 className="text-xs sm:text-sm font-bold text-white">
                    {faq.q}
                  </h4>
                </div>
                <p className="text-xs text-neutral-400 leading-relaxed pl-6.5 font-normal">
                  {faq.a}
                </p>
              </article>
            ))}
          </div>
        </section>

      </main>

      <InstitutionalFooter />
    </div>
  );
}
