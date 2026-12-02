'use strict';

// Thay chrome.alarms: đặt hẹn một lần (delayInMinutes) hoặc lặp (periodInMinutes) bằng timer.
const MINUTE_MS = 60 * 1000;

function createAlarms({ schedule = setTimeout, cancel = clearTimeout, now = Date.now } = {}) {
  const alarms = new Map();
  const listeners = [];

  function fire(name) {
    const alarm = alarms.get(name);
    if (!alarm) return;
    if (alarm.periodInMinutes) arm(name, alarm.periodInMinutes * MINUTE_MS, alarm.periodInMinutes);
    else alarms.delete(name);
    listeners.forEach((listener) => listener({ name, scheduledTime: alarm.scheduledTime, periodInMinutes: alarm.periodInMinutes }));
  }

  function arm(name, delayMs, periodInMinutes) {
    const previous = alarms.get(name);
    if (previous) cancel(previous.handle);
    const handle = schedule(() => fire(name), delayMs);
    alarms.set(name, { handle, scheduledTime: now() + delayMs, periodInMinutes });
  }

  return {
    create(name, info = {}) {
      const period = info.periodInMinutes || undefined;
      const delayMinutes = info.delayInMinutes ?? period ?? 0;
      arm(name, delayMinutes * MINUTE_MS, period);
    },
    get(name) {
      const alarm = alarms.get(name);
      return alarm ? { name, scheduledTime: alarm.scheduledTime, periodInMinutes: alarm.periodInMinutes } : undefined;
    },
    clear(name) {
      const alarm = alarms.get(name);
      if (alarm) cancel(alarm.handle);
      return alarms.delete(name);
    },
    onAlarm: { addListener: (listener) => listeners.push(listener) },
  };
}

module.exports = { createAlarms };
