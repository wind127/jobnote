// Shared by the local dashboard and the reminder digest.
type Deadline = {due_date?:unknown;due_at?:unknown};

export function calendarDay(value:unknown): value is string {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const time=Date.parse(value+'T00:00:00Z');
  return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value;
}

export function deadlineTime(todo:Deadline): number {
  if(typeof todo.due_at==='string'&&todo.due_at)return Date.parse(todo.due_at);
  // A date without a clock time remains actionable until the end of the Beijing day.
  return calendarDay(todo.due_date)?Date.parse(todo.due_date+'T23:59:59.999+08:00'):NaN;
}

export function compareDeadlines(a:Deadline,b:Deadline):number {
  const first=deadlineTime(a),second=deadlineTime(b);
  if(!Number.isFinite(first))return Number.isFinite(second)?1:0;
  return Number.isFinite(second)?first-second:-1;
}
