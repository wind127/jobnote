import { DatabaseSync } from 'node:sqlite';
import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { AppError, type MailPage, type Submission, STAGES, SELECTABLE_STAGES, STATUSES, CLASSIFICATIONS, STAGE_LABELS, progressStatusLabel, type UpdateInput } from './types.js';
import { parseManualProgress, type ManualProgressRow } from './manual-import.js';
import { calendarDay, compareDeadlines } from './public/deadlines.js';

type Row = Record<string, unknown>;
const nowIso = () => new Date().toISOString();
const clean = (value: unknown, max = 250) => typeof value === 'string' ? value.trim().slice(0, max) : '';
function iso(value:unknown): string|null {
  if(typeof value!=='string')return null;
  // Check the input date before converting an offset timestamp to UTC. Date.parse
  // otherwise silently normalizes e.g. February 30 into the following month.
  const day=/^(\d{4}-\d{2}-\d{2})(?=$|[Tt\s])/.exec(value.trim())?.[1];
  if(day&&!calendarDay(day))return null;
  const time=Date.parse(value);
  return Number.isFinite(time)?new Date(time).toISOString():null;
}
const keyOf = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const asRows = (rows: unknown[]) => rows as Row[];
// A review is one unresolved application/stage, while every email remains an event.
// Missing roles are deliberately kept separate: one company may have many applications.
function reviewIdentity(row: Row): string | null {
  const company=clean(row.company,150), position=clean(row.position,150);
  if (!company) return null;
  if (position) return JSON.stringify(['role',keyOf(company),keyOf(position),String(row.stage),keyOf(clean(row.application_ref,100)),keyOf(clean(row.round,80))]);
  // Without a role, the same dated action is one unresolved step even when a
  // reminder uses different subject or evidence wording.
  if (!['assessment','written_test','ai_interview','interview','interview_1','interview_2','interview_3'].includes(String(row.stage))) return null;
  let due='',title='';
  try { const todo=JSON.parse(String(row.todo_json??'null')); due=clean(todo?.due_at,40)||clean(todo?.due_date,10); title=keyOf(clean(todo?.title,250)); } catch { /* Keep the source separate if the stored task is malformed. */ return null; }
  if (title&&due) return JSON.stringify(['task',keyOf(company),String(row.stage),keyOf(clean(row.application_ref,100)),keyOf(clean(row.round,80)),title,keyOf(due)]);
  const evidence=keyOf(clean(row.evidence,600));
  if (evidence.length<6) return null;
  return JSON.stringify(['notice',keyOf(company),String(row.stage),String(row.status),keyOf(clean(row.application_ref,100)),keyOf(clean(row.round,80)),keyOf(clean(row.subject,250)),keyOf(clean(row.sender,250)),evidence,due]);
}

function groupReviews(rows: Row[]): Row[][] {
  const ordered=rows.slice().sort((a,b)=>String(a.occurred_at).localeCompare(String(b.occurred_at))||Number(a.uid)-Number(b.uid)||Number(a.ordinal)-Number(b.ordinal));
  const groups=new Map<string,Row[][]>();
  for (const row of ordered) {
    const identity=reviewIdentity(row),key=identity??String(row.id);
    const buckets=groups.get(key)??[];
    const current=buckets.at(-1);
    const maxGap=identity?.startsWith('["notice"')?48*3_600_000:30*86_400_000;
    const gap=current?Date.parse(String(row.occurred_at))-Date.parse(String(current.at(-1)!.occurred_at)):Infinity;
    if (current&&gap<=maxGap) current.push(row);
    else buckets.push([row]);
    groups.set(key,buckets);
  }
  return [...groups.values()].flat();
}

