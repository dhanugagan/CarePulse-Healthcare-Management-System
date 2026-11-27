import { expect, test } from '@playwright/test';

test.describe('CarePulse End-to-End Clinical Workflows & Security Guards', () => {
  test('renders landing page, Firebase authentication gates, and booking directory', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByText('CarePulse')).toBeVisible();
    await expect(page.getByText('CarePulse Medical Specialists')).toBeVisible();

    await page.getByRole('button', { name: 'Register as Patient' }).click();
    await expect(page.getByText('Step 01 · Firebase Account Verification')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();

    await page.getByRole('button', { name: 'Book Visit' }).click();
    await expect(page.getByText('Book Doctor Appointment')).toBeVisible();
    await expect(page.getByText('Patient profile required to confirm booking')).toBeVisible();
  });

  test('negative test: blocks unauthorized patient dashboard and admin console access', async ({
    page,
  }) => {
    await page.goto('/dashboard');
    await expect(page.getByText('Patient Portal Sign In Required')).toBeVisible();

    await page.goto('/admin');
    await expect(page.getByText('Administrator Authentication Required')).toBeVisible();
  });

  test('health endpoint confirms Firebase Auth and Cloud Firestore connectivity', async ({
    request,
  }) => {
    const res = await request.get('/api/health');
    expect(res.ok()).toBe(true);
    const data = await res.json();
    expect(data.status).toBe('ok');
    expect(data.integrations.firebase.authConfigured).toBe(true);
    expect(data.integrations.firebase.firestoreConnected).toBe(true);
  });

  test('responsive mobile navigation opens drawer cleanly', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    await expect(page.getByRole('button', { name: 'Admin Console' })).toBeVisible();
  });
});
