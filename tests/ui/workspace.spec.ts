import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const screenshot = (page: Page, name: string) => page.screenshot({ path: 'artifacts/qa/' + name + '.png', animations: 'disabled' });
const navigate = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name, exact: true }).click();
const projectTable = (page: Page) => page.getByRole('table', { name: 'Проєкти' });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-26T12:00:00+02:00'));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Огляд резервних копій' })).toBeVisible();
});

test('reviews the four screens, keyboard navigation and system theme', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(projectTable(page).getByRole('row')).toHaveCount(7);
  await screenshot(page, 'dashboard-dark');

  await page.getByRole('button', { name: 'Картки', exact: true }).click();
  await expect(page.getByRole('article')).toHaveCount(6);
  await screenshot(page, 'project-cards');
  await page.getByRole('button', { name: 'Компактний список', exact: true }).click();

  await navigate(page, 'Історія');
  await expect(page.getByRole('heading', { name: 'Історія запусків' })).toBeFocused();
  await expect(page.getByRole('table', { name: 'Запуски' }).getByRole('row')).toHaveCount(9);
  await screenshot(page, 'history');
  await page.getByRole('combobox', { name: 'Період', exact: true }).selectOption('7');
  await expect(page.getByRole('table', { name: 'Запуски' }).getByRole('row')).toHaveCount(4);
  await page.getByRole('combobox', { name: 'Період', exact: true }).selectOption('custom');
  await page.getByLabel('З дати').fill('2026-11-25');
  await page.getByLabel('До дати').fill('2026-11-24');
  await expect(page.getByText('Кінцева дата має бути після початкової або збігатися з нею.')).toBeVisible();
  await page.getByLabel('До дати').fill('2026-11-25');
  await expect(page.getByRole('table', { name: 'Запуски' }).getByRole('row')).toHaveCount(2);

  await navigate(page, 'Календар');
  await expect(page.getByRole('heading', { name: 'Календар бекапів' })).toBeVisible();
  await expect(page.getByText('Прострочені проєкти')).toBeVisible();
  await screenshot(page, 'calendar');
  const today = page.locator('.calendar-day[aria-current="date"]');
  await today.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('[data-day="2026-11-25"]')).toBeFocused();
  await page.getByRole('button', { name: /Invito Виконано/ }).click();
  await expect(page.getByRole('region', { name: 'Консоль логів' })).toContainText('Демонстраційний бекап завершено.');
  await page.getByRole('button', { name: 'Консоль', exact: true }).click();
  await page.getByRole('button', { name: 'Наступний місяць' }).click();
  await expect(page.getByRole('heading', { name: /Грудень 2026/ })).toBeVisible();
  await page.getByRole('button', { name: 'Сьогодні', exact: true }).click();
  await expect(today).toHaveAttribute('aria-pressed', 'true');

  await navigate(page, 'Налаштування');
  await expect(page.getByText('Версія 0.1.0-alpha.1')).toBeVisible();
  await screenshot(page, 'settings');
  await page.getByText('Системна', { exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByText('Світла', { exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('searchbox', { name: 'Пошук проєктів' })).toBeFocused();
  await page.getByRole('heading', { name: 'Огляд резервних копій' }).click();
  await screenshot(page, 'dashboard-light');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'off');
  expect(errors).toEqual([]);
});

