// Synthetic order lookups and what the success page may claim. No network, no database, no mail.
//   node --test tests/security/mail-notice.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shopTranslations } from '../../lib/i18n-shop.js';
import { confirmationLabel, mailState, needsCheck, orderSaved } from '../../lib/orders/mailNotice.js';

const order = (email_status, email_sent = false) => ({ order_id: 'synthetic-1', email_status, email_sent });

test('confirmed only with a written status "sent" and a send time', () => {
  assert.equal(mailState(order('sent', true)), 'confirmed');
  assert.equal(mailState(order('sent', false)), 'unknown');
});
test('a send time alone is only a claim taken before sending', () => {
  assert.equal(mailState(order('pending', true)), 'unknown');
  assert.equal(mailState(order('pending', false)), 'pending');
});
test('held, failed, partial or missing status is unknown', () => {
  for (const status of ['disabled', 'blocked_no_email', 'error', 'partial', null, undefined, '']) {
    assert.equal(mailState(order(status, true)), 'unknown', String(status));
  }
});
test('without a stored order nothing is claimed', () => {
  for (const lookup of [null, undefined, {}, { found: false }, { email_status: 'sent', email_sent: true }]) {
    assert.equal(orderSaved(lookup), false);
    assert.equal(mailState(lookup), 'unknown');
  }
});
test('staff see proof or a call to check, and a review never counts as sent', () => {
  assert.match(confirmationLabel({ emailStatus: 'sent', customerEmailSentAt: 'x' }), /übergeben/);
  assert.match(confirmationLabel({ emailStatus: 'disabled' }), /zurückgehalten/);
  for (const value of [{}, { emailStatus: 'review', customerEmailSentAt: 'x' }, { emailStatus: 'sent' }, { emailStatus: 'pending', customerEmailSentAt: 'x' }]) {
    assert.match(confirmationLabel(value), /manuell klären/);
  }
  assert.equal(mailState({ order_id: 's', email_status: 'review', email_sent: true }), 'unknown');
});
test('an open end asks for a look and is shown as neither success nor failure', () => {
  for (const value of [{ emailStatus: 'review' }, { emailStatus: 'partial' }, { emailStatus: 'error' }]) {
    assert.equal(needsCheck(value), true);
    assert.doesNotMatch(confirmationLabel(value), /gesendet|übergeben|gescheitert|fehlgeschlagen/);
  }
  assert.equal(needsCheck({ emailStatus: 'sent', customerEmailSentAt: 'x' }), false);
});
test('every state has a text and no page text promises a mail', () => {
  for (const lang of ['de', 'en']) {
    const texts = shopTranslations[lang].success;
    for (const state of ['confirmed', 'pending', 'unknown']) assert.ok(texts.mail[state], `${lang} ${state}`);
    assert.doesNotMatch(JSON.stringify([texts.success, texts.mail.pending, texts.mail.unknown]), /Sie erhalten|haben eine|You will receive|We have sent/);
    assert.equal(texts.nextSteps.step1, undefined);
  }
});
