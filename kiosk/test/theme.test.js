// The colors: one list, the same in the style sheet, and readable.
import { textSize } from '../src/styles/scale.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EVENT_COLORS, colors } from '../functions/shared/colors.mjs';

const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');

test('the style sheet has the same colors as the shared list', () => {
  const root = css.slice(css.indexOf(':root'), css.indexOf('}', css.indexOf(':root')));
  const inCss = Object.fromEntries([...root.matchAll(/--([\w-]+): (#\w+);/g)]
    .map(([, name, value]) => [name.replace(/-(\w)/g, (_, letter) => letter.toUpperCase()), value]));
  assert.deepEqual(inCss, colors);
});

test('no two names share a color', () => {
  assert.equal(new Set(Object.values(colors)).size, Object.keys(colors).length);
});

// WCAG AA: small text needs 4.5 to 1.
const light = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => {
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const readable = (text, ...backs) => backs.forEach((back) => {
  const ratio = contrast(colors[text], colors[back]);
  assert.ok(ratio >= 4.5, `${text} on ${back} is only ${ratio.toFixed(2)} to 1`);
});

test('text colors are readable on the backgrounds they sit on', () => {
  ['text', 'textBody', 'textMuted'].forEach((name) => readable(name, 'white', 'panel', 'page', 'line'));
  readable('textSoft', 'white', 'panel');
  readable('brand', 'white', 'panel', 'brandTint');
  readable('brandDark', 'white', 'brandTint', 'brandBorder');
  ['danger', 'success', 'warning', 'info'].forEach((name) => readable(name, 'white', 'panel', `${name}Tint`));
  readable('accent', 'white', 'panel');
  readable('white', 'brand', 'brandDark', 'danger', 'success', 'warning', 'info', 'accent', 'textMuted');
});

test('the colors saved on calendar events never change', () => {
  assert.deepEqual(EVENT_COLORS, {
    green: '#4e6b35', blue: '#2563eb', purple: '#7c3aed', orange: '#d97706', red: '#dc2626'
  });
});

test('form boxes are 16px or larger, so an iPad does not zoom in when one is tapped', () => {
  const styles = readFileSync(new URL('../src/styles/common.js', import.meta.url), 'utf8');
  const box = styles.slice(styles.indexOf('inputStyle = {'), styles.indexOf('};', styles.indexOf('inputStyle = {')));
  assert.match(box, /fontSize: textSize\.input/);
  assert.ok(parseInt(textSize.input, 10) >= 16);
  assert.doesNotMatch(styles.match(/smallInputStyle = .*/)[0], /fontSize/);
});
