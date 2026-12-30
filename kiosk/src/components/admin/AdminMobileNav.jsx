import { useCallback, useEffect, useRef, useState } from 'react';
import { periodText } from '@shared/format.mjs';
import { ADMIN_SECTIONS } from './adminSections';
import { colors } from '@shared/colors.mjs';

const srOnlyStyle = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap'
};

const fade = (side) => ({
  position: 'absolute',
  top: 0,
  bottom: 0,
  [side]: 0,
  width: '56px',
  pointerEvents: 'none',
  background: `linear-gradient(to ${side === 'right' ? 'right' : 'left'}, rgba(255,255,255,0), ${colors.white} 62%)`,
  display: 'flex',
  alignItems: 'center',
  justifyContent: side === 'right' ? 'flex-end' : 'flex-start',
  boxSizing: 'border-box',
  color: colors.textSoft,
  fontSize: '22px',
  fontWeight: 700,
  padding: '0 8px'
});

const chevron = {
  width: '26px', height: '26px', borderRadius: '50%', backgroundColor: 'white', border: `1px solid ${colors.border}`,
  boxShadow: '0 1px 3px rgba(0,0,0,0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center',
  color: colors.textBody, fontSize: '18px', lineHeight: 1, paddingBottom: '2px'
};

// Phone/small-tablet navigation: compact green header (Back + title + pay
// period) and a horizontally scrollable strip of ALL sections. Fades with a
// chevron on whichever edge has more content make the scroll discoverable;
// the active tab is scrolled into view.
const AdminMobileNav = ({ activeTab, onNavigate, payPeriod, onBack, badges = {} }) => {
  const scrollRef = useRef(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setEdges({
      left: el.scrollLeft > 4,
      right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4
    });
  }, []);

  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure]);

  useEffect(() => {
    const active = scrollRef.current?.querySelector('[aria-current="page"]');
    if (active?.scrollIntoView) active.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [activeTab]);

  return (
    <div style={{ flexShrink: 0 }}>
      <div style={{
        backgroundColor: colors.brand, color: 'white', padding: '8px 16px', display: 'flex',
        justifyContent: 'space-between', alignItems: 'center', gap: '8px'
      }}>
        <button
          type="button"
          onClick={onBack}
          style={{
            background: 'none', border: 'none', color: 'white', fontSize: '14px', fontWeight: 500,
            fontFamily: 'inherit', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px',
            minHeight: '44px', minWidth: '64px', padding: 0
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M15 19l-7-7 7-7" />
          </svg>
          Back
        </button>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: '14px', fontWeight: 600 }}>Admin Panel</div>
          <div style={{ fontSize: '11px', opacity: 0.8 }}>
            {periodText(payPeriod)}
          </div>
        </div>
        <div style={{ minWidth: '64px' }} aria-hidden="true" />
      </div>

      <div style={{ position: 'relative', backgroundColor: 'white', borderBottom: `1px solid ${colors.line}` }}>
        <nav
          ref={scrollRef}
          onScroll={measure}
          aria-label="Admin sections"
          style={{ display: 'flex', gap: '6px', overflowX: 'auto', padding: '8px 16px', scrollbarWidth: 'none', scrollSnapType: 'x proximity', scrollPaddingLeft: '16px', scrollPaddingRight: '56px' }}
        >
          {ADMIN_SECTIONS.map((section) => {
            const active = activeTab === section.id;
            return (
              <button
                key={section.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => onNavigate(section.id)}
                style={{
                  padding: '8px 16px', minHeight: '44px', borderRadius: '8px', border: 'none', fontSize: '14px',
                  fontWeight: active ? 700 : 500, fontFamily: 'inherit', cursor: 'pointer',
                  backgroundColor: active ? colors.brand : colors.page, color: active ? 'white' : colors.textMuted,
                  whiteSpace: 'nowrap', flexShrink: 0, scrollSnapAlign: 'start',
                  display: 'inline-flex', alignItems: 'center', gap: '8px'
                }}
              >
                {section.label}
                {badges[section.id] > 0 && (
                  <>
                    <span
                      aria-hidden="true"
                      style={{
                        fontSize: '12px', fontWeight: 700, padding: '1px 8px', borderRadius: '999px',
                        backgroundColor: active ? 'rgba(255,255,255,0.25)' : colors.line,
                        color: active ? 'white' : colors.textBody
                      }}
                    >
                      {badges[section.id]}
                    </span>
                    <span style={srOnlyStyle}>{` ${badges[section.id]} waiting`}</span>
                  </>
                )}
              </button>
            );
          })}
        </nav>
        {edges.left && <div style={fade('left')} aria-hidden="true"><span style={chevron}>‹</span></div>}
        {edges.right && <div style={fade('right')} aria-hidden="true"><span style={chevron}>›</span></div>}
      </div>
    </div>
  );
};

export default AdminMobileNav;
