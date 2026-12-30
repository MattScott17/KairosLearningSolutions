import { textSize, radius } from '../../styles/scale';
import Modal from '../Modal';
import Button from '../ui/Button';
import Notice from '../ui/Notice';
import useAdminLayout from '../admin/useAdminLayout';
import { colors } from '@shared/colors.mjs';

const NOTICE_MESSAGES = {
  billing_disabled: 'Invoicing is turned off. This preview shows what a run would do for students already set up for invoicing; a real run is unavailable until you turn invoicing on.',
  quickbooks_disconnected: "QuickBooks isn't connected, so a real run is unavailable."
};

const sectionTitle = { fontSize: textSize.roomy, fontWeight: 700, color: colors.text, margin: '0 0 8px' };
const rowStyle = {
  padding: '12px',
  backgroundColor: colors.panel,
  border: `1px solid ${colors.line}`,
  borderRadius: radius.box
};

// Result of a billing run that wrote nothing (dryRun: true). Shows what
// would be invoiced and what would be skipped, with the server's reasons.
// Totals are server-formatted strings; nothing is summed here.
const DryRunResultModal = ({ isOpen, onClose, result, onConfirmRun, busy = false, error = '' }) => {
  const { isMobile, btnSize } = useAdminLayout();
  const invoices = result?.invoices || [];
  const blocked = result?.blocked || [];
  const remaining = result?.remaining || 0;
  // `skipped` carries the same reason codes as `notices`; fold it in.
  const notices = [...new Set([...(result?.notices || []), ...(result?.skipped ? [result.skipped] : [])])];
  const runBlocked = notices.includes('billing_disabled') || notices.includes('quickbooks_disconnected');
  const billingOff = result?.billingOffEnrollments || 0;
  const showRun = Boolean(onConfirmRun) && !runBlocked;
  // After a failed run the preview is stale (some invoices may exist now), so
  // it cannot be run again from here.
  const canRun = showRun && invoices.length > 0 && !error;

  const footer = (
    <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
      <Button variant="secondary" size={btnSize} onClick={onClose} disabled={busy}>
        {showRun ? 'Cancel' : 'Close'}
      </Button>
      {showRun && (
        <Button size={btnSize} onClick={onConfirmRun} disabled={busy || !canRun}>
          {busy ? 'Creating invoices…' : 'Create these invoices'}
        </Button>
      )}
    </div>
  );

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Billing run preview" size="lg" footer={footer}>
      {result && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {error && (
            <Notice tone="error">
              The billing run didn&apos;t complete. {error} Check the Invoices list before trying again — some invoices may already have been created.
            </Notice>
          )}
          {!error && (
            <Notice tone="info">
              This is a preview. Nothing has been created or sent.
            </Notice>
          )}

          {notices.map((code) => (
            <Notice key={code} tone="warning">
              {NOTICE_MESSAGES[code] || 'A real run is unavailable right now.'}
            </Notice>
          ))}

          {billingOff > 0 && (
            <Notice tone="info">
              {billingOff} enrolled {billingOff === 1 ? 'student has' : 'students have'} billing turned off and will not be invoiced. Turn billing on for a student from the class roster.
            </Notice>
          )}

          <section aria-labelledby="dry-run-would-bill">
            <h3 id="dry-run-would-bill" style={sectionTitle}>Would be invoiced</h3>
            {invoices.length === 0 ? (
              <div style={{ fontSize: textSize.body, color: colors.textMuted }}>
                {notices.length > 0 || billingOff > 0 || blocked.length > 0
                  ? 'No invoices would be created.'
                  : 'Nothing is due to be invoiced right now.'}
              </div>
            ) : (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {invoices.map((invoice, index) => (
                  <li
                    key={invoice.invoiceId || invoice.requestId || `${invoice.familyEmail}-${index}`}
                    style={{
                      ...rowStyle,
                      display: 'flex',
                      flexDirection: isMobile ? 'column' : 'row',
                      justifyContent: 'space-between',
                      gap: '8px'
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: textSize.body, color: colors.text, overflowWrap: 'anywhere' }}>
                        {invoice.familyEmail}
                      </div>
                      <ul style={{ listStyle: 'none', margin: '4px 0 0', padding: 0 }}>
                        {(invoice.lines || []).map((line, lineIndex) => (
                          <li key={line.lineId || lineIndex} style={{ fontSize: textSize.note, color: colors.textMuted }}>
                            {line.description}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div
                      style={{
                        fontWeight: 600,
                        fontSize: textSize.body,
                        color: colors.text,
                        textAlign: isMobile ? 'left' : 'right',
                        fontVariantNumeric: 'tabular-nums',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {invoice.total?.display}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {remaining > 0 && (
              <p style={{ fontSize: textSize.note, color: colors.textMuted, margin: '10px 0 0' }}>
                {remaining} more {remaining === 1 ? 'family' : 'families'} will be handled on the next run.
              </p>
            )}
          </section>

          <section aria-labelledby="dry-run-wont-bill">
            <h3 id="dry-run-wont-bill" style={sectionTitle}>Won&apos;t be billed</h3>
            {blocked.length === 0 ? (
              <div style={{ fontSize: textSize.body, color: colors.textMuted }}>
                {notices.length > 0 || billingOff > 0 ? 'No students are being held back by a billing problem.' : 'Every active student is covered.'}
              </div>
            ) : (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {blocked.map((item, index) => (
                  <li key={item.enrollmentId || index} style={{ ...rowStyle, fontSize: textSize.body, color: colors.textBody }}>
                    <span style={{ fontWeight: 600 }}>{item.studentName} — {item.className}:</span>{' '}
                    {item.message}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </Modal>
  );
};

export default DryRunResultModal;
