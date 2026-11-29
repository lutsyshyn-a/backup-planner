const dateTime = new Intl.DateTimeFormat('uk-UA', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});
const fullDate = new Intl.DateTimeFormat('uk-UA', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
});
const dayLabel = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long' });
const monthLabel = new Intl.DateTimeFormat('uk-UA', { month: 'long', year: 'numeric' });
const logTime = new Intl.DateTimeFormat('uk-UA', {
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

export function capitalize(value: string) {
  return value.charAt(0).toLocaleUpperCase('uk-UA') + value.slice(1);
}

export function dateKey(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return formatYear(date.getFullYear()) + '-' + month + '-' + day;
}

function formatYear(year: number) {
  return String(year).padStart(4, '0');
}

export function addDays(date: Date, days: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12);
}

function dayNumber(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

export function daysBetween(from: Date, to: Date) {
  return dayNumber(to) - dayNumber(from);
}

export function formatDateTime(date: string) {
  return dateTime.format(new Date(date));
}

export function formatFullDate(date: Date) {
  return capitalize(fullDate.format(date));
}

export function formatDay(date: Date) {
  return dayLabel.format(date);
}

export function formatMonth(date: Date) {
  return capitalize(monthLabel.format(date));
}

export function formatLogTime(date: string) {
  return logTime.format(new Date(date));
}

export function formatDuration(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const time = [minutes, seconds % 60].map((part) => String(part).padStart(2, '0')).join(':');
  return hours ? hours + ':' + time : time;
}

const sizeNumber = new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 1 });
export function formatBytes(bytes: number) {
  const units = ['Б', 'КіБ', 'МіБ', 'ГіБ', 'ТіБ'];
  const index = bytes > 0 ? Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024))) : 0;
  return sizeNumber.format(bytes / 1024 ** index) + ' ' + units[index];
}
