import type { ProjectDraft } from './models';

export type ProjectErrors = Partial<Record<keyof ProjectDraft, string>>;

const drivePath = /^[a-z]:[\\/]/i;
const networkPath = /^\\\\[^\\/]+[\\/][^\\/]+/;

function isAbsolutePath(value: string) {
  return (drivePath.test(value) || networkPath.test(value)) && !/[<>"|?*]/.test(value);
}

export function cleanProject(draft: ProjectDraft): ProjectDraft {
  return {
    ...draft,
    name: draft.name.trim(),
    description: draft.description.trim(),
    scriptPath: draft.scriptPath.trim(),
    workingDirectory: draft.workingDirectory.trim(),
    backupDirectory: draft.backupDirectory.trim(),
  };
}

export function validateProject(draft: ProjectDraft, existingNames: string[] = []): ProjectErrors {
  const project = cleanProject(draft);
  const errors: ProjectErrors = {};

  if (!project.name) errors.name = 'Вкажіть назву проєкту.';
  else if (project.name.length > 60) errors.name = 'Використайте до 60 символів.';
  else if (existingNames.some((name) => name.toLocaleLowerCase('uk-UA') === project.name.toLocaleLowerCase('uk-UA'))) {
    errors.name = 'Проєкт із такою назвою вже існує.';
  }

  if (project.description.length > 300) errors.description = 'Використайте до 300 символів.';
  if (!isAbsolutePath(project.scriptPath) || !/\.(ps1|bat|cmd)$/i.test(project.scriptPath)) {
    errors.scriptPath = 'Вкажіть повний шлях до файла .ps1, .bat або .cmd.';
  }
  if (project.workingDirectory && !isAbsolutePath(project.workingDirectory)) {
    errors.workingDirectory = 'Вкажіть повний шлях до робочої директорії.';
  }
  if (project.backupDirectory && !drivePath.test(project.backupDirectory)) {
    errors.backupDirectory = 'Вкажіть повний шлях до папки на локальному диску.';
  } else if (project.backupDirectory && !isAbsolutePath(project.backupDirectory)) {
    errors.backupDirectory = 'Перевірте символи у шляху до папки.';
  }
  if (!Number.isInteger(project.intervalDays) || project.intervalDays < 1 || project.intervalDays > 365) {
    errors.intervalDays = 'Вкажіть ціле число від 1 до 365.';
  }
  return errors;
}
