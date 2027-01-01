// PDF templates for the two documents Kairos needs signed: the Liability
// Release Waiver and the Photo/Video Consent form. Text reproduced from the
// source documents provided directly by the business owner. Kept in its own
// module, separate from index.js's plain async Cloud Function definitions,
// since this is a different kind of code (React component tree describing a
// PDF layout) — imported into index.js, not deployed as its own function.
const React = require('react');
const path = require('path');
const { Document, Page, Text, View, Image, StyleSheet, Font, renderToBuffer } = require('@react-pdf/renderer');

const KAIROS_LOGO_PATH = path.join(__dirname, 'assets/kairos-logo.png');

// Registered once at module load — bundled locally (functions/assets/), no
// network fetch at request time. The typed name is rendered directly in
// this cursive font as the signature; no canvas/PNG conversion step needed
// since there's no live web preview to keep in sync with the PDF, unlike
// the reference implementation this pattern is modeled on.
Font.register({
  family: 'Dancing Script',
  src: path.join(__dirname, 'assets/DancingScript-Regular.woff')
});

// The PDF format's own fonts only know Western European letters: "Łukasz" came
// out as "Aukasz" on a signed waiver. These cover every Latin, Greek and
// Cyrillic letter, Vietnamese included.
Font.register({
  family: 'Noto Sans',
  fonts: [
    { src: path.join(__dirname, 'assets/NotoSans-Regular.ttf') },
    { src: path.join(__dirname, 'assets/NotoSans-Bold.ttf'), fontWeight: 700 }
  ]
});

const styles = StyleSheet.create({
  page: { padding: 40, fontSize: 10, fontFamily: 'Noto Sans', lineHeight: 1.4 },
  logo: { width: 140, marginBottom: 12, alignSelf: 'center' },
  h1: { fontSize: 16, fontWeight: 700, marginBottom: 8, textAlign: 'center' },
  h2: { fontSize: 12, fontWeight: 700, marginBottom: 14, textAlign: 'center' },
  field: { marginBottom: 8 },
  fieldLabel: { fontWeight: 700 },
  paragraph: { marginBottom: 10 },
  bullet: { marginBottom: 10, marginLeft: 4 },
  signatureBlock: { marginTop: 24 },
  signatureLine: { marginTop: 4, marginBottom: 14 },
  signatureName: { fontFamily: ['Dancing Script', 'Noto Sans'], fontSize: 26, marginTop: 4 }
});

const e = React.createElement;

// Shared "Label: value" row, used by both templates below.
const field = (label, value) => e(View, { style: styles.field }, e(Text, null, e(Text, { style: styles.fieldLabel }, `${label}: `), value || ''));

const buildLiabilityWaiverPdf = async ({
  studentName,
  healthInsuranceCompany,
  healthInsurancePolicyNumber,
  contactPhone,
  signedDate,
  signedByName
}) => {
  const doc = e(Document, null,
    e(Page, { size: 'LETTER', style: styles.page },
      e(Image, { src: KAIROS_LOGO_PATH, style: styles.logo }),
      e(Text, { style: styles.h1 }, 'Kairos Learning Solutions, LLC'),
      e(Text, { style: styles.h2 }, 'Liability Release Waiver'),

      field('Student Name', studentName),
      e(View, { style: styles.field },
        e(Text, null,
          e(Text, { style: styles.fieldLabel }, 'Health Insurance Company: '), healthInsuranceCompany || '',
          '     ', e(Text, { style: styles.fieldLabel }, 'Policy Number: '), healthInsurancePolicyNumber || '')),
      e(View, { style: styles.field },
        e(Text, null,
          e(Text, { style: styles.fieldLabel }, 'Best Phone Number: '), contactPhone || '', ' (in case of emergency)')),

      e(Text, { style: styles.paragraph },
        'Thank you for being a part of the Kairos community! We are thrilled to offer your family many ' +
        'learning opportunities they would not get in other educational settings. Through curiosity, inquiry, ' +
        'conversation, and movement we allow your child to safely stretch their comfort zone and grow in a safe ' +
        'and loving environment. However, as with everything in life, there are risks involved, and Kairos ' +
        'Learning Solutions, LLC cannot be held liable for any accidents or injury.'),

      e(Text, { style: styles.paragraph },
        e(Text, { style: styles.fieldLabel }, 'Please read and sign below.'), ' By Signing Below I/We:'),

      e(Text, { style: styles.bullet },
        '- I/We the parent(s) hereby give my/our approval for my/our child to participate in any/all ' +
        'activities at Kairos Learning Solutions. I/We will notify the teacher/staff of Kairos Learning ' +
        'Solutions, LLC should I/We choose for my/our child to avoid specific activities for any reason.'),

      e(Text, { style: styles.bullet },
        '- I/We assume all risks and hazards incidental to such participation with Kairos Learning Solutions, ' +
        'LLC, including, but not limited to, transportation to and from school, field trips and activities, ' +
        'accidents, injury or death while at Kairos or while my/our child is in the care of teachers/staff of ' +
        'Kairos Learning Solutions, LLC. I/We do hereby waive, absolve, indemnify and agree to hold harmless ' +
        'Kairos Learning Solutions, LLC and their staff and guest participants and persons transporting/' +
        'teaching my/our child.'),

      e(Text, { style: styles.bullet },
        '- I/We understand medical insurance will NOT be provided by Kairos Learning Solutions, LLC. and all ' +
        'medical costs incurred while in the care of Kairos Learning Solutions, LLC is my/our responsibility.'),

      e(Text, { style: styles.bullet },
        '- I/We agree in the event of an emergency that requires immediate action before I/We can be reached ' +
        'by a staff member of Kairos Learning Solutions, LLC to use their best judgment in the treatment/care ' +
        'of my/our child, including but not limited to, CPR, bandaging, transportation to the emergency room, ' +
        'and administering medication to treat severe acute conditions such as allergic reaction, snake bite etc.'),

      e(View, { style: styles.signatureBlock },
        e(Text, { style: styles.field }, e(Text, { style: styles.fieldLabel }, 'Date: '), signedDate || ''),
        e(Text, { style: styles.fieldLabel }, 'Parent/Guardian Signature:'),
        e(Text, { style: styles.signatureName }, signedByName || ''),
        e(Text, { style: { marginTop: 24 } }, e(Text, { style: styles.fieldLabel }, 'Print Parent/Guardian Name: '), signedByName || '')
      )
    )
  );

  return renderToBuffer(doc);
};

