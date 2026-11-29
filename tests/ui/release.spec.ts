import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { fixtureProject, mockDesktop } from './ipc-fixture';

const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name }).click();
async function capture(page: Page, name: string) {
  if (process.env.BACKUP_PLANNER_SCREENSHOTS === '1') {
    await page.screenshot({ path: 'docs/screenshots/' + name + '.png', animations: 'disabled' });
  }
}

test('previews configuration before applying it and captures release screens', async ({ page }) => {
  await mockDesktop(page, [fixtureProject('Каталог'), fixtureProject('Бібліотека'), fixtureProject('Студія')]);
  await page.goto('/');
  await expect(page.getByText('Бібліотека', { exact: true })).toBeVisible();
  await capture(page, 'dashboard-dark');

  await page.keyboard.press('Control+n');
  await expect(page.getByRole('dialog', { name: 'Новий проєкт' })).toBeVisible();
  await capture(page, 'project-editor');
  await page.keyboard.press('Escape');

  await nav(page, 'Календар');
  await expect(page.getByRole('heading', { name: 'Календар бекапів' })).toBeVisible();
  await capture(page, 'calendar');
  await nav(page, 'Налаштування');
  await page.getByRole('heading', { name: 'Оновлення застосунку' }).scrollIntoViewIfNeeded();
  await capture(page, 'settings');
  await page.getByRole('button', { name: 'Експорт', exact: true }).click();
  await expect(page.getByText('Конфігурацію експортовано.')).toBeVisible();
  await page.getByRole('button', { name: 'Імпорт', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Імпорт конфігурації' });
  await expect(modal).toContainText('Буде пропущено');
  await expect(modal).toContainText('Папка недоступна');
  await modal.getByRole('button', { name: 'Підтвердити імпорт' }).click();
  await expect(page.getByText('Додано проєктів · 1')).toBeVisible();
  await page.getByText('Світла', { exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await nav(page, 'Головна');
  await expect(page.getByText('Майстерня', { exact: true })).toBeVisible();
  await capture(page, 'dashboard-light');
});

test('shows the update choice and lets the user defer it', async ({ page }) => {
  await mockDesktop(page, [fixtureProject('Каталог')], true);
  await page.goto('/');
  const dialog = page.getByRole('dialog', { name: 'Backup Planner 0.1.1' });
  await expect(dialog).toContainText('Покращення стабільності');
  await capture(page, 'update');
  await dialog.getByRole('button', { name: 'Пізніше' }).click();
  await expect(dialog).not.toBeVisible();
  await nav(page, 'Налаштування');
  await expect(page.getByText('Доступна версія 0.1.1')).toBeVisible();
  await page.getByRole('button', { name: 'Деталі релізу 0.1.1' }).click();
  await expect(dialog).toBeVisible();
});
