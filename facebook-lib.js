/* Weekly Facebook post: the text, and the Monday 8 AM rule. Shared by facebook-manager.js (the phone) and
   .github/scripts/facebook-weekly.mjs (the Monday job), so both write exactly the same post. Needs events-lib.js first.
   Dates are plain "YYYY-MM-DD" and times "HH:MM", always McMillin Farm local time (Pacific). */
(function (root) {
  function L() { return root.EventsLib; }
  var DEFAULT_LINK = 'https://mcmillincollective.com/events/';

  function addDays(date, n) { var d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function dowOf(date) { return new Date(date + 'T00:00:00Z').getUTCDay(); }   // 0 = Sunday

  /* The Monday of the Pacific week that `now` falls in, plus today's Pacific date and time. */
  function weekInfo(now) {
    var p = L().pacificNow(now);
    return { weekStart: addDays(p.date, -((dowOf(p.date) + 6) % 7)), today: p.date, time: p.time };
  }
  /* The draft for a week appears from Monday 8:00 AM Pacific on (so any later day of that week still gets one). */
  function draftDue(now) {
    var w = weekInfo(now);
    return !(w.today === w.weekStart && w.time < '08:00');
  }

  /* Events that touch the Monday-to-Sunday week and are not already over. */
  function eventsForWeek(events, weekStart, now) {
    var lib = L(), weekEnd = addDays(weekStart, 6), pn = lib.pacificNow(now);
    return lib.sortEvents(events.filter(function (e) {
      if (!lib.validDate(e.date)) return false;
      var last = lib.lastDay(e);
      return e.date <= weekEnd && last >= weekStart && !lib.isPast(e, pn);
    }));
  }

  function shortDay(date) { var p = L().dateParts(date); return p.month.slice(0, 3) + ' ' + p.day; }
  function dayHeading(date) { var p = L().dateParts(date); return p.dowLong + ', ' + p.month.slice(0, 3) + ' ' + p.day; }
  function runHeading(e) {
    var end = L().lastDay(e), a = L().dateParts(e.date), b = L().dateParts(end);
    return shortDay(e.date) + '–' + (a.monthKey === b.monthKey ? String(b.day) : shortDay(end));
  }

  /* The post: a heading, one line per event grouped by day, and the calendar link. Plain text (Facebook shows no formatting).
     An empty week gives ''. */
  function buildMessage(events, weekStart, link) {
    if (!events.length) return '';
    var lib = L(), weekEnd = addDays(weekStart, 6), a = lib.dateParts(weekStart), b = lib.dateParts(weekEnd);
    var range = a.monthKey === b.monthKey ? shortDay(weekStart) + '–' + b.day : shortDay(weekStart) + ' – ' + shortDay(weekEnd);
    var lines = ['This week at McMillin Farm (' + range + ')', ''], last = '';
    events.forEach(function (e) {
      var heading = lib.lastDay(e) !== e.date ? runHeading(e) : dayHeading(e.date);   // a run of days is one entry under its own dates
      if (heading !== last) { if (last) lines.push(''); lines.push(heading); last = heading; }
      var bits = [lib.fmtRange(e.start, e.end), e.cost].filter(Boolean);
      lines.push('• ' + e.title + (bits.length ? ' · ' + bits.join(' · ') : '') + (e.also ? ' (' + e.also + ')' : ''));
    });
    lines.push('', 'Details and the full calendar: ' + (link || DEFAULT_LINK));
    return lines.join('\n');
  }

  /* The draft for the current week, built from events.json's parsed contents. */
  function makeWeek(eventsRaw, now, link) {
    var w = weekInfo(now), list = eventsForWeek(L().cleanData(eventsRaw).events, w.weekStart, now);
    return { weekStart: w.weekStart, eventCount: list.length, message: buildMessage(list, w.weekStart, link) };
  }

  /* '2026-12-14' -> 'Dec 14 – Dec 20' */
  function weekLabel(weekStart) { return shortDay(weekStart) + ' – ' + shortDay(addDays(weekStart, 6)); }

  var api = { DEFAULT_LINK: DEFAULT_LINK, addDays: addDays, weekInfo: weekInfo, draftDue: draftDue, eventsForWeek: eventsForWeek, buildMessage: buildMessage, makeWeek: makeWeek, weekLabel: weekLabel };
  root.FacebookLib = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
