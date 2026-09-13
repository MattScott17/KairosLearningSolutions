// Thin wrapper around Intuit's client-side card/bank-account tokenization
// script. Deliberately isolated in its own module: card/bank data is
// collected and tokenized entirely in the browser by Intuit's own script —
// this file's job is only to load that script and call it, never to see or
// forward raw card/bank data itself. Every caller (the public payment page
// and the staff phone-entry form) only ever receives the resulting token
// back from the functions here.
//
// VERIFY BEFORE GOING LIVE: the exact script URL and tokenize() call shape
// below are based on Intuit's documented "Web Payments SDK" pattern, but
// Intuit has shipped more than one generation of this tool over the years
// and its current public docs render as a JS-heavy page that couldn't be
// fully verified while building this. Before real families use this page,
// open the "Web Payments SDK" section of your connected Intuit Developer
// app's dashboard — it shows the exact current script tag and starter code
// for YOUR account/product tier — and update SDK_SCRIPT_URL and the two
// tokenize functions below to match exactly if they differ.
const SDK_SCRIPT_URL = 'https://js.appcenter.intuit.com/Content/IPP/intuitipp.payments.min.js';

let sdkLoadPromise = null;

export const loadQuickbooksPaymentSdk = () => {
  if (window.intuit?.ipp?.payments) {
    return Promise.resolve();
  }
  if (sdkLoadPromise) return sdkLoadPromise;

  sdkLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SDK_SCRIPT_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load the payment provider\'s script. Please check your connection and try again.'));
    document.body.appendChild(script);
  });

  return sdkLoadPromise;
};

const tokenize = (payload) => new Promise((resolve, reject) => {
  window.intuit.ipp.payments.tokenize(payload, (response) => {
    if (response?.value) {
      resolve(response.value);
    } else {
      reject(new Error(response?.errors?.[0]?.moreInfo || 'Could not process that payment information. Please double-check it and try again.'));
    }
  });
});

// cardDetails: { number, expMonth, expYear, cvc, postalCode }
export const tokenizeCard = async (cardDetails) => {
  await loadQuickbooksPaymentSdk();
  return tokenize({
    card: {
      number: cardDetails.number,
      expMonth: cardDetails.expMonth,
      expYear: cardDetails.expYear,
      cvc: cardDetails.cvc,
      address: { postalCode: cardDetails.postalCode }
    }
  });
};

// bankDetails: { accountNumber, routingNumber, accountType, name }
export const tokenizeBankAccount = async (bankDetails) => {
  await loadQuickbooksPaymentSdk();
  return tokenize({
    bankAccount: {
      accountNumber: bankDetails.accountNumber,
      routingNumber: bankDetails.routingNumber,
      accountType: bankDetails.accountType,
      name: bankDetails.name
    }
  });
};
