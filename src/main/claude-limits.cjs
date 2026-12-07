// Turns the last rate-limit event saved from Claude Code into what the usage ring and the limit banner show.
// The data is only as fresh as the last reply, so a window whose reset time has passed counts as empty.
const NAMES = { five_hour: '5-hour limit', seven_day: 'Weekly limit', seven_day_opus: 'Weekly limit · Opus', seven_day_sonnet: 'Weekly limit · Sonnet' };
const label = (key) => NAMES[key] ?? String(key).replace(/_/g, ' ');

function readClaudeLimits({ at, info }, now = Date.now()) {
  const toWindow = (key, window) => {
    const resetsAt = window.resetsAt ? window.resetsAt * 1000 : null;
    if (resetsAt && resetsAt <= now) return { label: label(key), usedPercent: 0, resetsAt: null, status: 'allowed' };
    return { label: label(key), usedPercent: window.utilization != null ? Math.round(window.utilization * 100) : null, resetsAt, status: window.status };
  };
  const windows = Object.entries(info.unifiedWindows ?? {}).map(([key, window]) => toWindow(key, window));
  if (!windows.length && info.rateLimitType) windows.push(toWindow(info.rateLimitType, info));
  // "allowed_warning" only means the limit is getting close; requests still go through.
  const rejected = info.status === 'rejected' && !(info.resetsAt && info.resetsAt * 1000 <= now);
  return { windows, updatedAt: at, reached: rejected ? label(info.rateLimitType ?? 'five_hour') : null };
}

// Parses Claude Code text rate-limit errors like "You've hit your 5-hour limit · resets 9:40pm (Europe/Warsaw)"
// when the CLI fails before emitting a structured rate_limit_event.
function parseClaudeLimitError(text, previousInfo = null, now = Date.now()) {
  const raw = String(text ?? '');
  if (!/(?:hit your .*(?:limit)|rate.?limit(?:ed| reached| exceeded)?|usage limit|limit reached)/i.test(raw)) return null;
  const isWeekly = /\b(?:week(?:ly)?|7.?day|seven.?day)\b/i.test(raw);
  const rateLimitType = isWeekly ? 'seven_day' : 'five_hour';
  let resetsAt = null;
  const timeMatch = /resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i.exec(raw);
  if (timeMatch) {
    let hour = Number(timeMatch[1]);
    const minute = Number(timeMatch[2] ?? 0);
    const meridiem = (timeMatch[3] ?? '').toLowerCase();
    if (meridiem === 'pm' && hour < 12) hour += 12;
    else if (meridiem === 'am' && hour === 12) hour = 0;
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      const candidate = new Date(now);
      candidate.setHours(hour, minute, 0, 0);
      if (candidate.getTime() <= now) candidate.setDate(candidate.getDate() + 1);
      resetsAt = Math.floor(candidate.getTime() / 1000);
    }
  }
  if (!resetsAt && previousInfo?.resetsAt && previousInfo.resetsAt * 1000 > now) {
    resetsAt = previousInfo.resetsAt;
  }
  const prevUnified = previousInfo?.unifiedWindows && typeof previousInfo.unifiedWindows === 'object' ? { ...previousInfo.unifiedWindows } : {};
  prevUnified[rateLimitType] = { ...(prevUnified[rateLimitType] ?? {}), utilization: 1, status: 'rejected', ...(resetsAt ? { resetsAt } : {}) };
  return {
    ...(previousInfo ?? {}),
    status: 'rejected',
    rateLimitType,
    utilization: 1,
    ...(resetsAt ? { resetsAt } : {}),
    unifiedWindows: prevUnified,
  };
}

module.exports = { readClaudeLimits, parseClaudeLimitError };
