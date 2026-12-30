import { textSize, radius } from '../../styles/scale';
import { useState } from 'react';
import Button from '../ui/Button';
import useConfirm from '../../hooks/useConfirm';
import { previewQuickbooksImport, runQuickbooksImport } from '../../services/quickbooksImportService';
import { cardStyle, cardHeaderTitleStyle, helpTextStyle, tableStyle, tableHeadCellStyle, tableCellStyle } from '../../styles/common';
import useAdminLayout from './useAdminLayout';
import { formatUsd } from '@shared/money.mjs';
import { colors } from '@shared/colors.mjs';
import { errorText } from '../../services/callableErrors';

const plural = (count, word) => `${count} ${count === 1 ? word : `${word}s`.replace(/ys$/, 'ies')}`;

const cell = { ...tableCellStyle, borderBottom: `1px solid ${colors.page}`, verticalAlign: 'top' };

// Brings existing QuickBooks customers in as families (extra emails become
// parent logins) and their open invoices in as sent invoices, so families
// can use the parent portal from day one. Always previews first.
const QuickbooksImportCard = ({ user, onError, onSuccess }) => {
  const confirm = useConfirm();
  const { btnSize } = useAdminLayout();
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);

  const handlePreview = async () => {
    setBusy('preview');
    setResult(null);
    onError('');
    try {
      setPlan(await previewQuickbooksImport(user));
    } catch (err) {
      console.error('QuickBooks import preview failed:', err);
      onError(errorText(err, 'Could not read QuickBooks. Try again in a minute.'));
    } finally {
      setBusy('');
    }
  };

  const handleRun = async () => {
    const s = plan.summary;
    if (!(await confirm({
      title: 'Import from QuickBooks?',
      message: `This adds ${plural(s.familiesToCreate, 'new family')}, updates ${plural(s.familiesToUpdate, 'family')}, adds ${plural(s.extraParentEmails, 'parent login')} and imports ${plural(s.invoicesToImport, 'open invoice')} (${formatUsd(s.openBalanceCents)}). Nothing in QuickBooks changes and no emails are sent. Running it again later only adds what's new.`,
      confirmLabel: 'Import',
    }))) {
      return;
    }
    setBusy('run');
    onError('');
    try {
      const done = await runQuickbooksImport(user);
      setResult(done);
      setPlan(null);
      const more = done.invoicesLeftForNextRun ? ` ${done.invoicesLeftForNextRun} invoice(s) are left: run the import again.` : '';
      const failed = done.failed ? ` ${done.failed} item(s) failed and were skipped. It's safe to run again.` : '';
      onSuccess(`Imported ${plural(done.familiesCreated, 'new family')}, updated ${plural(done.familiesUpdated, 'family')}, added ${plural(done.extraParentEmailsAdded, 'parent login')} and ${plural(done.invoicesImported, 'invoice')}.${more}${failed}`);
    } catch (err) {
      console.error('QuickBooks import failed:', err);
      onError(errorText(err, 'The import did not finish. It is safe to run again.'));
    } finally {
      setBusy('');
    }
  };

  const s = plan && plan.summary;
  const nothingToDo = s && s.familiesToCreate === 0 && s.familiesToUpdate === 0 && s.extraParentEmails === 0 && s.invoicesToImport === 0;

  return (
    <div style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
      <div style={{ padding: '16px 20px', borderBottom: `1px solid ${colors.line}` }}>
        <h2 style={cardHeaderTitleStyle}>Import families from QuickBooks</h2>
      </div>
      <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <p style={{ ...helpTextStyle, margin: 0 }}>
          Adds each QuickBooks customer with an email as a family, so they can sign in to the parent
          portal. Other emails on the same customer become extra parent logins. Open invoices come in
          with their Pay links, and are marked paid here when they're paid in QuickBooks. Nothing in
          QuickBooks changes and no emails are sent. Families already in the kiosk keep their details.
        </p>
        <div>
          <Button variant="secondary" size={btnSize} onClick={handlePreview} disabled={Boolean(busy)}>
            {busy === 'preview' ? 'Reading QuickBooks…' : plan ? 'Refresh preview' : 'Preview import'}
          </Button>
        </div>

        {plan && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }} data-testid="qb-import-preview">
            <div style={{ fontSize: textSize.body, color: colors.text, lineHeight: 1.6 }}>
              <strong>{plural(s.familiesToCreate, 'new family')}</strong>, {plural(s.familiesToUpdate, 'family')} to update,{' '}
              <strong>{plural(s.extraParentEmails, 'extra parent login')}</strong>,{' '}
              <strong>{plural(s.invoicesToImport, 'open invoice')}</strong> ({formatUsd(s.openBalanceCents)} owed).
              {s.invoicesAlreadyInKiosk > 0 && <> {plural(s.invoicesAlreadyInKiosk, 'invoice')} already in the kiosk.</>}
            </div>

            {plan.families.length > 0 && (
              <div style={{ overflowX: 'auto', maxHeight: '360px', overflowY: 'auto', border: `1px solid ${colors.line}`, borderRadius: radius.box }}>
                <table style={tableStyle}>
                  <thead>
                    <tr>
                      <th scope="col" style={tableHeadCellStyle}>Family</th>
                      <th scope="col" style={tableHeadCellStyle}>Signs in with</th>
                      <th scope="col" style={tableHeadCellStyle}>Open invoices</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.families.map((family) => (
                      <tr key={family.familyEmail}>
                        <td style={cell}>
                          {family.contactName || '(no name)'}
                          {family.action === 'update' && <span style={{ color: colors.textSoft }}> (already here)</span>}
                        </td>
                        <td style={cell}>
                          {family.familyEmail}
                          {family.newExtraParentEmails.map((email) => (
                            <div key={email} style={{ color: colors.brand }}>+ {email}</div>
                          ))}
                        </td>
                        <td style={cell}>{family.openInvoiceCount ? `${family.openInvoiceCount} (${formatUsd(family.openBalanceCents)})` : 'None'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {(plan.skippedCustomers.length > 0 || plan.skippedInvoices.length > 0 || plan.warnings.length > 0) && (
              <details style={{ fontSize: textSize.note, color: colors.textBody }}>
                <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
                  Left out or worth a look ({plan.skippedCustomers.length + plan.skippedInvoices.length + plan.warnings.length})
                </summary>
                <ul style={{ margin: '8px 0 0', paddingLeft: '18px', lineHeight: 1.6 }}>
                  {plan.skippedCustomers.map((c) => <li key={`c${c.quickbooksCustomerId}`}>{c.name || `Customer ${c.quickbooksCustomerId}`}: {c.reason}</li>)}
                  {plan.skippedInvoices.map((i) => <li key={`i${i.quickbooksInvoiceId}`}>Invoice {i.docNumber ? `#${i.docNumber}` : i.quickbooksInvoiceId}: {i.reason}</li>)}
                  {plan.warnings.map((w) => <li key={w}>{w}</li>)}
                </ul>
              </details>
            )}

            <div>
              <Button size={btnSize} onClick={handleRun} disabled={Boolean(busy) || nothingToDo}>
                {busy === 'run' ? 'Importing…' : nothingToDo ? 'Nothing new to import' : 'Import'}
              </Button>
            </div>
          </div>
        )}

        {result && !plan && result.invoicesWithoutPayLink > 0 && (
          <p style={{ ...helpTextStyle, margin: 0 }}>
            {plural(result.invoicesWithoutPayLink, 'invoice')} came in without a Pay link. In QuickBooks, turn on online
            payments for those invoices so parents can pay from the portal.
          </p>
        )}
      </div>
    </div>
  );
};

export default QuickbooksImportCard;
