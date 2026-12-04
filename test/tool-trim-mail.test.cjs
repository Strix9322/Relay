const test = require('node:test');
const assert = require('node:assert');
const { trimResult } = require('../src/main/tool-trim.cjs');

test('a mail keeps its content and loses layout, tracking links and the footer', () => {
  const link = 'https://t.example.pl/?utm_source=notification&utm_medium=mail&utm_campaign=' + 'a'.repeat(80);
  const body = ['Shop', '', '| |', `| [](${link}) |`, '| Zamówienie opłacone. |', `| Brelok 8,99 zł 1 sztuka [](${link}) |`, '| Paczkomat CHE06M |',
    '[Śledź paczkę](https://example.pl/p/1)', '| Polub nas na social media |', '| Wiadomość została wysłana automatycznie, nie odpowiadaj. |',
    'Firma z siedzibą w Poznaniu, KRS: 1', 'Masz pytania? Opłata 3,08 zł'].join('\n');
  const mail = { id: 'abc123', threadId: 'abc123', date: '2026-11-01T10:00:00Z', internalDate: '1', historyId: '2', sizeEstimate: 9, snippet: 'Shop Zamówienie', subject: 'Sprzedano', plaintextBody: body };
  const out = JSON.parse(trimResult(JSON.stringify(mail)));
  assert.deepStrictEqual(Object.keys(out), ['id', 'threadId', 'date', 'subject', 'plaintextBody']);
  assert.strictEqual(out.plaintextBody, ['Shop', 'Zamówienie opłacone.', 'Brelok 8,99 zł 1 sztuka', 'Paczkomat CHE06M', '[Śledź paczkę](https://example.pl/p/1)', 'Masz pytania? Opłata 3,08 zł'].join('\n'));
});

test('text that is not a mail keeps its tables and fields', () => {
  const doc = { snippet: 'x', content: '| a | b |\n| - | - |\n| 1 | 2 |' };
  assert.deepStrictEqual(JSON.parse(trimResult(JSON.stringify(doc))), doc);
});
