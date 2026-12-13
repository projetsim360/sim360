import { test } from 'node:test';
import assert from 'node:assert/strict';
import { subscriptionReminderTemplate } from '../src/mail/templates/subscription-reminder.template';

const base = { firstName: 'Ama', planLabel: 'Professionnel', endDate: '20 janvier 2027', renewUrl: 'https://app.example.com/settings#billing' };

test('reminder subject and body follow the stage and the language', () => {
  const fr = subscriptionReminderTemplate({ ...base, locale: 'fr', stage: 'J-7' });
  assert.match(fr.subject, /se termine le 20 janvier 2027/);
  assert.match(fr.html, /Renouveler/);
  assert.match(fr.html, /https:\/\/app\.example\.com\/settings#billing/);
  const en = subscriptionReminderTemplate({ ...base, locale: 'en', stage: 'J0' });
  assert.match(en.subject, /expired/i);
  assert.match(en.html, /Renew/);
  const gone = subscriptionReminderTemplate({ ...base, locale: 'fr', stage: 'J+3' });
  assert.match(gone.subject, /plan gratuit/);
});

test('names are escaped', () => {
  const t = subscriptionReminderTemplate({ ...base, firstName: '<b>x</b>', locale: 'fr', stage: 'J-1' });
  assert.ok(!t.html.includes('<b>x</b>'));
});