const buildPhotoConsentPdf = async ({
  studentFullName,
  studentDob,
  parentName,
  contactEmail,
  contactPhone,
  consentGranted,
  signedDate,
  signedByName
}) => {
  const doc = e(Document, null,
    e(Page, { size: 'LETTER', style: styles.page },
      e(Image, { src: KAIROS_LOGO_PATH, style: styles.logo }),
      e(Text, { style: styles.h2 }, 'Kairos Learning Solutions - Photo and Video Consent Form'),

      e(Text, { style: [styles.fieldLabel, { marginBottom: 6 }] }, 'Student Information'),
      e(View, { style: styles.field },
        e(Text, null,
          e(Text, { style: styles.fieldLabel }, 'Full Name: '), studentFullName || '',
          '     ', e(Text, { style: styles.fieldLabel }, 'Date of Birth: '), studentDob || '')),
      field('Parent/Guardian Name', parentName),
      field('Contact Email', contactEmail),
      field('Contact Phone', contactPhone),

      e(Text, { style: [styles.fieldLabel, { marginTop: 8 }] }, 'Consent Agreement:'),
      e(Text, { style: styles.paragraph },
        `I, the undersigned, hereby grant Kairos Learning Solutions permission to use photographs and/or ` +
        `videos of my child, ${studentFullName || ''}, for the purposes described below. I understand and agree ` +
        `to the terms outlined in this consent form.`),

      e(Text, { style: styles.fieldLabel }, 'Usage Purposes:'),
      e(Text, { style: styles.paragraph },
        'The photographs and/or videos of my child may be used for displaying student pictures on the Kairos ' +
        'Learning Solutions website, official social media profiles, or marketing materials.'),

      e(Text, { style: styles.fieldLabel }, 'Consent Options:'),
      e(Text, { style: styles.paragraph },
        `[${consentGranted ? 'X' : ' '}] Yes, I grant permission: I hereby authorize Kairos Learning Solutions ` +
        `to use photographs and/or videos of my child for the purposes listed above.`),
      e(Text, { style: styles.paragraph },
        `[${consentGranted ? ' ' : 'X'}] No, I do not grant permission: I do not authorize Kairos Learning ` +
        `Solutions to use photographs and/or videos of my child for the purposes listed above.`),

      e(Text, { style: styles.fieldLabel }, 'Duration of Consent:'),
      e(Text, { style: styles.paragraph },
        'This consent will remain valid until further notice from me. I understand that I may revoke this ' +
        'consent at any time by providing written notice to Kairos Learning Solutions.'),

      e(Text, { style: styles.fieldLabel }, 'Additional Information:'),
      e(Text, { style: styles.paragraph },
        'I affirm that I am the legal parent/guardian of the child named above and have the authority to grant ' +
        'this consent. I also understand that my child\'s photographs and/or videos may be used in conjunction ' +
        'with other images and may be altered or edited for the purposes listed above.'),

      e(Text, { style: styles.paragraph },
        'By signing below, I acknowledge that I have read and understood this consent form and agree to its terms.'),

      e(View, { style: styles.signatureBlock },
        e(Text, { style: styles.fieldLabel }, 'Signature:'),
        e(Text, { style: styles.signatureName }, signedByName || ''),
        e(Text, { style: { marginTop: 26 } }, e(Text, { style: styles.fieldLabel }, 'Date: '), signedDate || ''),
        e(Text, { style: { marginTop: 10 } }, e(Text, { style: styles.fieldLabel }, '(Parent/Guardian) Printed Name: '), signedByName || '')
      )
    )
  );

  return renderToBuffer(doc);
};

module.exports = { buildLiabilityWaiverPdf, buildPhotoConsentPdf };
