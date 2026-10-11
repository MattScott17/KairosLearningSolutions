import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/config';
import { ownerAuthArgs } from './authService';

// Money moves only through QuickBooks. These callables create/inspect the
// invoices this app queued there; amounts arrive as { cents, display, input }.
const runClassBillingNowCallable = httpsCallable(functions, 'runClassBillingNow');
const listClassInvoicesCallable = httpsCallable(functions, 'listClassInvoices');
const retryClassInvoiceCallable = httpsCallable(functions, 'retryClassInvoice');
const resendClassInvoiceCallable = httpsCallable(functions, 'resendClassInvoice');
const refreshClassInvoiceStatusesCallable = httpsCallable(functions, 'refreshClassInvoiceStatuses');
const rebillClassInvoiceCallable = httpsCallable(functions, 'rebillClassInvoice');

// { dryRun: true } computes exactly what a real run would invoice and
// writes nothing — and works while invoicing is switched off, reporting that in
// `notices` ('billing_disabled' | 'quickbooks_disconnected'). Resolves
// { dryRun, skipped, notices, billingOffEnrollments, todayStr, created,
// remaining, total, invoices: [{ familyEmail, total, lines, ... }],
// blocked: [{ studentName, className, code, message }] }.
export const runClassBillingNow = async ({ dryRun }, currentUser) => {
  const response = await runClassBillingNowCallable({ dryRun, ...ownerAuthArgs(currentUser) });
  return response.data;
};

export const listClassInvoices = async (currentUser) => {
  const response = await listClassInvoicesCallable(ownerAuthArgs(currentUser));
  return response.data.invoices || [];
};

export const retryClassInvoice = async (invoiceId, currentUser) => {
  const response = await retryClassInvoiceCallable({ invoiceId, ...ownerAuthArgs(currentUser) });
  return response.data.invoice;
};

export const resendClassInvoice = async (invoiceId, currentUser) => {
  const response = await resendClassInvoiceCallable({ invoiceId, ...ownerAuthArgs(currentUser) });
  return response.data.invoice;
};

// A voided tuition invoice keeps its periods marked billed. This releases
// them so the next billing run invoices those periods again.
export const rebillClassInvoice = async (invoiceId, currentUser) => {
  const response = await rebillClassInvoiceCallable({ invoiceId, ...ownerAuthArgs(currentUser) });
  return response.data;
};

export const refreshClassInvoiceStatuses = async (currentUser) => {
  const response = await refreshClassInvoiceStatusesCallable(ownerAuthArgs(currentUser));
  return response.data.summary;
};
