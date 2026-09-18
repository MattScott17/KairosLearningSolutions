const EFFECTIVE_DATE = 'September 17, 2026';

const PrivacyPolicy = () => (
  <div className="min-h-screen bg-gray-100 py-10 px-4">
    <div className="max-w-3xl mx-auto bg-white rounded-lg shadow p-8 space-y-6 text-gray-800">
      <div>
        <h1 className="text-3xl font-bold text-gray-900">Privacy Policy</h1>
        <p className="text-sm text-gray-500 mt-1">Effective date: {EFFECTIVE_DATE}</p>
      </div>

      <p>
        Kairos Learning Solutions ("Kairos Learning Solutions," "we," "us," or "our") operates
        TimeKiosk, a staff time-tracking and scheduling application used by our team and provided
        to families we work with for scheduling, billing, and related communications
        (collectively, the "Service"). This Privacy Policy explains what information we collect,
        how we use it, and the choices you have.
      </p>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-gray-900">Information We Collect</h2>
        <ul className="list-disc list-inside space-y-1">
          <li>
            <span className="font-medium">Staff account information:</span> name, PIN, role, and
            time clock-in/clock-out records.
          </li>
          <li>
            <span className="font-medium">Client/family information:</span> name, contact
            details, scheduling information, and signed waivers submitted through the Service.
          </li>
          <li>
            <span className="font-medium">Payment information:</span> when a family adds a
            payment method or makes a payment, card and bank account details are entered directly
            into fields hosted by Intuit QuickBooks Payments. We never receive or store raw card
            or bank account numbers — only a payment token and limited metadata (such as the last
            four digits and card type) are passed back to us.
          </li>
          <li>
            <span className="font-medium">QuickBooks integration data:</span> if we connect the
            Service to QuickBooks Online, invoice, customer, and payment records are synced
            between the Service and our QuickBooks account via Intuit's APIs.
          </li>
          <li>
            <span className="font-medium">Usage data:</span> basic technical information such as
            browser type and device information, collected automatically when you use the
            Service.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-gray-900">How We Use Information</h2>
        <ul className="list-disc list-inside space-y-1">
          <li>To operate staff scheduling, time tracking, and payroll reporting.</li>
          <li>To schedule sessions, communicate with families, and manage waivers.</li>
          <li>To process payments and maintain accurate billing and accounting records.</li>
          <li>To comply with legal, tax, and recordkeeping obligations.</li>
          <li>To maintain the security and integrity of the Service.</li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-gray-900">How We Share Information</h2>
        <p>
          We do not sell personal information. We share information only with service providers
          who help us operate the Service, including:
        </p>
        <ul className="list-disc list-inside space-y-1">
          <li>
            <span className="font-medium">Intuit / QuickBooks</span> — for payment tokenization,
            payment processing, and accounting sync.
          </li>
          <li>
            <span className="font-medium">Google Firebase</span> — for hosting, authentication,
            and data storage.
          </li>
          <li>Other providers used to send email or process billing on our behalf.</li>
        </ul>
        <p>We may also disclose information if required by law or to protect our legal rights.</p>
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-gray-900">Data Retention</h2>
        <p>
          We retain time tracking, scheduling, waiver, and billing records for as long as needed
          to operate the Service and to meet our legal, tax, and business recordkeeping
          obligations.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-gray-900">Your Choices</h2>
        <p>
          You may contact us at any time to ask about the personal information we hold about you,
          request corrections, or ask us to delete information we are not required to retain.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-gray-900">Children's Information</h2>
        <p>
          The Service is used by parents/guardians and staff, not directly by children. Any
          information about a child (such as a name on a schedule or waiver) is provided to us by
          a parent or guardian.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-gray-900">Changes to This Policy</h2>
        <p>
          We may update this Privacy Policy from time to time. The "Effective date" above
          reflects the most recent revision.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-xl font-semibold text-gray-900">Contact Us</h2>
        <p>
          If you have questions about this Privacy Policy, contact us at{' '}
          <a
            href="mailto:operations@kairoslearningsolutions.com"
            className="text-blue-600 underline"
          >
            operations@kairoslearningsolutions.com
          </a>
          .
        </p>
      </section>
    </div>
  </div>
);

export default PrivacyPolicy;
