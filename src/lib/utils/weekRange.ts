/**
 * Helper to calculate calendar week boundaries (Sunday 00:00:00 to Saturday 23:59:59).
 * Used for cumulative weekly extra hours cap calculation and validation in Iraq/KRG academic calendar.
 */

import { getUniversityWeekBounds, type UniversityWeekBounds } from '@/lib/utils';

export interface WeekRange {
  startDate: string; // YYYY-MM-DD (Sunday)
  endDate: string;   // YYYY-MM-DD (Saturday)
  startDateTime: Date;
  endDateTime: Date;
  label: string;
}

/**
 * Given a request date (Date object or YYYY-MM-DD string),
 * returns the start (Sunday) and end (Saturday) of that calendar week.
 */
export function getWeekRange(dateInput: Date | string): WeekRange {
  const bounds = getUniversityWeekBounds(dateInput);
  return {
    startDate: bounds.startDate,
    endDate: bounds.endDate,
    startDateTime: bounds.weekStart,
    endDateTime: bounds.weekEnd,
    label: bounds.label,
  };
}

export { getUniversityWeekBounds, type UniversityWeekBounds };
