import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { fakePassword, fixtureProject, folderFixture, mockDesktop } from './ipc-fixture';

const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name }).click();
const projectTable = (page: Page) => page.getByRole('table', { name: 'Проєкти' });
const screenshot = (page: Page, name: string) => page.screenshot({ path: 'artifacts/qa/stage2/' + name + '.png', animations: 'disabled' });

test('starts with an empty workspace and only imports old UI preferences', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('backup-planner.workspace.v1', JSON.stringify({
      projects: [{ name: 'Invito' }], history: [{ result: 'success' }],
      preferences: { theme: 'light', animations: true, compact: false, notifications: 'all', projectView: 'list' },
    }));
  });
  await mockDesktop(page);
  await page.goto('/');
  await expect(page.getByText('Додайте перший проєкт')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByText('Invito')).toHaveCount(0);
  await nav(page, 'Історія');
  await expect(page.getByText('Запусків ще не було')).toBeVisible();
  await nav(page, 'Календар');
  await expect(page.getByRole('heading', { name: 'Календар бекапів' })).toBeFocused();
});

test('autofills a PostgreSQL URL, tests the connection and accepts the directory selection', async ({ page }) => {
  await mockDesktop(page);
  await page.goto('/');
  await expect(page.getByText('Додайте перший проєкт')).toBeVisible();
  await page.keyboard.press('Control+n');
  const dialog = page.getByRole('dialog', { name: 'Новий проєкт' });
  await expect(dialog.getByLabel('Назва проєкту')).toBeFocused();
  await dialog.getByRole('button', { name: 'Додати проєкт' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Вкажіть назву проєкту');
  await dialog.getByLabel('Назва проєкту').fill('Робоча база');
  await dialog.getByLabel('Рядок підключення').fill('postgresql://qa%2Buser:' + encodeURIComponent(fakePassword) + '@ep-demo.example.invalid/db%3Dname?sslmode=require');
  await dialog.getByRole('button', { name: 'Розібрати' }).click();
  await expect(dialog.getByLabel('Сервер (host)')).toHaveValue('ep-demo.example.invalid');
  await expect(dialog.getByRole('textbox', { name: 'База даних', exact: true })).toHaveValue('db=name');
  await expect(dialog.getByLabel('Рядок підключення')).toHaveValue('');
  const password = dialog.getByLabel('Пароль', { exact: true });
  await expect(password).toHaveAttribute('type', 'password');
  await dialog.getByRole('button', { name: 'Показати пароль', exact: true }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await expect(password).toHaveValue(fakePassword);
  await dialog.getByRole('button', { name: 'Приховати пароль', exact: true }).click();
  await expect(password).toHaveAttribute('type', 'password');
  await dialog.getByRole('button', { name: 'Перевірити підключення' }).click();
  await expect(dialog.getByText(/Підключено до PostgreSQL 18.7/)).toBeVisible();
  await expect(dialog.getByLabel('Пароль', { exact: true })).toHaveValue('');
  await dialog.getByRole('button', { name: 'Вибрати · папка резервних копій' }).click();
  await expect(dialog.getByLabel('Папка резервних копій', { exact: true })).toHaveValue(folderFixture);
  await dialog.getByRole('button', { name: 'Перевірити папку' }).click();
  await expect(dialog.getByText(/Запис доступний/)).toBeVisible();
  await screenshot(page, 'editor');
  await dialog.getByRole('button', { name: 'Додати проєкт' }).click();
  await expect(dialog).not.toBeVisible();
  await expect(projectTable(page).getByRole('row', { name: /Робоча база/ })).toContainText('Без запусків');
  await page.getByRole('button', { name: 'Дії для Робоча база' }).click();
  await page.getByRole('menuitem', { name: 'Редагувати' }).click();
  const editing = page.getByRole('dialog', { name: 'Редагувати проєкт' });
  await expect(editing.getByLabel('Пароль', { exact: true })).toHaveValue('');
  await editing.getByLabel('Назва проєкту').fill('База QA');
  await editing.getByRole('button', { name: 'Зберегти зміни' }).click();
  await expect(projectTable(page)).toContainText('База QA');
  await page.getByRole('button', { name: 'Дії для База QA' }).click();
  await page.getByRole('menuitem', { name: 'Видалити' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Видалити проєкт' }).click();
  await expect(page.getByText('Додайте перший проєкт')).toBeVisible();
  expect(await page.evaluate((secret) => JSON.stringify(sessionStorage).includes(secret), fakePassword)).toBe(false);
});

test('shows password, sequential batch status, logs and archive details', async ({ page }) => {
  const { completeBackup } = await mockDesktop(page, [fixtureProject('Тест A'), fixtureProject('Тест Б')]);
  await page.goto('/');
  await page.getByRole('button', { name: 'Запустити всі бекапи' }).click();
  const prompt = page.getByRole('dialog', { name: 'Пароль PostgreSQL' });
  await expect(prompt).toContainText('Тест A');
  await prompt.getByRole('button', { name: 'Пропустити' }).click();
  await expect(prompt).toContainText('Тест Б');
  await prompt.getByLabel('Пароль', { exact: true }).fill(fakePassword);
  await prompt.getByRole('button', { name: 'Показати пароль', exact: true }).click();
  await expect(prompt.getByLabel('Пароль', { exact: true })).toHaveAttribute('type', 'text');
  await prompt.getByRole('button', { name: 'Продовжити' }).click();
  const progress = page.getByRole('progressbar', { name: 'Виконання резервного копіювання', exact: true });
  await expect(progress).toBeVisible();
  expect(await progress.getAttribute('aria-valuenow')).toBeNull();
  await completeBackup();
  await expect(progress).toHaveCount(0);
  await expect(page.getByText('2 з 2 завершено', { exact: true })).toBeVisible();
  const console = page.getByRole('region', { name: 'Консоль логів' });
  await expect(console).toContainText('Архів створено та перевірено.');
  await expect(console).toContainText('test_fixture.dump');
  await console.getByRole('searchbox').fill('створено');
  await expect(console.locator('.log-line')).toHaveCount(1);
  await nav(page, 'Історія');
  await page.getByRole('button', { name: 'Деталі · Тест Б' }).click();
  await expect(page.getByRole('dialog')).toContainText('Повне читання архіву');
  await expect(page.getByRole('dialog')).toContainText('18.7 / 18.7');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Консоль', exact: true }).click();
  await screenshot(page, 'history');
  await nav(page, 'Головна');
  await page.getByRole('button', { name: 'Запустити всі бекапи' }).click();
  await prompt.getByRole('button', { name: 'Зупинити чергу' }).click();
  await expect(page.getByText(/1 скасовано · 1 пропущено/)).toBeVisible();
});

test('keeps a 30-project layout and validates utility and theme controls', async ({ page }) => {
  await mockDesktop(page, Array.from({ length: 30 }, (_, index) => fixtureProject('База ' + (index + 1))));
  await page.setViewportSize({ width: 680, height: 520 });
  await page.goto('/');
  await expect(projectTable(page).getByRole('row')).toHaveCount(31);
  await expect.poll(() => page.locator('main').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  await page.getByRole('searchbox', { name: 'Пошук проєктів' }).fill('База 30');
  await expect(projectTable(page).getByRole('row')).toHaveCount(2);
  await screenshot(page, 'narrow');
  await page.setViewportSize({ width: 1200, height: 800 });
  await nav(page, 'Налаштування');
  await expect(page.getByText(/pg_dump 18.7/)).toBeVisible();
  await page.getByRole('button', { name: 'Перевірити утиліти' }).click();
  await expect(page.getByText('Усі три утиліти відповідають.')).toBeVisible();
  await page.getByLabel('Основна папка резервних копій', { exact: true }).fill('D:\\Нова');
  await page.getByRole('button', { name: 'Перевірити папку' }).click();
  await page.getByRole('button', { name: 'Створити папку' }).click();
  await expect(page.getByText(/Запис доступний/)).toBeVisible();
  await page.getByRole('button', { name: 'Зберегти параметри' }).click();
  await page.getByText('Світла', { exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'off');
  await screenshot(page, 'settings');
});
