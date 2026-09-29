// Thin wrapper around Intuit's client-side card/bank-account tokenization
// script, using the HOSTED-FIELDS model: sensitive fields (card number,
// expiry, CVC, bank account/routing number) are rendered by Intuit's own
// script directly inside the DOM containers this module is given — as
// isolated iframes it mounts and owns, the same way Stripe Elements/Square
// Web Payments SDK work. This app's own JavaScript is NEVER given the raw
// values typed into those fields at any point, not even transiently in
// React state — only `tokenize()` is called, which reads directly from
// Intuit's own mounted fields and returns a single-use token. Every caller
// (the public payment page and the staff phone-entry form) only ever
// receives that token back.
//
// VERIFY BEFORE GOING LIVE: the exact script URL and hosted-fields mount
// API below are a best-effort reconstruction of Intuit's documented "Web
// Payments SDK" pattern (matching the create({field: {selector}}) +
// tokenize() shape essentially every modern processor's hosted-fields SDK
// uses), but Intuit's current public docs render as a JS-heavy page that
// couldn't be fully verified while building this, and Intuit has shipped
// more than one generation of this tool. Before real families use this
// page, open the "Web Payments SDK" section of your connected Intuit
// Developer app's dashboard — it shows the exact current script tag and
// starter code for YOUR account/product tier — and update SDK_SCRIPT_URL
// and the mount calls below to match exactly if they differ. Do NOT revert
// to reading raw card/bank values into this app's own state as a
// workaround if the exact API differs — mount fields into new container
// IDs using whatever the current API calls for instead.
//
// MOBILE FONT SIZE — check this specifically during that verification:
// most families will open the emailed link on a phone, and the text
// rendered INSIDE these hosted iframes (card number, expiry, CVC, postal
// code, routing/account number) is styled by whatever config Intuit's own
// `.create({...})` calls accept — not by anything in this app's CSS. If
// the real SDK's `create()` supports a style/font-size option (many
// hosted-fields SDKs do, e.g. a `styles: { base: { fontSize: '16px' } }`
// key), pass one that keeps it at 16px or larger. Below that, iOS Safari
// auto-zooms the whole page on focus — a jarring, well-known mobile bug
// that would hit every single sensitive field on this form.
const SDK_SCRIPT_URL = 'https://js.appcenter.intuit.com/Content/IPP/intuitipp.payments.min.js';

let sdkLoadPromise = null;

const SDK_UNAVAILABLE_MESSAGE = 'The payment provider\'s form could not be loaded. Please try again later or contact us to pay another way.';

export const loadQuickbooksPaymentSdk = () => {
  if (window.intuit?.ipp?.payments) {
    return Promise.resolve();
  }
  if (sdkLoadPromise) return sdkLoadPromise;

  sdkLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SDK_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      // The script loading doesn't guarantee it defined the API this module
      // expects (e.g. an Intuit version/URL mismatch). Treat that like a
      // failed load — reset the cache so Retry actually reloads, and surface
      // a friendly message instead of a raw TypeError later on.
      if (!window.intuit?.ipp?.payments) {
        sdkLoadPromise = null;
        script.remove();
        reject(new Error(SDK_UNAVAILABLE_MESSAGE));
        return;
      }
      resolve();
    };
    script.onerror = () => {
      // A failed load (e.g. a transient network blip) must not permanently
      // poison this module — without resetting the cache, every later
      // mount attempt in the same page session would keep returning this
      // same rejected promise forever, requiring a full page reload to
      // recover. Also remove the dead <script> itself so repeated retries
      // after repeated failures don't leave a pile of failed tags behind.
      sdkLoadPromise = null;
      script.remove();
      reject(new Error('Failed to load the payment provider\'s script. Please check your connection and try again.'));
    };
    document.body.appendChild(script);
  });

  return sdkLoadPromise;
};

// selectors: { number, expiry, cvc, postalCode } — each a container element
// ID (without "#") that Intuit's own hosted iframe fields render into.
// Returns a handle whose tokenize() reads directly from those iframes.
export const mountCardFields = async ({ number, expiry, cvc, postalCode }) => {
  await loadQuickbooksPaymentSdk();
  const card = window.intuit?.ipp?.payments?.card;
  if (typeof card?.create !== 'function') throw new Error(SDK_UNAVAILABLE_MESSAGE);
  const fields = card.create({
    number: { selector: `#${number}` },
    expiry: { selector: `#${expiry}` },
    cvc: { selector: `#${cvc}` },
    postalCode: { selector: `#${postalCode}` }
  });

  return {
    tokenize: () => new Promise((resolve, reject) => {
      fields.tokenize((response) => {
        if (response?.value) {
          resolve(response.value);
        } else {
          reject(new Error(response?.errors?.[0]?.moreInfo || 'Could not process that card. Please double-check it and try again.'));
        }
      });
    }),
    destroy: () => fields.destroy?.()
  };
};

// selectors: { accountNumber, routingNumber } — same hosted-iframe model as
// mountCardFields. accountType/name are not considered sensitive
// cardholder-data-equivalent fields and are passed at tokenize time rather
// than mounted.
export const mountBankFields = async ({ accountNumber, routingNumber }) => {
  await loadQuickbooksPaymentSdk();
  const bankAccount = window.intuit?.ipp?.payments?.bankAccount;
  if (typeof bankAccount?.create !== 'function') throw new Error(SDK_UNAVAILABLE_MESSAGE);
  const fields = bankAccount.create({
    accountNumber: { selector: `#${accountNumber}` },
    routingNumber: { selector: `#${routingNumber}` }
  });

  return {
    tokenize: (accountType, name) => new Promise((resolve, reject) => {
      fields.tokenize({ accountType, name }, (response) => {
        if (response?.value) {
          resolve(response.value);
        } else {
          reject(new Error(response?.errors?.[0]?.moreInfo || 'Could not process that bank account. Please double-check it and try again.'));
        }
      });
    }),
    destroy: () => fields.destroy?.()
  };
};
