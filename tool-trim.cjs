'use strict';
// Connector results (mail, drive, pages) are cleaned before the model sees them: every later step of a turn reads them
// again, so raw mail HTML, tracking links and binary data cost millions of tokens. Relay runs this file as a Claude Code
// PostToolUse hook: the hook input comes on stdin, the smaller result goes to stdout.

const LIMIT = 16000; // characters per result (about 4-5 thousand tokens)

const stripHtml = (html) => String(html)
  .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h\d|\/table)\b[^>]*>/gi, '\n').replace(/<\/t[dh]>/gi, ' | ').replace(/<[^>]*>/g, ' ')
  .replace(/&(nbsp|amp|lt|gt|quot|#39|zwnj|zwj);/gi, (_, name) => ({ nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[name.toLowerCase()] ?? '')
  .replace(/&#(\d+);/g, (_, code) => (code < 0x110000 ? String.fromCodePoint(+code) : ''));
const looksHtml = (text) => /<(?:!doctype|html|body|table|div|p|span|a|br|td)\b/i.test(text);

const FILE_PATH = /\.(?:mp3|wav|ogg|m4a|flac|mp4|webm|mov|png|jpe?g|webp|gif|svg|pdf|zip|docx|xlsx|pptx|csv|glb)$/i;
const FILE_HOST = /(?:^|\.)(?:storage\.googleapis\.com|amazonaws\.com|cloudfront\.net|blob\.core\.windows\.net|r2\.cloudflarestorage\.com|elevenlabsusercontent\.com)$/i;
function isFileLink(link) {
  if (link.length > 4000) return false;
  try {
    const url = new URL(link);
    return FILE_PATH.test(url.pathname) || FILE_HOST.test(url.hostname);
  } catch { return false; }
}

function cleanText(text) {
  let out = looksHtml(text) ? stripHtml(text) : text;
  // Links to files stay whole (a cut one cannot be opened or downloaded); they are set aside while the rest is cleaned.
  const kept = [];
  out = out.replace(/https?:\/\/[^\s<>"')\]]{90,}/g, (url) => (isFileLink(url) ? '\u0001' + (kept.push(url) - 1) + '\u0001' : url.slice(0, 60) + '…'))
    .replace(/[A-Za-z0-9+/_=-]{300,}/g, '[long data]')
    .replace(/[­͏​-‏⁠﻿]/g, '')
    .replace(/[ \t ]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/(?:\| ?){3,}/g, '| ');
  return out.replace(/\u0001(\d+)\u0001/g, (_, index) => kept[+index] ?? '').trim();
}

// A mail body is mostly layout and footer. Empty table cells, links without a label that are too long to keep whole,
// and the standard lines about the newsletter, the app or the sender's registration go away; the message itself stays.
const MAIL_BODY = /^(?:plaintext|plain_?text|text)_?body$/i;
const BOILERPLATE = /wiadomość (?:została )?wysłana (?:automatycznie|przez)|(?:jeżeli|jeśli) nie chcesz otrzymywać|polub nas|obserwuj nas|każdy e-mail od|(?:czy masz już|pobierz) (?:naszą )?aplikacj|masz pytania\?|z siedzibą .*\bKRS\b|unsubscribe|you(?:'re| are) receiving this|view (?:this )?(?:e-?mail )?in (?:your )?browser|all rights reserved/i;
const AMOUNT = /\d[.,]\d{2}\s?(?:zł|PLN|EUR|USD|€|\$)/i;
function cleanMail(body) {
  return cleanText(String(body).replace(/\[\s*\]\(\s*https?:\/\/[^\s)]{90,}\s*\)/g, ''))
    .split('\n').map((line) => line.replace(/^(?:\s*\|)+|(?:\|\s*)+$/g, '').trim())
    .filter((line) => !/^[|\-:\s]*$/.test(line) && (!BOILERPLATE.test(line) || AMOUNT.test(line)))
    .join('\n');
}

// Inside a JSON result: the HTML copy of a body goes away when there is a text one; bulky link fields are dropped.
function cleanValue(value, key = '') {
  if (typeof value === 'string') return cleanText(value);
  if (Array.isArray(value)) return /^attachmentIds?$/i.test(key) && value.join('').length > 600 ? value : value.map((item) => cleanValue(item, key));
  if (!value || typeof value !== 'object') return value;
  const out = {};
  const hasText = Object.keys(value).some((name) => /^(?:plaintext|plain_?text|text)_?body$/i.test(name) && String(value[name] ?? '').trim().length > 40);
  const mail = Object.keys(value).some((name) => MAIL_BODY.test(name));
  for (const [name, item] of Object.entries(value)) {
    // Fields of a mail that repeat the body or the date.
    if (mail && (/^(?:historyId|sizeEstimate)$/.test(name) || (name === 'internalDate' && value.date) || (name === 'snippet' && hasText))) continue;
    if (MAIL_BODY.test(name) && typeof item === 'string') { out[name] = cleanMail(item); continue; }
    if (/html_?body|body_?html|^html$/i.test(name)) { if (!hasText) out.body = cleanText(stripHtml(item ?? '')); continue; }
    if (/^(?:viewUrl|thumbnailLink|iconLink|rawContent|raw)$/.test(name)) continue;
    // Identifiers a later call needs are kept exactly.
    out[name] = /id$|ids$/i.test(name) ? item : cleanValue(item, name);
  }
  return out;
}

function trimText(text, limit = LIMIT) {
  let out;
  try {
    const parsed = JSON.parse(text);
    out = parsed && typeof parsed === 'object' ? JSON.stringify(cleanValue(parsed)) : cleanText(text);
  } catch { out = cleanText(text); }
  if (out.length > limit) out = out.slice(0, limit * 0.75) + `\n…[${out.length - limit} characters left out by Relay; search or ask for a narrower part if needed]…\n` + out.slice(-limit * 0.25);
  return out;
}

// The result keeps its shape (text, or a list of content blocks); pictures stay as they are.
function trimResult(response) {
  if (typeof response === 'string') return trimText(response);
  if (Array.isArray(response)) {
    const texts = response.filter((block) => block?.type === 'text').length || 1;
    return response.map((block) => (block?.type === 'text' ? { ...block, text: trimText(block.text ?? '', Math.max(3000, Math.floor(LIMIT / Math.min(texts, 4)))) } : block));
  }
  if (response && typeof response === 'object' && Array.isArray(response.content)) return { ...response, content: trimResult(response.content) };
  return response;
}

module.exports = { trimText, trimResult };

if (require.main === module) {
  const chunks = [];
  process.stdin.on('data', (chunk) => chunks.push(chunk));
  process.stdin.on('end', () => {
    try {
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (String(input.tool_name).startsWith('mcp__relay__')) return; // Relay keeps its own tools small
      const before = input.tool_response;
      const after = trimResult(before);
      if (JSON.stringify(after).length < JSON.stringify(before).length * 0.9) {
        process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: after, updatedMCPToolOutput: after } }));
      }
    } catch { /* the result stays as it was */ }
  });
}
