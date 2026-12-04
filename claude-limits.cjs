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

module.exports = { readClaudeLimits };
