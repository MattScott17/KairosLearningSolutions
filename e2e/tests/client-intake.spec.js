import { test, expect } from '@playwright/test';
import { enterPin } from './helpers.js';
import { OWNER_PIN } from '../global-setup.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await enterPin(page, OWNER_PIN);
  await page.getByRole('button', { name: 'Client Intake' }).click();
});

test('a new lead appears in the Leads tab after submitting', async ({ page }) => {
  await page.getByRole('textbox', { name: 'Contact Name' }).fill('Playwright Test Parent');
  await page.locator('input[type="email"]').first().fill('playwright-test@example.com');
  await page.getByRole('textbox', { name: 'Student Name' }).fill('Playwright Test Kid');

  await page.getByRole('button', { name: 'Add Lead' }).click();

  // The list lives on its own tab, not under the form.
  await page.getByRole('tab', { name: /^Leads/ }).click();
  await expect(page.getByText('Playwright Test Parent')).toBeVisible();
  await expect(page.getByText('Playwright Test Kid')).toBeVisible();
});

// Regression test for a data-loss pattern found and fixed repeatedly
// across several review rounds: a form with real typed state that got
// silently discarded on a backdrop click / Escape / Cancel with no
// warning. This is the New Lead form specifically, guarded by a
// beforeunload + explicit "Back to Dashboard" confirm.
test('leaving the page with an unsaved New Lead form prompts to discard', async ({ page }) => {
  await page.getByRole('textbox', { name: 'Contact Name' }).fill('Unsaved Lead Parent');

  page.once('dialog', (dialog) => {
    expect(dialog.message()).toContain('unsaved');
    dialog.dismiss();
  });
  await page.getByRole('button', { name: 'Back to Dashboard' }).click();

  // Dismissing the confirm must keep the form (and its typed value) in place.
  await expect(page.getByRole('textbox', { name: 'Contact Name' })).toHaveValue('Unsaved Lead Parent');
});
