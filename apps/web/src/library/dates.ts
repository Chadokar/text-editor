export const dayLabel = (value: string) =>
  new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
export function dayGroup(value: string) {
  const date = new Date(value);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (date >= today) return 'Today';
  today.setDate(today.getDate() - 1);
  if (date >= today) return 'Yesterday';
  today.setDate(today.getDate() - 6);
  return date >= today ? 'Previous 7 days' : 'Older';
}
export function historyDay(value: string) {
  const group = dayGroup(value);
  return group === 'Today' || group === 'Yesterday' ? group : dayLabel(value);
}
export const clockTime = (value: string) =>
  new Date(value).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
export function relativeTime(value: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60_000));
  const group = dayGroup(value);
  if (group === 'Yesterday') return group;
  if (group !== 'Today') return dayLabel(value);
  if (minutes === 0) return 'Just now';
  return minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)} hr ago`;
}
