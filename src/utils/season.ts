import { useEffect, useState } from 'react';

const SEASON_ATTR = 'data-season';
const CHRISTMAS_VALUE = 'christmas';

/**
 * Returns true during the traditional Twelve Days of Christmas:
 * December 25 (Day 1) through January 5 (Day 12 / Twelfth Night), local time.
 * Reverts automatically at midnight entering January 6 (Epiphany).
 */
export function isTwelveDaysOfChristmas(date: Date = new Date()): boolean {
  const month = date.getMonth(); // 0 = Jan, 11 = Dec
  const day = date.getDate();
  return (month === 11 && day >= 25) || (month === 0 && day <= 5);
}

/**
 * Returns milliseconds until the next local midnight (plus a small cushion so
 * Date checks after the timer fires always land on the new calendar day).
 */
function msUntilNextLocalMidnight(now: Date = new Date()): number {
  const next = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
    250
  );
  // Clamp to setTimeout's safe 32-bit range and re-evaluate regularly if far out
  return Math.max(1000, Math.min(next.getTime() - now.getTime(), 24 * 60 * 60 * 1000));
}

/**
 * Tracks whether the app is currently inside the Twelve Days of Christmas window
 * and mirrors the result onto <html data-season="christmas">.
 * Automatically flips on Dec 25 and reverts at midnight entering Jan 6,
 * even if the tab stays open across midnight or wakes from sleep.
 */
export function useChristmasSeason(): boolean {
  const [isChristmas, setIsChristmas] = useState<boolean>(() =>
    typeof window !== 'undefined' ? isTwelveDaysOfChristmas() : false
  );

  useEffect(() => {
    const sync = () => {
      const active = isTwelveDaysOfChristmas();
      setIsChristmas(active);
      if (active) {
        document.documentElement.setAttribute(SEASON_ATTR, CHRISTMAS_VALUE);
      } else {
        document.documentElement.removeAttribute(SEASON_ATTR);
      }
    };

    sync();

    let timerId = 0;
    const scheduleNextCheck = () => {
      timerId = window.setTimeout(() => {
        sync();
        scheduleNextCheck();
      }, msUntilNextLocalMidnight());
    };
    scheduleNextCheck();

    const handleVisibilityOrFocus = () => {
      sync();
    };

    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    return () => {
      window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, []);

  return isChristmas;
}