export class Store {
  readonly db: DatabaseSync;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.db = new DatabaseSync(join(dataDir, 'jobnote.db'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS scan_state (id INTEGER PRIMARY KEY CHECK(id=1), uid_validity INTEGER, last_uid INTEGER NOT NULL DEFAULT 0, first_since TEXT NOT NULL, last_success_at TEXT);
      CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, slot INTEGER NOT NULL, status TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT, upper_uid INTEGER);
      CREATE TABLE IF NOT EXISTS batches (id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id), uid_validity INTEGER NOT NULL, upper_uid INTEGER NOT NULL, page_end INTEGER NOT NULL, is_retry INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS batch_messages (batch_id TEXT NOT NULL REFERENCES batches(id), source_key TEXT NOT NULL, uid INTEGER NOT NULL, message_id TEXT, subject TEXT NOT NULL, sender TEXT NOT NULL, received_at TEXT NOT NULL, body TEXT, content_hash TEXT, error TEXT, PRIMARY KEY(batch_id,source_key));
      CREATE TABLE IF NOT EXISTS failures (source_key TEXT PRIMARY KEY, uid INTEGER NOT NULL, subject TEXT, error TEXT NOT NULL, status TEXT NOT NULL, skip_reason TEXT, first_seen_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS mail_sources (source_key TEXT PRIMARY KEY, uid INTEGER NOT NULL, message_id TEXT, subject TEXT NOT NULL, sender TEXT NOT NULL, received_at TEXT NOT NULL, content_hash TEXT, classification TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS mail_identity ON mail_sources(message_id,content_hash);
      CREATE TABLE IF NOT EXISTS applications (id TEXT PRIMARY KEY, company TEXT NOT NULL, position TEXT NOT NULL, application_ref TEXT, stage TEXT NOT NULL, status TEXT NOT NULL, last_event_at TEXT NOT NULL, manual_stage INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, source_key TEXT NOT NULL REFERENCES mail_sources(source_key), ordinal INTEGER NOT NULL, application_id TEXT REFERENCES applications(id), stage TEXT NOT NULL, status TEXT NOT NULL, round TEXT, occurred_at TEXT NOT NULL, evidence TEXT NOT NULL, needs_review INTEGER NOT NULL DEFAULT 0, UNIQUE(source_key,ordinal));
      CREATE TABLE IF NOT EXISTS todos (id TEXT PRIMARY KEY, application_id TEXT REFERENCES applications(id), event_id TEXT NOT NULL REFERENCES events(id), match_key TEXT NOT NULL, title TEXT NOT NULL, due_at TEXT, due_date TEXT, time_text TEXT, status TEXT NOT NULL DEFAULT 'open', manual_status INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1, UNIQUE(application_id,match_key));
      CREATE TABLE IF NOT EXISTS digest_runs (slot INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, generated_at TEXT NOT NULL, event_cursor INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS review_items (id TEXT PRIMARY KEY, source_key TEXT NOT NULL, ordinal INTEGER NOT NULL, reason TEXT NOT NULL, company TEXT, position TEXT, stage TEXT, status TEXT, evidence TEXT NOT NULL, todo_json TEXT, created_at TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'open');
      CREATE TABLE IF NOT EXISTS manual_updates (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL UNIQUE, application_id TEXT NOT NULL REFERENCES applications(id), stage TEXT NOT NULL, status TEXT NOT NULL, note TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS manual_review_items (id TEXT PRIMARY KEY, source_key TEXT NOT NULL UNIQUE, company TEXT NOT NULL, position TEXT NOT NULL, stage TEXT, status TEXT, note TEXT NOT NULL, source_text TEXT NOT NULL, reason TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ai_decisions (id TEXT PRIMARY KEY, kind TEXT NOT NULL, item_id TEXT NOT NULL, decision TEXT NOT NULL, reason TEXT NOT NULL, evidence_quote TEXT NOT NULL, output_json TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(kind,item_id));
    `);
    for (const [table, column, definition] of [
      ['batches', 'is_retry', 'INTEGER NOT NULL DEFAULT 0'],
      ['review_items', 'todo_json', 'TEXT'],
      ['review_items', 'application_ref', 'TEXT'],
      ['review_items', 'resolved_by', 'TEXT'],
    ]) {
      const columns = this.db.prepare(`PRAGMA table_info(${table})`).all() as Row[];
      if (!columns.some(item => item.name === column)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
    if (!this.db.prepare('SELECT id FROM scan_state WHERE id=1').get()) {
      const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
      this.db.prepare('INSERT INTO scan_state (id,first_since) VALUES (1,?)').run(since);
    }
  }

  close(): void { this.db.close(); }

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  setting(key: string): string | null {
    return (this.db.prepare('SELECT value FROM settings WHERE key=?').get(key) as Row | undefined)?.value as string ?? null;
  }

  setSetting(key: string, value: string): void {
    this.db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,value);
  }

  bumpVersion(): void { this.setSetting('version', String(Number(this.setting('version') ?? '0') + 1)); }

  scanState(): Row { return this.db.prepare('SELECT * FROM scan_state WHERE id=1').get() as Row; }

  beginRun(at = new Date()): Row {
    return this.transaction(() => {
      const active = this.db.prepare("SELECT * FROM runs WHERE status='active' LIMIT 1").get() as Row | undefined;
      if (active) return active;
      let anchor = this.setting('anchor_at');
      if (!anchor) { anchor = at.toISOString(); this.setSetting('anchor_at', anchor); }
      const slot = Math.max(0, Math.floor((at.getTime() - Date.parse(anchor)) / 14_400_000));
      const run = { id: randomUUID(), slot, status: 'active', started_at: at.toISOString(), upper_uid: null };
      this.db.prepare('INSERT INTO runs(id,slot,status,started_at) VALUES(?,?,?,?)').run(run.id,run.slot,run.status,run.started_at);
      return run;
    });
  }

  activeRun(): Row {
    const run = this.db.prepare("SELECT * FROM runs WHERE status='active' LIMIT 1").get() as Row | undefined;
    if (!run) throw new AppError('NO_ACTIVE_RUN', '先执行 begin 开始本轮任务。');
    return run;
  }

  activeBatch(runId: string): Row | null {
    return this.db.prepare("SELECT * FROM batches WHERE run_id=? AND status='open' LIMIT 1").get(runId) as Row | undefined ?? null;
  }

  sourceKey(uidValidity: number, uid: number): string {
    const account = process.env.EXMAIL_ACCOUNT;
    if (!account) throw new AppError('MAIL_CONFIG', '需要在本地设置 EXMAIL_ACCOUNT。');
    const mailbox = createHash('sha256').update(account.trim().toLowerCase()).digest('hex').slice(0,16);
    return `${mailbox}:INBOX:${uidValidity}:${uid}`;
  }

  savePage(runId: string, page: MailPage, isRetry = false): Row | null {
    const result = this.transaction((): Row | null | 'RESET' => {
      const run = this.activeRun();
      if (run.id !== runId) throw new AppError('RUN_MISMATCH', '本轮编号已经失效。');
      if (this.activeBatch(runId)) throw new AppError('BATCH_OPEN', '先处理当前批次。');
      const scan = this.scanState();
      if (scan.uid_validity !== null && Number(scan.uid_validity) !== page.uidValidity) {
        this.db.prepare('UPDATE scan_state SET uid_validity=?,last_uid=0,last_success_at=NULL WHERE id=1').run(page.uidValidity);
        this.db.prepare('UPDATE runs SET upper_uid=NULL WHERE id=?').run(runId);
        this.db.prepare("UPDATE failures SET status='stale',updated_at=? WHERE status IN ('pending','skipped')").run(nowIso());
        return 'RESET';
      }
      if (scan.uid_validity === null) this.db.prepare('UPDATE scan_state SET uid_validity=? WHERE id=1').run(page.uidValidity);
      if (run.upper_uid === null && !isRetry) this.db.prepare('UPDATE runs SET upper_uid=? WHERE id=?').run(page.upperUid,runId);
      if (page.items.length === 0) {
        if (!isRetry) this.db.prepare('UPDATE scan_state SET last_uid=?,last_success_at=? WHERE id=1').run(page.upperUid,nowIso());
        this.bumpVersion();
        return null;
      }
      const id = randomUUID();
      this.db.prepare('INSERT INTO batches(id,run_id,uid_validity,upper_uid,page_end,is_retry,status,created_at) VALUES(?,?,?,?,?,?,?,?)').run(id,runId,page.uidValidity,page.upperUid,page.pageEnd,isRetry?1:0,'open',nowIso());
      for (const item of page.items) {
        const source = this.sourceKey(page.uidValidity,item.uid);
        this.db.prepare('INSERT INTO batch_messages(batch_id,source_key,uid,message_id,subject,sender,received_at,body,content_hash,error) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,source,item.uid,item.messageId,item.subject,item.sender,item.receivedAt,item.text,item.contentHash,item.error);
        if (item.error) this.db.prepare(`INSERT INTO failures(source_key,uid,subject,error,status,first_seen_at,updated_at) VALUES(?,?,?,?,?,?,?)
          ON CONFLICT(source_key) DO UPDATE SET error=excluded.error,status=CASE WHEN failures.status='skipped' THEN 'skipped' ELSE 'pending' END,updated_at=excluded.updated_at`).run(source,item.uid,item.subject,item.error,'pending',nowIso(),nowIso());
      }
      this.bumpVersion();
      return this.db.prepare('SELECT * FROM batches WHERE id=?').get(id) as Row;
    });
    if (result === 'RESET') throw new AppError('UIDVALIDITY_CHANGED', '邮箱 UIDVALIDITY 已变化，已重置本地读取位置；请重新执行 batch。');
    return result;
  }

  batchView(batchId: string): object {
    const batch = this.db.prepare('SELECT * FROM batches WHERE id=?').get(batchId) as Row | undefined;
    if (!batch) throw new AppError('BATCH_NOT_FOUND','未找到批次。');
    const messages = asRows(this.db.prepare(`SELECT m.*,f.status AS failure_status FROM batch_messages m LEFT JOIN failures f ON f.source_key=m.source_key WHERE m.batch_id=? ORDER BY m.uid`).all(batchId));
    return { schema_version: '1', run_id: batch.run_id, batch_id: batch.id, page_end: batch.page_end, messages: messages.map(({source_key,subject,sender,received_at,body,error,failure_status}) => ({ source_key,subject,sender,received_at,body,error,failure_status })) };
  }

  oversizedFailures(batchId: string): Row[] {
    return asRows(this.db.prepare("SELECT source_key,uid FROM batch_messages WHERE batch_id=? AND error='邮件超过 2 MiB 读取上限'").all(batchId));
  }

  repairOpenBatchMessage(batchId: string, uidValidity: number, item: MailPage['items'][number]): void {
    if(item.error || !item.text || !item.contentHash)throw new AppError('REPAIR_FAILED','该邮件仍无可用正文。');
    this.transaction(()=>{
      const batch=this.db.prepare("SELECT run_id,uid_validity FROM batches WHERE id=? AND status='open'").get(batchId) as Row|undefined;
      if(!batch || Number(batch.uid_validity)!==uidValidity || this.activeRun().id!==batch.run_id)throw new AppError('BATCH_MISMATCH','待修复批次已失效。');
      const sourceKey=this.sourceKey(uidValidity,item.uid);
      const changed=this.db.prepare("UPDATE batch_messages SET message_id=?,subject=?,sender=?,received_at=?,body=?,content_hash=?,error=NULL WHERE batch_id=? AND source_key=? AND error='邮件超过 2 MiB 读取上限'").run(item.messageId,item.subject,item.sender,item.receivedAt,item.text,item.contentHash,batchId,sourceKey);
      if(!changed.changes)throw new AppError('REPAIR_FAILED','待修复邮件已变化。');
      this.db.prepare("UPDATE failures SET status='resolved',updated_at=? WHERE source_key=?").run(nowIso(),sourceKey);
      this.bumpVersion();
    });
  }

  skipFailure(sourceKey: string, reason: string): void {
    if (!clean(reason,500)) throw new AppError('REASON_REQUIRED','请输入跳过原因。');
    const result = this.db.prepare("UPDATE failures SET status='skipped',skip_reason=?,updated_at=? WHERE source_key=? AND status IN ('pending','retry_requested')").run(clean(reason,500),nowIso(),sourceKey);
    if (!result.changes) throw new AppError('FAILURE_NOT_FOUND','未找到待处理的单封失败邮件。');
    this.bumpVersion();
  }

  requestRetry(sourceKey: string): void {
    const result=this.db.prepare("UPDATE failures SET status='retry_requested',updated_at=? WHERE source_key=? AND status IN ('pending','skipped')").run(nowIso(),sourceKey);
    if(!result.changes)throw new AppError('FAILURE_NOT_FOUND','未找到可重试的失败邮件。');
    this.bumpVersion();
  }

  requestedRetry(): Row | null {
    return this.db.prepare("SELECT * FROM failures WHERE status='retry_requested' ORDER BY updated_at LIMIT 1").get() as Row | undefined ?? null;
  }

  retryMissing(sourceKey: string): void {
    this.db.prepare("UPDATE failures SET status='pending',error='原邮件已不在收件箱中',updated_at=? WHERE source_key=?").run(nowIso(),sourceKey);
    this.bumpVersion();
  }

  private validateUpdate(input: UpdateInput, body: string): void {
    if (!input || typeof input !== 'object' || !STAGES.includes(input.stage) || !STATUSES.includes(input.status)) throw new AppError('BAD_UPDATE','进展阶段或状态无效。');
    if (input.stage === 'interview' && !input.needs_review) throw new AppError('REVIEW_REQUIRED','未注明面试轮次时，请将进展标为待核对。');
    if (!clean(input.evidence,600) || !body.includes(input.evidence)) throw new AppError('BAD_EVIDENCE','证据原文不在本封邮件正文中。');
    if (input.company && input.company.length > 150 || input.position && input.position.length > 150) throw new AppError('BAD_UPDATE','公司或岗位名称过长。');
    if (input.occurred_at && !iso(input.occurred_at)) throw new AppError('BAD_TIME','事件时间无效。');
    if (input.todo) {
      if (!clean(input.todo.title,250)) throw new AppError('BAD_TODO','待办标题为空。');
      if (input.todo.due_at && !iso(input.todo.due_at)) throw new AppError('BAD_TIME','截止时间无效。');
      if (input.todo.due_date && !calendarDay(input.todo.due_date)) throw new AppError('BAD_TIME','截止日期无效。');
    }
  }

  submit(payload: Submission): object {
    if (payload?.schema_version !== '1' || !Array.isArray(payload.messages)) throw new AppError('BAD_SCHEMA','整理结果格式不正确。');
    return this.transaction(() => {
      const batch = this.db.prepare("SELECT * FROM batches WHERE id=? AND status='open'").get(payload.batch_id) as Row | undefined;
      if (!batch || batch.run_id !== payload.run_id) throw new AppError('BATCH_MISMATCH','批次不存在或已提交。');
      if (this.activeRun().id !== payload.run_id) throw new AppError('RUN_MISMATCH','本轮任务已结束。');
      const expected = asRows(this.db.prepare('SELECT * FROM batch_messages WHERE batch_id=? ORDER BY uid').all(payload.batch_id));
      const byKey = new Map(expected.map(row => [String(row.source_key),row]));
      if (payload.messages.length !== expected.length || new Set(payload.messages.map(m=>m.source_key)).size !== expected.length || payload.messages.some(m=>!byKey.has(m.source_key))) throw new AppError('INCOMPLETE_BATCH','整理结果必须与本地邮件清单逐封对应。');
      for (const msg of payload.messages) {
        if (!CLASSIFICATIONS.includes(msg.classification) || !Array.isArray(msg.updates) || msg.updates.length > 50) throw new AppError('BAD_MESSAGE','邮件分类或进展数量无效。');
        const local = byKey.get(msg.source_key)!;
        const failure = this.db.prepare('SELECT status FROM failures WHERE source_key=?').get(msg.source_key) as Row | undefined;
        if (local.error) {
          if (failure?.status !== 'skipped' || msg.classification !== 'skipped' || msg.updates.length) throw new AppError('MAIL_UNRESOLVED','失败邮件仅能在用户明确跳过后继续。');
        } else {
          if (msg.classification === 'skipped') throw new AppError('SKIP_FORBIDDEN','模型不能自行跳过邮件。');
          if (msg.classification !== 'recruitment' && msg.updates.length) throw new AppError('BAD_MESSAGE','非招聘邮件不能产生进展。');
          if (msg.classification === 'recruitment' && !msg.updates.length) throw new AppError('BAD_MESSAGE','招聘邮件至少需要一条进展；不确定时使用待核对。');
          for (const update of msg.updates) this.validateUpdate(update,String(local.body ?? ''));
        }
      }
      let applied = 0, reviews = 0, reused = 0;
      const ordered = [...payload.messages].sort((left,right)=>{
        const first=byKey.get(left.source_key)!, second=byKey.get(right.source_key)!;
        return Date.parse(String(first.received_at))-Date.parse(String(second.received_at)) || Number(first.uid)-Number(second.uid);
      });
      const applications=asRows(this.db.prepare('SELECT * FROM applications').all());
      for (const msg of ordered) {
        const local = byKey.get(msg.source_key)!;
        if (msg.classification === 'skipped') continue;
        const exists = this.db.prepare('SELECT source_key FROM mail_sources WHERE source_key=?').get(msg.source_key);
        if (exists) continue;
        const mailbox=msg.source_key.split(':')[0]+':INBOX:';
        const duplicate=local.message_id && local.content_hash && this.db.prepare(
          'SELECT 1 FROM mail_sources WHERE message_id=? AND content_hash=? AND sender=? AND subject=? AND classification=? AND source_key LIKE ? LIMIT 1'
        ).get(String(local.message_id),String(local.content_hash),String(local.sender),String(local.subject),msg.classification,mailbox+'%');
        this.db.prepare('INSERT INTO mail_sources(source_key,uid,message_id,subject,sender,received_at,content_hash,classification,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(String(local.source_key),Number(local.uid),local.message_id as string|null,String(local.subject),String(local.sender),String(local.received_at),local.content_hash as string|null,msg.classification,nowIso());
        if (duplicate) { reused++; continue; }
        for (const [ordinal,update] of msg.updates.entries()) {
          const company=clean(update.company,150), position=clean(update.position,150), appRef=clean(update.application_ref,100) || null;
          let app: Row | undefined;
          let needsReview=msg.classification==='uncertain' || !!update.needs_review || update.stage==='interview' || !company || !position;
          if (company && position) {
            const candidates=applications.filter(row=>keyOf(String(row.company))===keyOf(company)&&keyOf(String(row.position))===keyOf(position));
            const matching=appRef ? candidates.filter(row=>row.application_ref === appRef) : candidates;
            app=matching.length===1 ? matching[0] : undefined;
            if (matching.length>1 || (!app && appRef && candidates.some(row=>!row.application_ref))) needsReview=true;
            if (!app && !needsReview) {
              const id=randomUUID();
              this.db.prepare('INSERT INTO applications(id,company,position,application_ref,stage,status,last_event_at) VALUES(?,?,?,?,?,?,?)').run(id,company,position,appRef,update.stage,update.status,iso(update.occurred_at) ?? String(local.received_at));
              app=this.db.prepare('SELECT * FROM applications WHERE id=?').get(id) as Row;
              applications.push(app);
            }
          }
          const eventId=randomUUID();
          this.db.prepare('INSERT INTO events(id,source_key,ordinal,application_id,stage,status,round,occurred_at,evidence,needs_review) VALUES(?,?,?,?,?,?,?,?,?,?)').run(eventId,msg.source_key,ordinal,app ? String(app.id) : null,update.stage,update.status,clean(update.round,80)||null,iso(update.occurred_at)??String(local.received_at),clean(update.evidence,600),needsReview?1:0);
          if (needsReview) {
            this.db.prepare('INSERT INTO review_items(id,source_key,ordinal,reason,company,position,stage,status,evidence,todo_json,created_at,application_ref) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(randomUUID(),msg.source_key,ordinal,(!company||!position)?'公司或岗位待核对':'归属或内容待核对',company||null,position||null,update.stage,update.status,clean(update.evidence,600),update.todo?JSON.stringify(update.todo):null,nowIso(),appRef);
            reviews++;
          } else if (app) {
            applied++;
            const occurredAt=iso(update.occurred_at)??String(local.received_at);
            if (this.shouldApplyAutomaticUpdate(app,update.stage,update.status,occurredAt)) {
              this.db.prepare('UPDATE applications SET stage=?,status=?,last_event_at=?,manual_stage=0,version=version+1 WHERE id=?').run(update.stage,update.status,occurredAt,String(app.id));
              Object.assign(app,{stage:update.stage,status:update.status,last_event_at:occurredAt,manual_stage:0});
              if (update.status==='cancelled') this.cancelTodo(String(app.id),eventId,update.stage,update.round,update.todo?.kind);
              else if (update.todo) this.upsertTodo(String(app.id),eventId,update);
            }
          }
        }
      }
      if (!Number(batch.is_retry)) this.db.prepare('UPDATE scan_state SET last_uid=?,last_success_at=? WHERE id=1').run(Number(batch.page_end),nowIso());
      this.db.prepare("UPDATE failures SET status='resolved',updated_at=? WHERE source_key IN (SELECT source_key FROM batch_messages WHERE batch_id=? AND error IS NULL)").run(nowIso(),String(batch.id));
      this.db.prepare("UPDATE batches SET status='submitted' WHERE id=?").run(String(batch.id));
      this.db.prepare('UPDATE batch_messages SET body=NULL WHERE batch_id=?').run(String(batch.id));
      this.reconcileReviewsInTransaction();
      this.bumpVersion();
      return { accepted: true, applied, reviews, ...(reused ? {reused} : {}), last_uid: Number(batch.page_end) };
    });
  }

  private cancelTodo(appId:string,eventId:string,stage:string,round?:string|null,kind?:string|null):void {
    const candidates=asRows(this.db.prepare(`
      SELECT t.id,t.match_key,t.manual_status,e.round FROM todos t JOIN events e ON t.event_id=e.id
      WHERE t.application_id=? AND t.status='open' AND e.stage=?
    `).all(appId,stage)).filter(row=>
      (!round || keyOf(String(row.round??''))===keyOf(round)) &&
      (!kind || row.match_key===keyOf(`${stage}:${row.round??'default'}:${kind}`)));
    if (candidates.length===1 && !Number(candidates[0].manual_status)) {
      this.db.prepare("UPDATE todos SET status='cancelled',event_id=?,version=version+1 WHERE id=?").run(eventId,String(candidates[0].id));
    }
  }

  private upsertTodo(appId: string, eventId: string, update: UpdateInput): void {
    const todo=update.todo!;
    const match=keyOf(`${update.stage}:${update.round ?? 'default'}:${todo.kind ?? 'participate'}`);
    const existing=this.db.prepare('SELECT * FROM todos WHERE application_id=? AND match_key=?').get(appId,match) as Row | undefined;
    if (existing) {
      if (!Number(existing.manual_status)) this.db.prepare('UPDATE todos SET event_id=?,title=?,due_at=?,due_date=?,time_text=?,status=?,version=version+1 WHERE id=?').run(eventId,clean(todo.title),iso(todo.due_at),clean(todo.due_date,10)||null,clean(todo.time_text,250)||null,update.status==='cancelled'?'cancelled':'open',String(existing.id));
    } else {
      this.db.prepare('INSERT INTO todos(id,application_id,event_id,match_key,title,due_at,due_date,time_text,status) VALUES(?,?,?,?,?,?,?,?,?)').run(randomUUID(),appId,eventId,match,clean(todo.title),iso(todo.due_at),clean(todo.due_date,10)||null,clean(todo.time_text,250)||null,update.status==='cancelled'?'cancelled':'open');
    }
  }

  private shouldAdvanceApplication(app:Row,phase:string,occurredAt:string):boolean {
    if(Date.parse(occurredAt)>=Date.parse(String(app.last_event_at)))return true;
    if(String(app.stage)==='rejected'||phase==='rejected')return false;
    const manual=this.db.prepare('SELECT created_at FROM manual_updates WHERE application_id=? ORDER BY created_at DESC LIMIT 1').get(String(app.id)) as Row|undefined;
    const stillAtImportTime=manual&&String(manual.created_at)===String(app.last_event_at);
    return !!stillAtImportTime&&STAGES.indexOf(phase as typeof STAGES[number])>STAGES.indexOf(String(app.stage) as typeof STAGES[number]);
  }

  private shouldApplyAutomaticUpdate(app:Row,phase:string,status:string,occurredAt:string):boolean {
    if (phase==='applied' && app.stage!=='applied') return false;
    if (app.stage==='rejected' && phase!=='rejected') return false;
    const current=STAGES.indexOf(String(app.stage) as typeof STAGES[number]);
    const incoming=STAGES.indexOf(phase as typeof STAGES[number]);
    // A generic acknowledgement is timeline evidence, not a change of appointment.
    if(status==='received'||status==='unknown'){
      if(incoming<current)return false;
      if(incoming===current&&app.status!=='unknown'&&app.status!=='received')return false;
      if(incoming===current&&app.status==='received'&&status==='unknown')return false;
    }
    if(!Number(app.manual_stage))return this.shouldAdvanceApplication(app,phase,occurredAt);
    if(Date.parse(occurredAt)<=Date.parse(String(app.last_event_at)))return false;
    if(current<0||incoming<0||String(app.stage)==='rejected')return false;
    if(incoming>current)return true;
    if(incoming!==current)return false;
    const rank:Record<string,number>={unknown:0,received:1,invited:1,scheduling:1,scheduled:2,completed:3,passed:4,failed:4,cancelled:4};
    return (rank[status]??0)>(rank[String(app.status)]??0);
  }

  setTodo(id: string, status: 'open'|'done', expectedVersion: number): void {
    const result=this.db.prepare('UPDATE todos SET status=?,manual_status=1,version=version+1 WHERE id=? AND version=?').run(status,id,expectedVersion);
    if (!result.changes) throw new AppError('VERSION_CONFLICT','待办已变化，请刷新页面。');
    this.bumpVersion();
  }

  editApplication(id: string, fields: {company?:string;position?:string;stage?:string;status?:string;expected_version:number}): void {
    const current=this.db.prepare('SELECT * FROM applications WHERE id=?').get(id) as Row|undefined;
    if(!current || Number(current.version)!==fields.expected_version)throw new AppError('VERSION_CONFLICT','岗位信息已变化，请刷新页面。');
    const company=clean(fields.company??current.company,150),position=clean(fields.position??current.position,150);
    const stage=fields.stage??String(current.stage),status=fields.status??String(current.status);
    if(!company||!position||!SELECTABLE_STAGES.includes(stage as typeof SELECTABLE_STAGES[number])||!STATUSES.includes(status as typeof STATUSES[number]))throw new AppError('BAD_APPLICATION','公司、岗位、阶段或状态无效。');
    const progressChanged=stage!==String(current.stage)||status!==String(current.status);
    const at=progressChanged?nowIso():String(current.last_event_at);
    this.transaction(()=>{
      this.db.prepare('UPDATE applications SET company=?,position=?,stage=?,status=?,last_event_at=?,manual_stage=?,version=version+1 WHERE id=?').run(company,position,stage,status,at,progressChanged?1:Number(current.manual_stage),id);
      if(progressChanged){
        const note=`网页编辑：${STAGE_LABELS[stage as keyof typeof STAGE_LABELS]??stage} · ${progressStatusLabel(stage,status)}`;
        this.db.prepare('INSERT INTO manual_updates(id,fingerprint,application_id,stage,status,note,created_at) VALUES(?,?,?,?,?,?,?)').run(randomUUID(),`web-edit:${randomUUID()}`,id,stage,status,note,at);
      }
      this.bumpVersion();
    });
  }

  previewManualProgress(text: string): object {
    if (typeof text !== 'string' || text.length > 200_000) throw new AppError('BAD_IMPORT','文本不能为空，且不能超过 20 万字。');
    const applications=asRows(this.db.prepare('SELECT id,company,position,stage,status,version FROM applications').all());
    const aliases:Record<string,string>={阿里:'阿里巴巴',汇川:'汇川技术',零跑汽车:'零跑科技',长鑫存储:'长鑫科技',网易互联网:'网易'};
    const parsed=parseManualProgress(text);
    const counts=new Map<string,number>();
    for(const row of parsed){
      const company=aliases[row.company]??row.company;
      const importKey=keyOf(company)+'|'+keyOf(row.position);
      counts.set(importKey,(counts.get(importKey)??0)+1);
    }
    const rows=parsed.map(row=>{
      const company=aliases[row.company]??row.company;
      const matches=applications.filter(app=>keyOf(String(app.company))===keyOf(company));
      const exact=matches.find(app=>keyOf(String(app.position))===keyOf(row.position));
      const importKey=keyOf(company)+'|'+keyOf(row.position);
      const repeated=(counts.get(importKey)??0)>1;
      const fingerprint=row.stage&&row.status?createHash('sha256').update([keyOf(company),keyOf(row.position),row.stage,row.status,keyOf(row.note)].join('|')).digest('hex'):null;
      const alreadyImported=fingerprint&&!!this.db.prepare('SELECT id FROM manual_updates WHERE fingerprint=?').get(fingerprint);
      const stageRank=(stage:unknown)=>STAGES.indexOf(stage as typeof STAGES[number]);
      const existingConflict=exact&&(
        String(exact.stage)==='rejected'&&row.stage!=='rejected' ||
        row.stage!=='rejected'&&stageRank(exact.stage)>stageRank(row.stage) ||
        String(exact.stage)===row.stage&&String(exact.status)!==row.status
      );
      return {...row,company,already_imported:!!alreadyImported,matches:matches.map(app=>({id:app.id,position:app.position,version:app.version})),suggested_application_id:exact?.id??null,
        warning:row.warning??(alreadyImported?'这条进度已导入，无需重复处理':repeated?'同一公司岗位在表格中出现多次，请只保留最终进展':existingConflict?'已有进展与表格记录不同，请确认是否覆盖':!exact&&matches.length?'同公司已有岗位，请选择关联岗位或明确新建':null)};
    });
    return { rows, total:rows.length, ready:rows.filter(row=>!row.warning).length, imported:rows.filter(row=>row.already_imported).length };
  }

  applyManualProgress(input: unknown): {created:number;updated:number;unchanged:number} {
    if (!Array.isArray(input) || input.length>250) throw new AppError('BAD_IMPORT','导入记录数量无效。');
    return this.transaction(()=>{
      let created=0,updated=0,unchanged=0;
      const fingerprints=new Set<string>();
      const applicationKeys=new Set<string>();
      for(const raw of input){
        if(!raw||typeof raw!=='object')throw new AppError('BAD_IMPORT','导入记录格式无效。');
        const row=raw as Partial<ManualProgressRow>&{application_id?:unknown;create_new?:unknown;expected_version?:unknown};
        const company=clean(row.company,150),position=clean(row.position,150),stage=row.stage,status=row.status,note=clean(row.note,600);
        if(!company||!position||!stage||!status||status==='unknown'||!SELECTABLE_STAGES.includes(stage as typeof SELECTABLE_STAGES[number])||!STATUSES.includes(status as typeof STATUSES[number]))throw new AppError('BAD_IMPORT','请补全公司、岗位、阶段和明确状态。');
        const applicationKey=keyOf(company)+'|'+keyOf(position);
        if(applicationKeys.has(applicationKey))throw new AppError('DUPLICATE_APPLICATION','同一公司岗位在本次导入中出现多次，请只勾选最终进展。');
        applicationKeys.add(applicationKey);
        const fingerprint=createHash('sha256').update([keyOf(company),keyOf(position),stage,status,keyOf(note)].join('|')).digest('hex');
        if(fingerprints.has(fingerprint)||this.db.prepare('SELECT id FROM manual_updates WHERE fingerprint=?').get(fingerprint)){unchanged++;continue;}
        fingerprints.add(fingerprint);
        let app:Row|undefined;
        if(typeof row.application_id==='string'&&row.application_id){
          app=this.db.prepare('SELECT * FROM applications WHERE id=?').get(row.application_id) as Row|undefined;
          if(!app||keyOf(String(app.company))!==keyOf(company))throw new AppError('BAD_APPLICATION','所选岗位与公司不匹配。');
          if(keyOf(String(app.position))!==keyOf(position))throw new AppError('BAD_APPLICATION','所选岗位名称与导入记录不一致。');
          if(Number(app.version)!==Number(row.expected_version))throw new AppError('VERSION_CONFLICT','岗位信息已变化，请刷新导入预览。');
        } else if(row.create_new===true){
          const allApps=asRows(this.db.prepare('SELECT id,company,position FROM applications').all());
          if(allApps.some(item=>keyOf(String(item.company))===keyOf(company)&&keyOf(String(item.position))===keyOf(position)))throw new AppError('DUPLICATE_APPLICATION','该公司岗位已存在，请选择更新已有岗位。');
        } else {
          const allApps=asRows(this.db.prepare('SELECT * FROM applications').all());
          const sameCompany=allApps.filter(item=>keyOf(String(item.company))===keyOf(company));
          const exact=sameCompany.filter(item=>keyOf(String(item.position))===keyOf(position));
          if(exact.length>1)throw new AppError('AMBIGUOUS_APPLICATION','同名岗位有多条记录，请指定关联岗位。');
          app=exact[0];
          if(!app&&sameCompany.length)throw new AppError('AMBIGUOUS_APPLICATION','同公司已有岗位，请选择关联岗位或明确新建。');
        }
        const at=nowIso();
        if(app){
          this.db.prepare('UPDATE applications SET stage=?,status=?,last_event_at=?,version=version+1 WHERE id=?').run(stage,status,at,String(app.id));
          updated++;
        }else{
          const id=randomUUID();
          this.db.prepare('INSERT INTO applications(id,company,position,stage,status,last_event_at) VALUES(?,?,?,?,?,?)').run(id,company,position,stage,status,at);
          app={id};created++;
        }
        this.db.prepare('INSERT INTO manual_updates(id,fingerprint,application_id,stage,status,note,created_at) VALUES(?,?,?,?,?,?,?)').run(randomUUID(),fingerprint,String(app.id),stage,status,note,at);
      }
      if(created||updated)this.bumpVersion();
      return {created,updated,unchanged};
    });
  }

  private openReviewRows(): Row[] {
    return asRows(this.db.prepare(`SELECT r.*,e.round,e.occurred_at,m.uid,m.subject,m.sender
      FROM review_items r JOIN events e ON e.source_key=r.source_key AND e.ordinal=r.ordinal
      JOIN mail_sources m ON m.source_key=r.source_key WHERE r.state='open'`).all());
  }

  private visibleReviewRows(): Row[] {
    return asRows(this.db.prepare(`SELECT r.*,e.round,e.occurred_at,m.uid,m.subject,m.sender
      FROM review_items r JOIN events e ON e.source_key=r.source_key AND e.ordinal=r.ordinal
      JOIN mail_sources m ON m.source_key=r.source_key WHERE r.state IN ('open','waiting')`).all());
  }

  private reviewMembers(id: string): Row[] {
    const rows=this.openReviewRows();
    const selected=rows.find(row=>row.id===id);
    if (!selected) throw new AppError('REVIEW_NOT_FOUND','待核对事项不存在。');
    return groupReviews(rows).find(group=>group.some(row=>row.id===id)) ?? [selected];
  }

  private inferredRound(group: Row[]): string | null {
    const found=new Set<string>();
    for(const member of group){
      const text=`${String(member.subject??'')} ${String(member.evidence??'')} ${String(member.round??'')}`;
      const perMail=new Set<string>();
      if(/(?:一面|第[一1]轮面试|1面)/.test(text))perMail.add('interview_1');
      if(/(?:二面|第[二2]轮面试|2面)/.test(text))perMail.add('interview_2');
      if(/(?:三面|第[三3]轮面试|3面)/.test(text))perMail.add('interview_3');
      if(perMail.size!==1)return null;
      found.add([...perMail][0]);
    }
    return found.size===1?[...found][0]:null;
  }

  private autoReviewPlan(group: Row[], applications: Row[], allReviews: Row[]): {app:Row;phase:string}|{reason:string} {
    const companies=[...new Set(group.map(row=>clean(row.company,150)).filter(Boolean).map(keyOf))];
    if(companies.length!==1)return {reason:'邮件无法确定唯一公司'};
    const company=companies[0];
    if(/^通知\s*\d+$/.test(company)||company==='待确认'||company==='未知公司')return {reason:'公司名称只是占位信息'};
    const roles=[...new Set(group.map(row=>clean(row.position,150)).filter(Boolean).map(keyOf))];
    const refs=[...new Set(group.map(row=>clean(row.application_ref,100)).filter(Boolean))];
    if(roles.length>1||refs.length>1)return {reason:'通知中的岗位或申请编号相互冲突'};
    const rawPhase=String(group.at(-1)?.stage??'');
    const phase=rawPhase==='interview'?this.inferredRound(group):rawPhase;
    if(!phase||!SELECTABLE_STAGES.includes(phase as typeof SELECTABLE_STAGES[number]))return {reason:'邮件没有明确面试轮次'};
    const sameCompany=applications.filter(app=>keyOf(String(app.company))===company);
    if(!sameCompany.length)return {reason:'尚无可对照的已确认岗位'};
    if(!roles.length&&!refs.length&&sameCompany.length>1)return {reason:'同公司有多个岗位，邮件未写明归属'};
    let candidates=sameCompany;
    if(refs.length)candidates=candidates.filter(app=>clean(app.application_ref,100)===refs[0]);
    if(roles.length)candidates=candidates.filter(app=>keyOf(String(app.position))===roles[0]);
    if(candidates.length!==1)return {reason:candidates.length?'存在多个符合条件的岗位':'邮件岗位或申请编号与已有记录不一致'};
    if(!roles.length&&!refs.length){
      // A company may have several applications. Even with one known position,
      // another unresolved mail can identify a different role.
      const conflictingRole=allReviews.some(row=>keyOf(clean(row.company,150))===company&&clean(row.position,150)&&keyOf(clean(row.position,150))!==keyOf(String(candidates[0].position)));
      if(conflictingRole)return {reason:'同公司另有不同岗位的待核对通知'};
    }
    return {app:candidates[0],phase};
  }

  private applyReviewGroup(members: Row[], app: Row, phase: string, result: string, resolvedBy: 'auto'|'manual'|'ai'): void {
    const review=members.at(-1)!;
    const event=this.db.prepare('SELECT * FROM events WHERE source_key=? AND ordinal=?').get(String(review.source_key),Number(review.ordinal)) as Row|undefined;
    if(!event)throw new AppError('EVENT_NOT_FOUND','对应邮件进展不存在。');
    for(const member of members){
      const memberEvent=this.db.prepare('SELECT id FROM events WHERE source_key=? AND ordinal=?').get(String(member.source_key),Number(member.ordinal)) as Row|undefined;
      if(!memberEvent)throw new AppError('EVENT_NOT_FOUND','对应邮件进展不存在。');
      this.db.prepare('UPDATE events SET application_id=?,stage=?,status=?,needs_review=0 WHERE id=?').run(String(app.id),phase,member.id===review.id?result:String(member.status),String(memberEvent.id));
      this.db.prepare("UPDATE review_items SET state='resolved',resolved_by=? WHERE id=?").run(resolvedBy,String(member.id));
    }
    const isCurrent=this.shouldApplyAutomaticUpdate(app,phase,result,String(event.occurred_at));
    if(isCurrent){
      this.db.prepare('UPDATE applications SET stage=?,status=?,last_event_at=?,manual_stage=0,version=version+1 WHERE id=?').run(phase,result,String(event.occurred_at),String(app.id));
    }
    const lastTask=[...members].reverse().find(member=>member.todo_json);
    if(isCurrent && result==='cancelled'){
      this.cancelTodo(String(app.id),String(event.id),phase,event.round as string|null);
    }else if(lastTask && isCurrent){
      const taskEvent=this.db.prepare('SELECT * FROM events WHERE source_key=? AND ordinal=?').get(String(lastTask.source_key),Number(lastTask.ordinal)) as Row;
      this.upsertTodo(String(app.id),String(taskEvent.id),{stage:phase as UpdateInput['stage'],status:result as UpdateInput['status'],round:taskEvent.round as string|null,todo:JSON.parse(String(lastTask.todo_json)),evidence:String(taskEvent.evidence),company:String(app.company),position:String(app.position)});
    }
    if(isCurrent)Object.assign(app,{stage:phase,status:result,last_event_at:event.occurred_at,manual_stage:0});
  }

  private reconcileReviewsInTransaction(dryRun=false): {groups:number;notifications:number;unresolved:number} {
    const rows=this.visibleReviewRows();
    const applications=asRows(this.db.prepare('SELECT * FROM applications').all());
    let groups=0,notifications=0,reasonChanges=0;
    for(const members of groupReviews(rows)){
      const plan=this.autoReviewPlan(members,applications,rows);
      if('reason' in plan){
        if(!dryRun)for(const member of members)if(member.state==='open'&&member.reason!==plan.reason){
          this.db.prepare("UPDATE review_items SET reason=? WHERE id=? AND state='open'").run(plan.reason,String(member.id));
          reasonChanges++;
        }
        continue;
      }
      groups++;
      notifications+=members.length;
      if(!dryRun)this.applyReviewGroup(members,plan.app,plan.phase,String(members.at(-1)!.status),'auto');
    }
    if((groups||reasonChanges)&&!dryRun)this.bumpVersion();
    return {groups,notifications,unresolved:rows.length-notifications};
  }

  reconcileReviews(dryRun=false): {groups:number;notifications:number;unresolved:number} {
    if(dryRun)return this.reconcileReviewsInTransaction(true);
    return this.transaction(()=>this.reconcileReviewsInTransaction());
  }

  resolveReview(id: string, company: string, position: string, applicationId?: string, stage?: string, status?: string, resolvedBy: 'manual'|'ai'='manual'): void {
    this.transaction(() => {
      const members=this.reviewMembers(id);
      const review=members.at(-1)!;
      const name=clean(company,150),role=clean(position,150);
      if(!name||!role)throw new AppError('BAD_APPLICATION','请填写公司和岗位。');
      const phase=stage??String(review.stage),result=status??String(review.status);
      if(!SELECTABLE_STAGES.includes(phase as typeof SELECTABLE_STAGES[number])||!STATUSES.includes(result as typeof STATUSES[number]))throw new AppError('BAD_APPLICATION','进展阶段或状态无效。');
      const event=this.db.prepare('SELECT * FROM events WHERE source_key=? AND ordinal=?').get(String(review.source_key),Number(review.ordinal)) as Row|undefined;
      if(!event)throw new AppError('EVENT_NOT_FOUND','对应邮件进展不存在。');
      let app:Row|undefined;
      if(applicationId){
        app=this.db.prepare('SELECT * FROM applications WHERE id=?').get(applicationId) as Row|undefined;
        if(!app)throw new AppError('APPLICATION_NOT_FOUND','所选岗位不存在。');
      }else{
        const matches=this.db.prepare('SELECT * FROM applications WHERE lower(company)=? AND lower(position)=?').all(keyOf(name),keyOf(role)) as Row[];
        const ref=clean(review.application_ref,100);
        const candidates=ref?matches.filter(row=>row.application_ref===ref):matches;
        if(candidates.length>1||(!ref&&matches.length>1))throw new AppError('AMBIGUOUS_APPLICATION','有多个同名岗位，请明确选择。');
        app=candidates[0];
        if(!app){
          const appId=randomUUID();
          this.db.prepare('INSERT INTO applications(id,company,position,application_ref,stage,status,last_event_at) VALUES(?,?,?,?,?,?,?)').run(appId,name,role,ref||null,phase,result,String(event.occurred_at));
          app=this.db.prepare('SELECT * FROM applications WHERE id=?').get(appId) as Row;
        }
      }
      this.applyReviewGroup(members,app,phase,result,resolvedBy);
      this.bumpVersion();
    });
  }

  ignoreReview(id: string): void {
    this.transaction(()=>{
      for(const member of this.reviewMembers(id))this.db.prepare("UPDATE review_items SET state='ignored' WHERE id=?").run(String(member.id));
      this.bumpVersion();
    });
  }

  deferReview(id: string, reason: string): void {
    this.transaction(()=>{
      const explanation=clean(reason,500);
      if(!explanation)throw new AppError('REASON_REQUIRED','请说明还缺少什么证据。');
      for(const member of this.reviewMembers(id))this.db.prepare("UPDATE review_items SET state='waiting',reason=? WHERE id=?").run(explanation,String(member.id));
      this.bumpVersion();
    });
  }

  dashboard(): object {
    const applications=asRows(this.db.prepare('SELECT * FROM applications ORDER BY last_event_at DESC').all());
    const todos=asRows(this.db.prepare('SELECT * FROM todos').all()).sort(compareDeadlines);
    const events=asRows(this.db.prepare('SELECT e.*,m.subject,m.sender,m.received_at FROM events e JOIN mail_sources m ON m.source_key=e.source_key ORDER BY e.occurred_at DESC').all());
    const manual_updates=asRows(this.db.prepare('SELECT * FROM manual_updates ORDER BY created_at DESC').all());
    const manual_review_open=Number((this.db.prepare("SELECT COUNT(*) AS count FROM manual_review_items WHERE state='open'").get() as Row).count);
    const manual_review_waiting=Number((this.db.prepare("SELECT COUNT(*) AS count FROM manual_review_items WHERE state='waiting'").get() as Row).count);
    const manual_review_count=manual_review_open+manual_review_waiting;
    const visible=this.visibleReviewRows();
    const reviews:Row[]=[...groupReviews(visible.filter(row=>row.state==='open')),...groupReviews(visible.filter(row=>row.state==='waiting'))].map(group=>({
      ...group.at(-1)!,mail_count:group.length,
      notices:group.map(row=>({occurred_at:row.occurred_at,status:row.status,evidence:row.evidence})),
    }));
    reviews.sort((a,b)=>String(b.occurred_at).localeCompare(String(a.occurred_at)));
    const failures=asRows(this.db.prepare("SELECT source_key,uid,subject,error,status,skip_reason,updated_at FROM failures WHERE status IN ('pending','skipped','retry_requested') ORDER BY updated_at DESC").all());
    const scan=this.scanState();
    const active=this.db.prepare("SELECT upper_uid FROM runs WHERE status='active' LIMIT 1").get() as Row | undefined;
    const scanIncomplete=!!active && (active.upper_uid===null || Number(scan.last_uid)<Number(active.upper_uid));
    return { version:Number(this.setting('version')??'0'), demo_mode:this.setting('demo_mode')==='true', first_since:scan.first_since, last_success_at:scan.last_success_at, scan_incomplete:scanIncomplete, applications,todos,events,manual_updates,manual_review_count,manual_review_open,manual_review_waiting,reviews,failures };
  }
}
