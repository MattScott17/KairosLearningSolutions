'use strict';

// Names on PDFs. A PDF's built-in fonts only know Western European letters,
// and swap the rest for wrong ones without an error.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fontkit = require('fontkit');
const { buildLiabilityWaiverPdf, buildPhotoConsentPdf } = require('../../waiverPdfTemplates');

const NAMES = ['José Muñoz-Peña', 'Łukasz Żółć', 'Nguyễn Thị Ánh', 'Ζωή Παππά', 'Олена Ковальчук', "D’Angelo O'Brien", 'Şeyma Çağlar'];

test('the fonts on our PDFs have every letter in families\' names', () => {
  for (const weight of ['Regular', 'Bold']) {
    const font = fontkit.openSync(path.join(__dirname, `../../assets/NotoSans-${weight}.ttf`));
    for (const name of NAMES) {
      for (const letter of name) assert.ok(font.hasGlyphForCodePoint(letter.codePointAt(0)), `${weight} has no "${letter}" (${name})`);
    }
  }
});

test('both signed forms use that font for everything but the signature, and stay one page', async () => {
  const longName = 'Maria Guadalupe Hernández-Villaseñor de la Cruz';
  const shared = { contactPhone: '(831) 555-0100', signedDate: 'January 1, 2027', signedByName: longName };
  const files = {
    liability: await buildLiabilityWaiverPdf({ ...shared, studentName: longName, healthInsuranceCompany: 'Blue Shield of California', healthInsurancePolicyNumber: 'XEH-1234567890' }),
    photo: await buildPhotoConsentPdf({ ...shared, studentFullName: longName, studentDob: '2015-04-03', parentName: longName, contactEmail: 'maria.hernandez@example.com', consentGranted: true })
  };
  for (const [name, file] of Object.entries(files)) {
    const text = file.toString('latin1');
    assert.match(text, /NotoSans/, name);
    assert.doesNotMatch(text, /Helvetica/, name);
    assert.equal((text.match(/\/Type \/Page\b(?!s)/g) || []).length, 1, `${name} runs past one page`);
  }
});
