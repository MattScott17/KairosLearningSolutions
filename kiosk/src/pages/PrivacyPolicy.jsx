import KairosLogo from '../components/KairosLogo';
import { OfficeContact } from '../components/PublicShell';
import { OFFICE } from '@shared/contact.mjs';

const EFFECTIVE_DATE = 'September 17, 2026';

const PrivacyPolicy = () => (
  <div className="legal-page">
    <div className="legal-card">
      <div className="legal-header">
        <KairosLogo size="sm" />
        <a
          href="/"
          onClick={(e) => {
            if (window.history.length > 1) {
              e.preventDefault();
              window.history.back();
            }
          }}
          className="legal-link legal-back"
        >
          ← Back
        </a>
      </div>
      <div>
        <h1 className="legal-title">Privacy Policy</h1>
        <p className="legal-meta">Effective date: {EFFECTIVE_DATE}</p>
      </div>

      <p>
        Kairos Learning Solutions ("Kairos Learning Solutions," "we," "us," or "our") operates
        TimeKiosk, a staff time-tracking and scheduling application used by our team and provided
        to families we work with for scheduling, billing, and related communications
        (collectively, the "Service"). This Privacy Policy explains what information we collect,
        how we use it, and the choices you have.
      </p>

      <section className="legal-section">
        <h2 className="legal-h2">Information We Collect</h2>
        <ul className="legal-list">
          <li>
            <span className="legal-strong">Staff account information:</span> name, PIN, role, and
            time clock-in/clock-out records.
          </li>
          <li>
            <span className="legal-strong">Client/family information:</span> name, contact
            details, scheduling information, and signed waivers submitted through the Service.
          </li>
          <li>
            <span className="legal-strong">Payment information:</span> when a family adds a
            payment method or makes a payment, card and bank account details are entered directly
            into fields hosted by Intuit QuickBooks Payments. We never receive or store raw card
            or bank account numbers — only a payment token and limited metadata (such as the last
            four digits and card type) are passed back to us.
          </li>
          <li>
            <span className="legal-strong">QuickBooks integration data:</span> if we connect the
            Service to QuickBooks Online, invoice, customer, and payment records are synced
            between the Service and our QuickBooks account via Intuit's APIs.
          </li>
          <li>
            <span className="legal-strong">Usage data:</span> basic technical information such as
            browser type and device information, collected automatically when you use the
            Service.
          </li>
        </ul>
      </section>

      <section className="legal-section">
        <h2 className="legal-h2">How We Use Information</h2>
        <ul className="legal-list">
          <li>To operate staff scheduling, time tracking, and payroll reporting.</li>
          <li>To schedule sessions, communicate with families, and manage waivers.</li>
          <li>To process payments and maintain accurate billing and accounting records.</li>
          <li>To comply with legal, tax, and recordkeeping obligations.</li>
          <li>To maintain the security and integrity of the Service.</li>
        </ul>
      </section>

      <section className="legal-section">
        <h2 className="legal-h2">How We Share Information</h2>
        <p>
          We do not sell personal information. We share information only with service providers
          who help us operate the Service, including:
        </p>
        <ul className="legal-list">
          <li>
            <span className="legal-strong">Intuit / QuickBooks</span> — for payment tokenization,
            payment processing, and accounting sync.
          </li>
          <li>
            <span className="legal-strong">Google Firebase</span> — for hosting, authentication,
            and data storage.
          </li>
          <li>Other providers used to send email or process billing on our behalf.</li>
        </ul>
        <p>We may also disclose information if required by law or to protect our legal rights.</p>
      </section>

      <section className="legal-section">
        <h2 className="legal-h2">Data Retention</h2>
        <p>
          We retain time tracking, scheduling, waiver, and billing records for as long as needed
          to operate the Service and to meet our legal, tax, and business recordkeeping
          obligations.
        </p>
      </section>

      <section className="legal-section">
        <h2 className="legal-h2">Your Choices</h2>
        <p>
          You may contact us at any time to ask about the personal information we hold about you,
          request corrections, or ask us to delete information we are not required to retain.
        </p>
      </section>

      <section className="legal-section">
        <h2 className="legal-h2">Children's Information</h2>
        <p>
          The Service is used by parents/guardians and staff, not directly by children. Any
          information about a child (such as a name on a schedule or waiver) is provided to us by
          a parent or guardian.
        </p>
      </section>

      <section className="legal-section">
        <h2 className="legal-h2">Changes to This Policy</h2>
        <p>
          We may update this Privacy Policy from time to time. The "Effective date" above
          reflects the most recent revision.
        </p>
      </section>

      <section className="legal-section">
        <h2 className="legal-h2">Contact Us</h2>
        <p>
          If you have questions about this Privacy Policy, contact us at{' '}
          <a
            href={`mailto:${OFFICE.email}`}
            className="legal-link"
          >
            {OFFICE.email}
          </a>
          .
        </p>
      </section>

      <p className="legal-contact">
        Kairos Learning Solutions · <OfficeContact />
      </p>
    </div>
  </div>
);

export default PrivacyPolicy;
