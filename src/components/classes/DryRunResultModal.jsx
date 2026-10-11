import Modal from '../Modal';
import Button from '../ui/Button';
import Notice from '../ui/Notice';
import useAdminLayout from '../admin/useAdminLayout';

const SKIPPED_MESSAGES = {
  billing_disabled: 'Invoicing is turned off.',
  quickbooks_disconnected: "QuickBooks isn't connected."
};

const sectionTitle = { fontSize: '15px', fontWeight: 700, color: '#111827', margin: '0 0 8px' };
const rowStyle = {
  padding: '12px',
  backgroundColor: '#f9fafb',
  border: '1px solid #e5e7eb',
  borderRadius: '8px'
};

// Result of a billing run that wrote nothing (dryRun: true). Shows what
// would be invoiced and what would be skipped, with the server's reasons.
// Totals are server-formatted strings; nothing is summed here.
const DryRunResultModal = ({ isOpen, onClose, result, onConfirmRun, busy = false }) => {
  const { isMobile, btnSize } = useAdminLayout();
  const invoices = result?.invoices || [];
  const blocked = result?.blocked || [];
  const remaining = result?.remaining || 0;
  const skippedMessage = result?.skipped
    ? (SKIPPED_MESSAGES[result.skipped] || 'Nothing can be invoiced right now.')
    : null;
  const canRun = Boolean(onConfirmRun) && !skippedMessage && invoices.length > 0;

  const footer = (
    <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
      <Button variant="secondary" size={btnSize} onClick={onClose} disabled={busy}>
        {onConfirmRun ? 'Cancel' : 'Close'}
      </Button>
      {onConfirmRun && (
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
          <Notice tone="info">
            This is a preview. Nothing has been created or sent.
          </Notice>

          {skippedMessage && <Notice tone="warning">{skippedMessage}</Notice>}

          <section aria-labelledby="dry-run-would-bill">
            <h3 id="dry-run-would-bill" style={sectionTitle}>Would be invoiced</h3>
            {invoices.length === 0 ? (
              <div style={{ fontSize: '14px', color: '#4b5563' }}>Nothing is due to be invoiced right now.</div>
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
                      <div style={{ fontWeight: 600, fontSize: '14px', color: '#111827', overflowWrap: 'anywhere' }}>
                        {invoice.familyEmail}
                      </div>
                      <ul style={{ listStyle: 'none', margin: '4px 0 0', padding: 0 }}>
                        {(invoice.lines || []).map((line, lineIndex) => (
                          <li key={line.lineId || lineIndex} style={{ fontSize: '13px', color: '#4b5563' }}>
                            {line.description}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div
                      style={{
                        fontWeight: 600,
                        fontSize: '14px',
                        color: '#111827',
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
              <p style={{ fontSize: '13px', color: '#4b5563', margin: '10px 0 0' }}>
                {remaining} more {remaining === 1 ? 'family' : 'families'} will be handled on the next run.
              </p>
            )}
          </section>

          <section aria-labelledby="dry-run-wont-bill">
            <h3 id="dry-run-wont-bill" style={sectionTitle}>Won&apos;t be billed</h3>
            {blocked.length === 0 ? (
              <div style={{ fontSize: '14px', color: '#4b5563' }}>Every active student is covered.</div>
            ) : (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {blocked.map((item, index) => (
                  <li key={item.enrollmentId || index} style={{ ...rowStyle, fontSize: '14px', color: '#374151' }}>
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
