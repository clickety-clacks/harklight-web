import type { Locator, Page } from '@playwright/test';
/** Locate an opener by visible title while its accessible name includes status. */
export function messageRow(scope: Page | Locator, title: string): Locator {
  const page = 'page' in scope ? scope.page() : scope;
  return scope.getByTestId('row').filter({ has: page.getByText(title, { exact: true }).and(page.locator('.t')) });
}
