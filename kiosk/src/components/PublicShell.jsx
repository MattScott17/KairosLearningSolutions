import { textSize, radius, shadow } from '../styles/scale';
import KairosLogo from './KairosLogo';
import useBreakpoint from '../hooks/useBreakpoint';
import { OFFICE } from '@shared/contact.mjs';
import { colors } from '@shared/colors.mjs';

// Shared wrapper for the parent-facing public pages (SignWaiver,
// AddPaymentMethod). Office contact values mirror EMAIL_FOOTER_* in
// functions/index.js — keep the two in sync.

const SMALL_SCREEN = 480;

const TONES = {
  default: { backgroundColor: 'white', border: '1px solid transparent' },
  amber: { backgroundColor: colors.warningTint, border: `1px solid ${colors.warningBorder}` }
};

export const PublicCard = ({ tone = 'default', maxWidth = 680, style, children, ...rest }) => {
  const { width } = useBreakpoint();
  const small = width < SMALL_SCREEN;
  return (
    <div
      style={{
        ...TONES[tone],
        borderRadius: radius.card,
        padding: small ? '16px' : '24px',
        boxShadow: shadow.card,
        maxWidth: `${maxWidth}px`,
        width: '100%',
        boxSizing: 'border-box',
        margin: '0 auto',
        ...style
      }}
      {...rest}
    >
      {children}
    </div>
  );
};

const linkStyle = { color: colors.brand, fontWeight: 600 };

export const OfficeContact = () => (
  <>
    <a href={`tel:${OFFICE.phone.replace(/\D/g, '')}`} style={linkStyle}>{OFFICE.phone}</a>
    {' · '}
    <a href={`mailto:${OFFICE.email}`} style={linkStyle}>{OFFICE.email}</a>
  </>
);

// card={false} lets a page render several PublicCards itself.
const PublicShell = ({ children, card = true, tone = 'default', maxWidth = 680, showLegalLinks = false }) => {
  const { width } = useBreakpoint();
  const small = width < SMALL_SCREEN;
  return (
    <div style={{ minHeight: '100vh', backgroundColor: colors.page, padding: small ? '16px' : '24px', boxSizing: 'border-box' }}>
      <div style={{ maxWidth: `${maxWidth}px`, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '16px' }}>
          <KairosLogo size="sm" />
        </div>
        <main style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {card ? <PublicCard tone={tone} maxWidth={maxWidth}>{children}</PublicCard> : children}
        </main>
        <footer style={{ textAlign: 'center', fontSize: textSize.note, color: colors.textMuted, lineHeight: 1.6, marginTop: '24px' }}>
          <div>Questions? Contact the office: <OfficeContact /></div>
          {showLegalLinks && (
            <div style={{ marginTop: '6px' }}>
              <a href="/privacy-policy" style={linkStyle}>Privacy Policy</a>
              {' · '}
              <a href="/terms" style={linkStyle}>Terms of Service</a>
            </div>
          )}
        </footer>
      </div>
    </div>
  );
};

export default PublicShell;
