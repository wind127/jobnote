import { createRequire } from 'node:module';
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { AppError, type MailItem, type MailPage } from './types.js';

const MAX_MESSAGE_BYTES = 2 * 1024 * 1024;
const MAX_TEXT_CHARS = 500_000;
type AnyRecord = Record<string, any>;

interface TextPart { partID: string; subtype: 'plain' | 'html'; charset: string; encoding: string; size: number; }

export function chooseTextPart(structure: unknown): TextPart | null {
  const found: TextPart[] = [];
  const visit = (node: unknown): void => {
    if (!Array.isArray(node)) return;
    const parent = node[0] as AnyRecord | undefined;
    if (String(parent?.disposition?.type ?? '').toLowerCase() === 'attachment'
        || String(parent?.type ?? '').toLowerCase() === 'message') return;
    for (const value of node) {
      if (Array.isArray(value)) { visit(value); continue; }
      if (!value || typeof value !== 'object') continue;
      const part = value as AnyRecord;
      const subtype = String(part.subtype ?? '').toLowerCase();
      if (String(part.type ?? '').toLowerCase() !== 'text' || !['plain','html'].includes(subtype)) continue;
      if (String(part.disposition?.type ?? '').toLowerCase() === 'attachment') continue;
      if (part.params?.name || part.disposition?.params?.filename) continue;
      if (!/^\d+(?:\.\d+)*$/.test(String(part.partID ?? ''))) continue;
      const size = Number(part.size);
      if (!Number.isFinite(size) || size < 0 || size > MAX_MESSAGE_BYTES) continue;
      found.push({partID:String(part.partID),subtype:subtype as 'plain'|'html',charset:String(part.params?.charset ?? 'utf-8'),encoding:String(part.encoding ?? '7bit'),size});
    }
  };
  visit(structure);
  return found.find(part => part.subtype === 'plain' && part.size > 0) ?? found.find(part => part.subtype === 'html' && part.size > 0) ?? null;
}

function partMessage(part: TextPart, body: Buffer): Buffer {
  const charset=part.charset.replace(/[^a-zA-Z0-9._-]/g,'').slice(0,40)||'utf-8';
  const encoding=part.encoding.replace(/[^a-zA-Z0-9_-]/g,'').slice(0,40)||'7bit';
  return Buffer.concat([Buffer.from(`Content-Type: text/${part.subtype}; charset=${charset}\r\nContent-Transfer-Encoding: ${encoding}\r\n\r\n`),body]);
}

export function skillDirectory(): string {
  const path = process.env.QQEXMAIL_SKILL_DIR?.trim();
  // The original template shipped with a non-existent Windows path.
  return !path || path === String.raw`C:\Users\your-name\.qwenworkcn\skills\qqexmail` ? '' : path;
}

export function loadMailDependencies(): { Imap: any; simpleParser: (input: Buffer, options?: {skipHtmlToText: boolean}) => Promise<AnyRecord> } {
  const directory = skillDirectory();
  const root = resolve(directory);
  const manifest = join(root, 'package.json');
  if (directory && (!existsSync(join(root, 'SKILL.md')) || !existsSync(manifest))) {
    throw new AppError('SKILL_NOT_FOUND', '请检查 qqexmail 目录，或取消 QQEXMAIL_SKILL_DIR 后使用项目依赖。');
  }
  const load = createRequire(directory ? manifest : import.meta.url);
  try {
    const Imap = load('imap');
    const { simpleParser } = load('mailparser');
    if (typeof Imap !== 'function' || typeof simpleParser !== 'function') throw new Error();
    return { Imap, simpleParser };
  } catch {
    if (directory) throw new AppError('SKILL_DEPENDENCIES', '请检查 qqexmail 依赖，或取消 QQEXMAIL_SKILL_DIR 后使用项目依赖。');
    throw new AppError('MAIL_DEPENDENCIES', '请在项目目录运行 npm ci 安装收信依赖。');
  }
}

export function mailConfigStatus() {
  const account = process.env.EXMAIL_ACCOUNT ?? '';
  const auth = process.env.EXMAIL_AUTH_CODE ?? '';
  return {
    mail_account_configured: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account) && account !== 'your-name@your-company.com',
    mail_auth_configured: auth.trim().length >= 6 && auth !== 'your-client-authorization-code',
  };
}

