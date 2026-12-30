import KairosLogo from '../components/KairosLogo';
import { OfficeContact } from '../components/PublicShell';
import { OFFICE } from '@shared/contact.mjs';

const EFFECTIVE_DATE = 'September 17, 2026';

const TermsOfService = () => (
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
        <h1 className="legal-title">Terms of Service / End-User License Agreement</h1>
        <p className="legal-meta">Effective date: {EFFECTIVE_DATE}</p>
      </div>

      <p>
        These Terms of Service ("Terms") govern access to and use of TimeKiosk (the "Service"),
        provided by Kairos Learning Solutions ("Kairos Learning Solutions," "we," "us," or "our").
        By accessing or using the Service, you agree to these Terms. If you do not agree, do not
        use the Service.
      </p>

      <section className="legal-section">
        <h2 className="legal-h2">Who May Use the Service</h2>
        <p>
          The Service is intended for use by our staff for time tracking and scheduling, and by
          the families we work with for scheduling, waivers, and billing. Access is limited to
          people we authorize, and staff access is limited to a personal PIN that must not be
          shared.
        </p>
      </section>

      <section className="legal-section">
        <h2 className="legal-h2">License</h2>
        <p>
          Subject to these Terms, we grant you a limited, non-exclusive, non-transferable,
          revocable license to access and use the Service solely for its intended purpose. You may
          not copy, modify, reverse engineer, resell, or create derivative works from the Service.
        </p>
      </section>

      <section className="legal-section">
        <h2 className="legal-h2">Accounts and Access</h2>
        <ul className="legal-list">
          <li>You are responsible for keeping your PIN or login credentials confidential.</li>
          <li>You are responsible for the accuracy of information you submit, including time entries, schedules, and waivers.</li>
          <li>We may suspend or terminate access at any time, including for inactive accounts or misuse.</li>
        </ul>
      </section>

      <section className="legal-section">
        <h2 className="legal-h2">Payments</h2>
        <p>
          Payment methods are collected and processed through Intuit QuickBooks Payments. By
          submitting a payment method, you authorize us to charge that payment method for
          services rendered in accordance with our billing arrangements with you. We do not store
          full card or bank account numbers; these are handled directly by Intuit's hosted payment
          fields.
        </p>
      </section>

      <section className="legal-section">
        <h2 className="legal-h2">Acceptable Use</h2>
        <p>You agree not to:</p>
        <ul className="legal-list">
          <li>Use the Service for any unlawful purpose or in violation of these Terms.</li>
          <li>Attempt to gain unauthorized access to the Service or other users' data.</li>
          <li>Interfere with or disrupt the integrity or performance of the Service.</li>
          <li>Submit false time entries, waivers, or payment information.</li>
        </ul>
      </section>

      <section className="legal-section">
        <h2 className="legal-h2">Disclaimer of Warranties</h2>
        <p>
          The Service is provided "as is" and "as available," without warranties of any kind,
          express or implied, including but not limited to warranties of merchantability, fitness
          for a particular purpose, and non-infringement.
        </p>
      </section>

      <section className="legal-section">
        <h2 className="legal-h2">Limitation of Liability</h2>
        <p>
          To the maximum extent permitted by law, Kairos Learning Solutions will not be liable for
          any indirect, incidental, special, consequential, or punitive damages arising out of or
          related to your use of the Service.
        </p>
      </section>

      <section className="legal-section">
        <h2 className="legal-h2">Changes to the Service or Terms</h2>
        <p>
          We may modify the Service or these Terms at any time. Continued use of the Service after
          changes take effect constitutes acceptance of the revised Terms.
        </p>
      </section>

      <section className="legal-section">
        <h2 className="legal-h2">Contact Us</h2>
        <p>
          If you have questions about these Terms, contact us at{' '}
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

export default TermsOfService;
