// How to reach the office, and what counts as an email address.
export const OFFICE = {
  name: 'Kairos Learning Solutions',
  phone: '(831) 500-2520',
  email: 'operations@kairoslearningsolutions.com',
  address: '836 S Main St, Salinas, CA 93901'
};

// Where the kiosk lives: links and the logo in emails point here.
export const KIOSK_URL = 'https://time-kiosk.vercel.app';
export const EMAIL_LOGO_URL = `${KIOSK_URL}/kairos-logo.png`;

export const cleanEmail = (email) => String(email || '').trim().toLowerCase();

// Addresses become Firestore document ids, so "/" and names like "__x__" are
// refused.
export const isEmail = (email) => (
  /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(email)
  && !/^__.*__@/.test(email)
  && !/^__.*__$/.test(email)
);