const nonBody = new Set(['head', 'title', 'style', 'script', 'template', 'noscript']);
const blocks = new Set(['br', 'p', 'div', 'li', 'tr', 'section', 'article', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

export function messageText(parsed: {text?: unknown; html?: unknown}): string {
  const plain = typeof parsed.text === 'string' ? parsed.text.trim() : '';
  if (plain.replace(/[\p{Cf}\s]/gu, '') || typeof parsed.html !== 'string')
    return plain.replace(/[\p{Cf}\s]/gu, '') ? plain : '';

  // Some mail generators put plain preheader text inside an explicit head element.
  const html = parsed.html.replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/gi, '');
  const stack: (DefaultTreeAdapterTypes.ChildNode | string)[] = parseFragment(html).childNodes.reverse();
  const output: string[] = [];
  while (stack.length) {
    const node = stack.pop()!;
    if (typeof node === 'string') { output.push(node); continue; }
    if ('value' in node) { output.push(node.value); continue; }
    if (!('tagName' in node) || nonBody.has(node.tagName)) continue;
    if (node.attrs.some(({name, value}) => name === 'hidden' ||
      (name === 'style' && /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|mso-hide\s*:\s*all)\s*(?:!important\s*)?(?:;|$)/i
        .test(value.replace(/\/\*[\s\S]*?\*\//g, ''))))) continue;

    const boundary = blocks.has(node.tagName) ? '\n' : ['td', 'th'].includes(node.tagName) ? ' ' : '';
    if (boundary) { output.push(boundary); stack.push(boundary); }
    for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]);
  }
  return output.join('').replace(/[^\S\r\n]+/g, ' ').replace(/ *[\r\n]+\s*/g, '\n').trim();
}

function imapCall<T>(invoke: (callback: (error: Error | null, result: T) => void) => void): Promise<T> {
  return new Promise((resolve, reject) => invoke((error, result) => error ? reject(error) : resolve(result)));
}

interface Fetched { uid: number; date: Date | null; size: number; raw: Buffer; structure: unknown; truncated: boolean; }

function fetchMany(conn: any, uids: number[], bodies: string, struct = false): Promise<Map<number, Fetched>> {
  if (!uids.length) return Promise.resolve(new Map());
  return new Promise((resolve, reject) => {
    const result = new Map<number, Fetched>();
    const waiting: Promise<void>[] = [];
    let failed = false;
    const fetcher = conn.fetch(uids, { bodies, size: true, struct, markSeen: false });
    fetcher.on('message', (message: any) => {
      let attributes: AnyRecord | null = null;
      const parts: Buffer[] = [];
      const streams: Promise<void>[] = [];
      let buffered=0;
      let truncated=false;
      message.once('attributes', (attrs: AnyRecord) => { attributes = attrs; });
      message.on('body', (stream: any) => {
        streams.push(new Promise<void>((done, fail) => {
          stream.on('data', (chunk: Buffer) => {
            const remaining=MAX_MESSAGE_BYTES+1024-buffered;
            if(chunk.length>remaining)truncated=true;
            if(remaining>0){const saved=chunk.subarray(0,remaining);parts.push(saved);buffered+=saved.length;}
          });
          stream.once('end', done);
          stream.once('error', fail);
        }));
      });
      waiting.push(new Promise<void>((done, fail) => {
        message.once('end', () => {
          Promise.all(streams).then(() => {
            const attrs = attributes as AnyRecord | null;
            if (attrs?.uid && Number.isSafeInteger(Number(attrs.uid))) {
              result.set(Number(attrs.uid), {
                uid: Number(attrs.uid), date: attrs.date instanceof Date ? attrs.date : null,
                size: Number(attrs.size ?? 0), raw: Buffer.concat(parts), structure:attrs.struct, truncated,
              });
            }
            done();
          }, fail);
        });
        message.once('error', fail);
      }));
    });
    fetcher.once('error', (error: Error) => { failed = true; reject(error); });
    fetcher.once('end', () => {
      if (!failed) Promise.all(waiting).then(() => resolve(result), reject);
    });
  });
}

function sinceDate(value: string): string {
  const date = new Date(value);
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

export async function readPage(lastUid: number, since: string, fixedUpper: number | null, limit = 100): Promise<MailPage> {
  const config = mailConfigStatus();
  if (!config.mail_account_configured || !config.mail_auth_configured) throw new AppError('MAIL_CONFIG', '需要在本地设置 EXMAIL_ACCOUNT 和 EXMAIL_AUTH_CODE。');
  const { Imap, simpleParser } = loadMailDependencies();
  const conn = new Imap({
    user: process.env.EXMAIL_ACCOUNT,
    password: process.env.EXMAIL_AUTH_CODE,
    host: 'imap.exmail.qq.com', port: 993, tls: true,
    tlsOptions: { rejectUnauthorized: true, servername: 'imap.exmail.qq.com' },
    connTimeout: 30000, authTimeout: 30000,
  });
  const connected = new Promise<void>((resolve, reject) => {
    conn.once('ready', resolve);
    conn.once('error', reject);
    conn.connect();
  });
  try {
    await connected;
    const box = await imapCall<AnyRecord>(callback => conn.openBox('INBOX', true, callback));
    if (!box.readOnly) throw new AppError('MAIL_NOT_READ_ONLY','邮箱未以只读模式打开。');
    const uidValidity = Number(box.uidvalidity);
    const upperUid = fixedUpper === null ? Math.max(0, Number(box.uidnext) - 1) : fixedUpper;
    if (!Number.isSafeInteger(uidValidity) || !Number.isSafeInteger(upperUid)) throw new AppError('MAIL_METADATA','邮箱缺少可靠的 UID 元数据。');
    if (lastUid >= upperUid) return { uidValidity, upperUid, pageEnd: upperUid, items: [] };
    const criteria: any[] = [['UID', `${lastUid + 1}:${upperUid}`], ['SINCE', sinceDate(since)]];
    const found = await imapCall<number[]>(callback => conn.search(criteria, callback));
    const selected = found.filter(uid => uid > lastUid && uid <= upperUid).sort((a,b) => a-b).slice(0,limit);
    if (!selected.length) return { uidValidity, upperUid, pageEnd: upperUid, items: [] };
    const headers = await fetchMany(conn, selected, 'HEADER.FIELDS (SUBJECT FROM DATE MESSAGE-ID)', true);
    const eligible = selected.filter(uid => (headers.get(uid)?.size ?? MAX_MESSAGE_BYTES + 1) <= MAX_MESSAGE_BYTES);
    const full = await fetchMany(conn, eligible, '');
    const items: MailItem[] = [];
    for (const uid of selected) {
      const header = headers.get(uid);
      const item = full.get(uid);
      const base = { uid, messageId: null, subject: '', sender: '', receivedAt: (header?.date ?? new Date()).toISOString(), text: null, contentHash: null };
      if (!header || header.truncated) { items.push({ ...base, error: '邮件在读取时消失或无法取得属性' }); continue; }
      try {
        const headerParsed = await simpleParser(header.raw);
        base.subject = String(headerParsed.subject ?? '').slice(0, 300);
        base.sender = String(headerParsed.from?.text ?? '').slice(0,300);
        base.messageId = headerParsed.messageId ?? null;
      } catch { /* Header fallback stays visible as a failed source. */ }
      if (header.size > MAX_MESSAGE_BYTES) {
        const part=chooseTextPart(header.structure);
        if(!part){items.push({ ...base, error:'大邮件没有可读取的正文部分，附件未解析' });continue;}
        const fetched=(await fetchMany(conn,[uid],part.partID)).get(uid);
        if(!fetched || fetched.truncated){items.push({ ...base,error:'大邮件正文读取失败或超过 2 MiB' });continue;}
        try{
          const parsed=await simpleParser(partMessage(part,fetched.raw), {skipHtmlToText:true});
          const text=messageText(parsed);
          if(!text || text.length>MAX_TEXT_CHARS){items.push({ ...base,error:'大邮件正文为空或过长，附件未解析' });continue;}
          items.push({...base,text,contentHash:createHash('sha256').update(header.raw).update(fetched.raw).digest('hex'),error:null});
        }catch{items.push({ ...base,error:'大邮件正文解析失败' });}
        continue;
      }
      if (!item || item.truncated) { items.push({ ...base, error: '邮件正文在读取时消失或超过读取上限' }); continue; }
      try {
        const parsed = await simpleParser(item.raw, {skipHtmlToText:true});
        const text = messageText(parsed);
        if (!text || text.length>MAX_TEXT_CHARS) { items.push({ ...base, error: '邮件没有可读取的文本正文或正文过长' }); continue; }
        items.push({ ...base,
          messageId: parsed.messageId ?? base.messageId,
          subject: String(parsed.subject ?? base.subject).slice(0,300),
          sender: String(parsed.from?.text ?? base.sender).slice(0,300),
          text, contentHash: createHash('sha256').update(item.raw).digest('hex'), error: null,
        });
      } catch { items.push({ ...base, error: '邮件正文解析失败' }); }
    }
    return { uidValidity, upperUid, pageEnd: selected.at(-1)!, items };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('MAIL_READ_FAILED', `邮箱读取失败：${error instanceof Error ? error.message : '未知错误'}`);
  } finally {
    try { conn.end(); } catch { /* Connection may already be closed. */ }
  }
}
