import type { LogLevel } from '../../domain/models';
import type { BackupRunner } from '../contracts';

function wait(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

export function createMockRunner(clock: () => Date = () => new Date()): BackupRunner {
  return {
    async run(project, appendLog) {
      function log(level: LogLevel, text: string) {
        appendLog({ at: clock().toISOString(), level, text });
      }

      const file = project.scriptPath.split(/[\\/]/).at(-1)?.toLowerCase();
      log('INFO', 'Розпочато демонстраційний запуск «' + project.name + '».');
      await wait(420);
      log('INFO', 'Перевіряємо налаштування сценарію.');
      await wait(640);
      if (!file || file === 'demo-missing.ps1') {
        log('WARNING', 'Імітація відсутнього файла скрипта.');
        await wait(480);
        log('ERROR', 'Скрипт не знайдено. Перевірте шлях у проєкті.');
        return { outcome: 'missing', exitCode: null };
      }

      log('INFO', 'Імітуємо підготовку даних до архівування.');
      await wait(700);
      if (file === 'demo-error.ps1') {
        log('WARNING', 'Імітація збою під час запису архіву.');
        await wait(720);
        log('ERROR', 'Демонстраційний запуск завершився з кодом 1.');
        return { outcome: 'error', exitCode: 1 };
      }

      log('INFO', 'Імітуємо перевірку цілісності копії.');
      await wait(800);
      log('SUCCESS', 'Демонстраційний бекап завершено. Код 0.');
      return { outcome: 'success', exitCode: 0 };
    },
  };
}
