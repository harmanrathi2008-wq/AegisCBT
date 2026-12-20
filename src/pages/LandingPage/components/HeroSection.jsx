import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, ClipboardList, FileCheck } from 'lucide-react';

const areas = [
  { title: 'Assessments', path: '/features', icon: ClipboardList },
  { title: 'Study tools', path: '/timer', icon: BookOpen },
  { title: 'Scorecards', path: '/verify-scorecard', icon: FileCheck },
];

export default function HeroSection() {
  return (
    <>
      <section className="aegis-reference-hero" aria-labelledby="landing-title">
        <div className="aegis-reference-copy">
          <div className="aegis-reference-badge">
            <img src="/assets/brand/aegis-orbit-logo.png" alt="" />
            HRTA AEGIS · Institutional platform
          </div>
          <h1 data-aegis-title="" id="landing-title">Every assessment, <span><em>clearly</em> connected.</span></h1>
          <p>An integrated workspace for institutional examinations, learning resources and verifiable academic results.</p>
          <div className="aegis-reference-actions">
            <Link to="/login" className="aegis-reference-primary">Enter portal <ArrowRight size={17} aria-hidden="true" /></Link>
            <Link to="/features" className="aegis-reference-secondary">Explore AEGIS</Link>
          </div>
        </div>
      </section>
      <section id="aegis-ecosystem" className="aegis-reference-overview" aria-label="Explore the platform">
        <div className="aegis-reference-overview-label"><span /> Explore the ecosystem <span /></div>
        <div className="aegis-reference-links">
          {areas.map(({ title, path, icon: Icon }) => (
            <Link key={path} to={path}>
              <span className="aegis-reference-link-icon"><Icon size={22} aria-hidden="true" /></span>
              <span>{title}</span>
              <ArrowRight size={15} aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}