test('validates, creates, edits and deletes a project through the desktop UI', async ({ page }) => {
  await page.keyboard.press('Control+n');
  const editor = page.getByRole('dialog', { name: 'Новий проєкт' });
  await expect(editor.getByLabel('Назва проєкту')).toBeFocused();
  await screenshot(page, 'project-editor');
  await editor.getByRole('button', { name: 'Додати проєкт' }).click();
  await expect(editor.getByText('Вкажіть назву проєкту.')).toBeVisible();
  await editor.getByLabel('Назва проєкту').fill('Atlas QA');
  await editor.getByLabel('Опис').fill('Проєкт для перевірки.');
  await editor.getByLabel('Провайдер БД').selectOption('other');
  await editor.getByLabel('Тип бази даних').selectOption('sqlite');
  await editor.getByRole('button', { name: 'Бірюзовий' }).click();
  await editor.getByRole('button', { name: 'Код' }).click();
  await editor.getByLabel('Шлях до скрипта', { exact: true }).fill('D:\\QA\\backup.cmd');
  await editor.getByRole('textbox', { name: /Робоча директорія/ }).fill('D:\\QA');
  await editor.getByRole('textbox', { name: /Папка резервних копій/ }).fill('D:\\QA\\Backups');
  await editor.getByLabel('Інтервал між бекапами').fill('14');
  await editor.getByRole('button', { name: 'Додати проєкт' }).click();
  await expect(editor).not.toBeVisible();
  await expect(projectTable(page).getByRole('row', { name: /Atlas QA/ })).toContainText('Без запусків');

  await page.getByRole('searchbox', { name: 'Пошук проєктів' }).fill('atlas');
  await expect(projectTable(page).getByRole('row')).toHaveCount(2);
  await page.getByRole('button', { name: 'Дії для Atlas QA' }).click();
  await expect(page.getByRole('menuitem', { name: 'Редагувати' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Дії для Atlas QA' })).toBeFocused();
  await page.getByRole('button', { name: 'Дії для Atlas QA' }).click();
  await page.getByRole('menuitem', { name: 'Редагувати' }).click();
  const editing = page.getByRole('dialog', { name: 'Редагувати проєкт' });
  await expect(editing.getByLabel('Інтервал між бекапами')).toHaveValue('14');
  await editing.getByLabel('Назва проєкту').fill('Atlas Local');
  await editing.getByRole('button', { name: 'Зберегти зміни' }).click();
  const row = projectTable(page).getByRole('row', { name: /Atlas Local/ });
  await expect(row).toBeVisible();
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Видалити' }).click();
  await page.getByRole('dialog', { name: /Видалити «Atlas Local»/ }).getByRole('button', { name: 'Видалити проєкт' }).click();
  await expect(page.getByText('Проєкти не знайдено')).toBeVisible();
  await page.getByRole('button', { name: 'Очистити пошук' }).click();
  await expect(projectTable(page).getByRole('row')).toHaveCount(7);

  await page.getByRole('button', { name: 'Відкрити папку · Invito' }).click();
  const folder = page.getByRole('dialog', { name: 'Папка резервних копій' });
  await expect(folder.getByText(/C:\\BackupPlanner-Demo\\Invito\\Backups/)).toBeVisible();
  await folder.getByRole('button', { name: 'Закрити', exact: true }).click();
});

test('streams a single run, drains all six jobs and filters historical logs', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.clock.install({ time: new Date('2026-11-26T12:00:00+02:00') });
  const before = await projectTable(page).getByRole('row', { name: /Invito/ }).locator('time').getAttribute('datetime');
  await page.getByRole('button', { name: 'Запустити · Invito' }).click();
  const progress = page.getByRole('progressbar');
  await expect(progress).toBeVisible();
  expect(await progress.getAttribute('aria-valuenow')).toBeNull();
  const console = page.getByRole('region', { name: 'Консоль логів' });
  await expect(console).toContainText('Перевіряємо налаштування сценарію.');
  await expect(console).toContainText('Демонстраційний бекап завершено. Код 0.');
  await expect(projectTable(page).getByRole('row', { name: /Invito/ }).locator('time')).not.toHaveAttribute('datetime', before ?? '');
  await console.getByRole('button', { name: 'Копіювати всі логи' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('[SUCCESS]');

  await page.getByRole('button', { name: 'Запустити всі бекапи' }).click();
  await expect(page.getByRole('button', { name: 'У черзі · DayFlow' })).toBeDisabled();
  await expect(page.getByText('0 з 6 завершено', { exact: true })).toBeVisible();
  await screenshot(page, 'running-console');
  await navigate(page, 'Історія');
  await expect(page.getByRole('heading', { name: 'Історія запусків' })).toBeVisible();
  await expect(page.getByText('6 з 6 завершено', { exact: true })).toBeVisible({ timeout: 22_000 });
  await page.getByRole('combobox', { name: 'Проєкт', exact: true }).selectOption('mira');
  await page.getByRole('combobox', { name: 'Статус', exact: true }).selectOption('error');
  await page.getByRole('combobox', { name: 'Період', exact: true }).selectOption('7');
  const rows = page.getByRole('table', { name: 'Запуски' }).getByRole('row');
  await expect(rows).toHaveCount(2);
  await expect(rows.last()).toContainText('Помилка');
  await expect(rows.last().getByRole('cell', { name: '1', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Логи · MIRA' }).click();
  await console.getByRole('searchbox', { name: 'Пошук у логах' }).fill('збою');
  await expect(console.locator('.log-line')).toHaveCount(1);
  await expect(console.locator('.log-line')).toContainText('WARNING');
  await console.getByRole('searchbox', { name: 'Пошук у логах' }).clear();
  await expect(console.locator('.log-error')).toBeVisible();
  await page.getByRole('combobox', { name: 'Проєкт', exact: true }).selectOption('folio');
  await page.getByRole('combobox', { name: 'Статус', exact: true }).selectOption('missing');
  await expect(rows.last()).toContainText('Скрипт відсутній');
});

test('handles 30 projects and a narrow window, and persists preferences through data reset', async ({ page }) => {
  await page.evaluate(() => {
    const key = 'backup-planner.workspace.v1';
    const data = JSON.parse(localStorage.getItem(key) ?? '{}');
    for (let index = 7; index <= 30; index++) {
      data.projects.push({ ...data.projects[0], id: 'qa-' + index, name: 'Проєкт ' + index });
    }
    localStorage.setItem(key, JSON.stringify(data));
  });
  await page.reload();
  await page.setViewportSize({ width: 680, height: 520 });
  await expect(projectTable(page).getByRole('row')).toHaveCount(31);
  await expect.poll(() => page.locator('main').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  await screenshot(page, 'dashboard-narrow');
  await page.getByRole('searchbox', { name: 'Пошук проєктів' }).fill('проєкт 30');
  await expect(projectTable(page).getByRole('row')).toHaveCount(2);
  await navigate(page, 'Налаштування');
  await page.getByText('Світла', { exact: true }).click();
  await page.getByRole('switch', { name: 'Анімації' }).click();
  await page.getByRole('switch', { name: 'Компактний режим' }).click();
  await page.getByRole('combobox', { name: 'Результати запусків' }).selectOption('errors');
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'off');
  await expect(page.locator('.app-shell')).toHaveClass(/density-compact/);
  await page.getByRole('button', { name: 'Очистити дані', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Очистити дані', exact: true }).click();
  await navigate(page, 'Головна');
  await expect(page.getByText('Додайте перший проєкт')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Запустити всі бекапи' })).toBeDisabled();
  await page.reload();
  await expect(page.getByText('Додайте перший проєкт')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await navigate(page, 'Історія');
  await expect(page.getByText('Запусків ще не було')).toBeVisible();
  await navigate(page, 'Налаштування');
  await expect(page.getByRole('combobox', { name: 'Результати запусків' })).toHaveValue('errors');
  await page.getByRole('button', { name: 'Відновити набір', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Відновити набір', exact: true }).click();
  await navigate(page, 'Головна');
  await expect(projectTable(page).getByRole('row')).toHaveCount(7);
});
