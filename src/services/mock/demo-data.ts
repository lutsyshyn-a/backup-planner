import { addDays } from '../../domain/dates';
import { blankProject } from '../../domain/models';
import type { Outcome, Project, RunRecord } from '../../domain/models';
import type { DemoDataSource } from '../contracts';

interface DemoProject {
  id: string;
  name: string;
  provider: Project['provider'];
  color: Project['color'];
  icon: Project['icon'];
  intervalDays: number;
  description: string;
  scenario?: 'error' | 'missing';
}

const examples: DemoProject[] = [
  { id: 'invito', name: 'Invito', provider: 'supabase', color: 'violet', icon: 'envelope', intervalDays: 7, description: 'Запрошення та списки гостей.' },
  { id: 'dayflow', name: 'DayFlow', provider: 'neon', color: 'mint', icon: 'bolt', intervalDays: 5, description: 'Плани та завдання команди.' },
  { id: 'brainbox', name: 'BrainBox', provider: 'neon', color: 'blue', icon: 'brain', intervalDays: 7, description: 'Нотатки та база знань.' },
  { id: 'mira', name: 'MIRA', provider: 'neon', color: 'rose', icon: 'orbit', intervalDays: 4, description: 'Каталог матеріалів.', scenario: 'error' },
  { id: 'prospivano', name: 'Prospivano', provider: 'neon', color: 'amber', icon: 'music', intervalDays: 7, description: 'Музичний каталог.' },
  { id: 'folio', name: 'Folio', provider: 'postgresql', color: 'cyan', icon: 'book', intervalDays: 5, description: 'Бібліотека портфоліо.', scenario: 'missing' },
];

export const demoRoot = 'C:\\BackupPlanner-Demo\\';

export function isDemoDirectory(path: string) {
  return path.replaceAll('/', '\\').toLowerCase().startsWith(demoRoot.toLowerCase());
}

export function createDemoDataSource(clock: () => Date = () => new Date()): DemoDataSource {
  return {
    create() {
      const today = clock();
      const projects: Project[] = examples.map(({ scenario, ...example }) => {
        const root = demoRoot + example.name;
        const file = scenario ? 'demo-' + scenario + '.ps1' : 'backup.ps1';
        return {
          ...blankProject,
          ...example,
          scriptPath: root + '\\' + file,
          workingDirectory: root,
          backupDirectory: root + '\\Backups',
          lastSuccessAt: null,
        };
      });
      const history: RunRecord[] = [];

      function addRun(project: Project, offset: number, hour: number, minute: number, duration: number, outcome: Outcome) {
        const start = addDays(today, offset);
        start.setHours(hour, minute, 0, 0);
        const startedAt = start.toISOString();
        const finishedAt = new Date(start.getTime() + duration * 1000).toISOString();
        const messages = {
          success: 'Демонстраційний бекап завершено.',
          error: 'Імітація помилки запису архіву.',
          missing: 'Демонстраційний скрипт не знайдено.',
        };
        const record: RunRecord = {
          id: project.id + '-' + history.length,
          projectId: project.id,
          projectName: project.name,
          startedAt,
          finishedAt,
          outcome,
          exitCode: outcome === 'missing' ? null : outcome === 'success' ? 0 : 1,
          logs: [
            { at: startedAt, level: 'INFO', text: 'Підготовка демонстраційного запуску «' + project.name + '».' },
            { at: new Date(start.getTime() + 1000).toISOString(), level: outcome === 'missing' ? 'WARNING' : 'INFO', text: 'Перевірка сценарію імітації.' },
            { at: finishedAt, level: outcome === 'success' ? 'SUCCESS' : 'ERROR', text: messages[outcome] },
          ],
        };
        history.push(record);
        if (outcome === 'success' && (!project.lastSuccessAt || finishedAt > project.lastSuccessAt)) {
          project.lastSuccessAt = finishedAt;
        }
      }

      const [invito, dayflow, brainbox, mira, , folio] = projects;
      addRun(invito, -1, 9, 24, 18, 'success');
      addRun(dayflow, -2, 10, 12, 26, 'success');
      addRun(brainbox, -6, 16, 40, 14, 'success');
      addRun(mira, -8, 11, 8, 32, 'success');
      addRun(folio, -9, 14, 15, 3, 'missing');
      addRun(mira, -11, 13, 45, 21, 'error');
      addRun(invito, -12, 9, 7, 20, 'success');
      addRun(dayflow, -15, 10, 28, 23, 'success');
      history.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
      return { projects, history };
    },
  };
}
