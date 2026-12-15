import test from 'node:test';
import assert from 'node:assert/strict';
import { loadMailDependencies, readPage, skillDirectory } from '../mail.js';

test('fresh install can parse mail offline and refuses template credentials', async () => {
  delete process.env.QQEXMAIL_SKILL_DIR;
  process.env.EXMAIL_ACCOUNT = 'your-name@your-company.com';
  process.env.EXMAIL_AUTH_CODE = 'your-client-authorization-code';
  const { Imap, simpleParser } = loadMailDependencies();
  assert.equal(typeof new Imap({}).connect, 'function');
  const parsed = await simpleParser(Buffer.from('Subject: Interview\r\n\r\nFriday'));
  assert.equal(parsed.subject, 'Interview');
  assert.equal(parsed.text.trim(), 'Friday');
  await assert.rejects(readPage(0, '2026-01-01', null), { code: 'MAIL_CONFIG' });
  process.env.QQEXMAIL_SKILL_DIR = 'C:\\Users\\your-name\\.qwenworkcn\\skills\\qqexmail';
  assert.equal(skillDirectory(), '');
  process.env.QQEXMAIL_SKILL_DIR = './does-not-exist';
  assert.throws(loadMailDependencies, { code: 'SKILL_NOT_FOUND' });
});
