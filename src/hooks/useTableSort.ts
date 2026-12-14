'use client';

import { useState, useMemo, useCallback, useEffect } from 'react';

export type SortDirection = 'asc' | 'desc';

export interface SortConfig<K extends string = string> {
  key: K;
  direction: SortDirection;
}

export type SortValueType = 'string' | 'number' | 'date';
export type SortPrimitive = string | number | Date | null | undefined;

export interface SortColumnDescriptor<T> {
  accessor?: (row: T) => SortPrimitive;
  /** Optional secondary tie-breaker accessor (used when primary values are equal, e.g. created_at for same-day rows). */
  tieBreaker?: (row: T) => SortPrimitive;
  /** Optional explicit direction for the tie-breaker (defaults to the active sort direction). */
  tieBreakerDirection?: SortDirection;
  /** Optional explicit type for the tie-breaker. */
  tieBreakerType?: SortValueType;
  compare?: (a: T, b: T) => number;
  type?: SortValueType;
  /** First direction applied when user clicks an inactive column. Defaults to 'asc' for strings and 'desc' for numbers/dates. */
  initialDirection?: SortDirection;
}

export type SortComparatorsMap<T, K extends string> = Record<
  K,
  SortColumnDescriptor<T> | ((row: T) => SortPrimitive)
>;

export interface UseTableSortOptions<T, K extends string> {
  data: T[];
  defaultSort: SortConfig<NoInfer<K>>;
  comparators: SortComparatorsMap<T, K>;
  /** Optional callback triggered whenever the user changes or resets sort (e.g. reset pagination to page 1). */
  onSortChange?: () => void;
}

export interface UseTableSortResult<T, K extends string> {
  sortedData: T[];
  sortConfig: SortConfig<K>;
  isDefaultSort: boolean;
  requestSort: (key: K) => void;
  resetSort: () => void;
}

function isEmptySortValue(val: SortPrimitive): boolean {
  if (val === null || val === undefined) return true;
  if (typeof val === 'string') return val.trim().length === 0;
  if (typeof val === 'number') return Number.isNaN(val);
  if (val instanceof Date) return Number.isNaN(val.getTime());
  return false;
}

function toTimestamp(val: SortPrimitive): number {
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return Number.NaN;
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return Date.parse(`${trimmed}T00:00:00Z`);
    }
    return Date.parse(trimmed);
  }
  return Number.NaN;
}

function inferType(a: SortPrimitive, b: SortPrimitive): SortValueType {
  if (a instanceof Date || b instanceof Date) return 'date';
  if (typeof a === 'number' && typeof b === 'number') return 'number';
  return 'string';
}

export function comparePrimitives(
  a: SortPrimitive,
  b: SortPrimitive,
  direction: SortDirection,
  explicitType?: SortValueType
): number {
  const aEmpty = isEmptySortValue(a);
  const bEmpty = isEmptySortValue(b);

  // Always push null, undefined, or empty values to the bottom regardless of direction
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  const type = explicitType || inferType(a, b);
  let cmp = 0;

  if (type === 'number') {
    const numA = Number(a);
    const numB = Number(b);
    const nanA = Number.isNaN(numA);
    const nanB = Number.isNaN(numB);
    if (nanA && nanB) return 0;
    if (nanA) return 1;
    if (nanB) return -1;
    cmp = numA - numB;
  } else if (type === 'date') {
    const tsA = toTimestamp(a);
    const tsB = toTimestamp(b);
    const nanA = Number.isNaN(tsA);
    const nanB = Number.isNaN(tsB);
    if (nanA && nanB) return 0;
    if (nanA) return 1;
    if (nanB) return -1;
    cmp = tsA - tsB;
  } else {
    cmp = String(a)
      .trim()
      .localeCompare(String(b).trim(), undefined, {
        sensitivity: 'base',
        numeric: true,
      });
  }

  return direction === 'asc' ? cmp : -cmp;
}

function normalizeDescriptor<T>(
  entry: SortColumnDescriptor<T> | ((row: T) => SortPrimitive) | undefined
): SortColumnDescriptor<T> {
  if (!entry) return {};
  if (typeof entry === 'function') {
    return { accessor: entry };
  }
  return entry;
}

function getInitialDirectionForColumn<T>(descriptor: SortColumnDescriptor<T>): SortDirection {
  if (descriptor.initialDirection) return descriptor.initialDirection;
  if (descriptor.type === 'number' || descriptor.type === 'date') return 'desc';
  return 'asc';
}

/**
 * Reusable client-side table sorting hook with typed comparisons, null-last ordering,
 * smart default sorting, and clean 3-state cycling (initial -> opposite -> default).
 */
export function useTableSort<T, K extends string>({
  data,
  defaultSort,
  comparators,
  onSortChange,
}: UseTableSortOptions<T, K>): UseTableSortResult<T, K> {
  const [userSort, setUserSort] = useState<SortConfig<K> | null>(null);

  // Reset user override whenever the contextual default sort changes (e.g. switching queue tabs)
  useEffect(() => {
    setUserSort(null);
  }, [defaultSort.key, defaultSort.direction]);

  const sortConfig: SortConfig<K> = userSort ?? defaultSort;
  const isDefaultSort = userSort === null;

  const requestSort = useCallback(
    (key: K) => {
      const descriptor = normalizeDescriptor(comparators[key]);
      const firstDir = getInitialDirectionForColumn(descriptor);
      const secondDir: SortDirection = firstDir === 'asc' ? 'desc' : 'asc';

      setUserSort((prev) => {
        // Clicking the currently active default column flips immediately to opposite direction, then restores default
        if (prev === null) {
          if (key === defaultSort.key) {
            return {
              key,
              direction: defaultSort.direction === 'asc' ? 'desc' : 'asc',
            };
          }
          return { key, direction: firstDir };
        }

        if (prev.key !== key) {
          return { key, direction: firstDir };
        }

        // Same column clicked again:
        if (key === defaultSort.key) {
          // Was flipped away from default -> restore default
          return null;
        }

        if (prev.direction === firstDir) {
          return { key, direction: secondDir };
        }

        // Completed full cycle (firstDir -> secondDir -> default)
        return null;
      });

      onSortChange?.();
    },
    [comparators, defaultSort.key, defaultSort.direction, onSortChange]
  );

  const resetSort = useCallback(() => {
    setUserSort(null);
    onSortChange?.();
  }, [onSortChange]);

  const sortedData = useMemo(() => {
    if (!data || data.length <= 1) return data;

    const descriptor = normalizeDescriptor(comparators[sortConfig.key]);
    const dir = sortConfig.direction;

    return [...data].sort((a, b) => {
      if (descriptor.compare) {
        const customCmp = descriptor.compare(a, b);
        if (customCmp !== 0) {
          return dir === 'asc' ? customCmp : -customCmp;
        }
      } else if (descriptor.accessor) {
        const primary = comparePrimitives(
          descriptor.accessor(a),
          descriptor.accessor(b),
          dir,
          descriptor.type
        );
        if (primary !== 0) return primary;
      }

      if (descriptor.tieBreaker) {
        return comparePrimitives(
          descriptor.tieBreaker(a),
          descriptor.tieBreaker(b),
          descriptor.tieBreakerDirection ?? dir,
          descriptor.tieBreakerType ?? (descriptor.type === 'date' ? 'date' : undefined)
        );
      }

      return 0;
    });
  }, [data, comparators, sortConfig.key, sortConfig.direction]);

  return {
    sortedData,
    sortConfig,
    isDefaultSort,
    requestSort,
    resetSort,
  };
}
