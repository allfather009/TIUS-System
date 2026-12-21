/**
 * Canonical Currency Conversion and Formatting Utility
 * 
 * Rules:
 * 1. Base Currency in Database: All monetary amounts (rates, gross calculations, snapshots)
 *    are canonically stored in IQD.
 * 2. Exchange Rate: System settings store exchange_rate per $100 USD (e.g., 152,000 IQD).
 *    iqdPerUsd = exchange_rate >= 5000 ? exchange_rate / 100 : exchange_rate (default: 1520).
 * 3. Conversion:
 *    - In IQD mode: amountInIQD is displayed directly (never multiplied by exchange rate).
 *    - In USD mode: amountInIQD / iqdPerUsd is displayed.
 * 4. Split Cash Disbursal:
 *    - In USD mode, physical cash payouts are disbursed in $100 USD banknotes + remainder in IQD.
 */

export function getIqdPerUsd(exchangeRate?: number | null): number {
  if (!exchangeRate || isNaN(Number(exchangeRate))) return 1520;
  const num = Number(exchangeRate);
  if (num >= 5000) return num / 100;
  if (num >= 500) return num;
  return 1520;
}

export function roundUsd(usdAmount: number): number {
  const rounded = Math.round((Number(usdAmount) || 0) * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Configurable IQD Ceiling Rounding Helper
 * Rounds any positive IQD amount UP (ceiling) to the next banknote step
 * (e.g., 250, 500, or 1,000 IQD). Physical Iraqi cash in circulation has 250 IQD as minimum denomination.
 */
export function roundUpToStepIQD(rawIQD: number, step: number = 250): number {
  const wholeIQD = Math.round(Number(rawIQD) || 0);
  if (wholeIQD <= 0) return 0;
  const safeStep = step > 0 ? Math.round(step) : 250;
  return Math.ceil(wholeIQD / safeStep) * safeStep;
}

/**
 * 4-State 250 IQD Ceiling Rounding Helper
 * Rounds any non-zero IQD amount UP (ceiling) to the next 250 IQD banknote step
 * (250, 500, 750, 1,000 IQD).
 */
export function roundUpTo250IQD(rawIQD: number): number {
  return roundUpToStepIQD(rawIQD, 250);
}

export function convertFromBaseIQD(
  amountInIQD: number,
  targetCurrency: 'USD' | 'IQD' = 'IQD',
  exchangeRate?: number | null
): number {
  const raw = Number(amountInIQD) || 0;
  if (targetCurrency === 'IQD') {
    return raw;
  }
  const iqdPerUsd = getIqdPerUsd(exchangeRate);
  return iqdPerUsd > 0 ? roundUsd(raw / iqdPerUsd) : raw;
}

export function formatCurrencyAmount(
  amountInIQD: number,
  targetCurrency: 'USD' | 'IQD' = 'IQD',
  exchangeRate?: number | null,
  options?: { showCurrencySuffix?: boolean; showSymbol?: boolean }
): string {
  const raw = Number(amountInIQD) || 0;
  const showSuffix = options?.showCurrencySuffix ?? false;
  const iqdPerUsd = getIqdPerUsd(exchangeRate);

  if (targetCurrency === 'IQD') {
    const iqdVal = Math.round(raw);
    const formatted = iqdVal.toLocaleString('en-US');
    return showSuffix ? `${formatted} IQD` : `${formatted} IQD`;
  }

  const usd = iqdPerUsd > 0 ? roundUsd(raw / iqdPerUsd) : 0;
  const formattedUsd = `$${usd.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  return showSuffix ? `${formattedUsd} USD` : formattedUsd;
}

export function formatHourlyRate(
  rateInIQD: number,
  targetCurrency: 'USD' | 'IQD' = 'IQD',
  exchangeRate?: number | null
): string {
  const raw = Number(rateInIQD) || 0;
  const iqdPerUsd = getIqdPerUsd(exchangeRate);
  if (targetCurrency === 'IQD') {
    const iqdVal = Math.round(raw);
    return `${iqdVal.toLocaleString('en-US')} IQD / hr`;
  }
  const usd = iqdPerUsd > 0 ? roundUsd(raw / iqdPerUsd) : 0;
  return `$${usd.toFixed(2)} / hr`;
}

export interface SplitCashPayout {
  hundredsUSD: number;
  remainderUSD: number;
  remainderIQD: number;
  totalUSD: number;
  totalIQD: number;
  isSplit: boolean;
  isOnlyUSD: boolean;
  isOnlyIQD: boolean;
  usdPortionFormatted: string;
  iqdPortionFormatted: string;
  formattedDisplay: string;
  exactUSDFormatted: string;
  primaryAmount: string;
  secondaryAmount: string;
}

/**
 * Formats physical cash payout splitting into $100 USD banknotes + remaining cash in IQD.
 * 
 * Case A: Exact Multiple of $100 -> "$1,200"
 * Case B: Both $100 bills and remainder -> "$1,200 + 61,000 IQD"
 * Case C: Under $100 -> "66,000 IQD" (with optional ($43.42 USD) sublabel)
 */
export function formatSplitCashPayout(
  amountInIQD: number,
  targetCurrency: 'USD' | 'IQD' = 'USD',
  exchangeRate?: number | null,
  roundingStep: number = 250
): SplitCashPayout {
  const rawIqd = Math.max(0, Number(amountInIQD) || 0);
  const iqdPerUsd = getIqdPerUsd(exchangeRate);
  const totalUSD = iqdPerUsd > 0 ? roundUsd(rawIqd / iqdPerUsd) : 0;
  const exactUSDFormatted = `$${totalUSD.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

  // If in IQD base currency mode, physical disbursal is strictly in Iraqi Dinar
  if (targetCurrency === 'IQD') {
    const formattedIQD = `${Math.round(rawIqd).toLocaleString('en-US')} IQD`;
    return {
      hundredsUSD: 0,
      remainderUSD: 0,
      remainderIQD: Math.round(rawIqd),
      totalUSD,
      totalIQD: rawIqd,
      isSplit: false,
      isOnlyUSD: false,
      isOnlyIQD: true,
      usdPortionFormatted: '$0',
      iqdPortionFormatted: formattedIQD,
      formattedDisplay: formattedIQD,
      exactUSDFormatted,
      primaryAmount: formattedIQD,
      secondaryAmount: '',
    };
  }

  // In USD base currency mode, physical cash payouts can only be disbursed in $100 bills
  // and any remainder between $0.01 and $99.99 is disbursed in IQD.
  const hundredsUSD = Math.floor((totalUSD + 0.0001) / 100) * 100;
  const remainderUSD = roundUsd(Math.max(0, totalUSD - hundredsUSD));

  // Case A: Exact Multiple of $100 (remainder < $0.01 and hundreds > 0)
  if (hundredsUSD > 0 && remainderUSD < 0.01) {
    const formattedUSD = `$${hundredsUSD.toLocaleString('en-US')}`;
    return {
      hundredsUSD,
      remainderUSD: 0,
      remainderIQD: 0,
      totalUSD,
      totalIQD: rawIqd,
      isSplit: false,
      isOnlyUSD: true,
      isOnlyIQD: false,
      usdPortionFormatted: formattedUSD,
      iqdPortionFormatted: '0 IQD',
      formattedDisplay: formattedUSD,
      exactUSDFormatted,
      primaryAmount: `${exactUSDFormatted} USD`,
      secondaryAmount: '',
    };
  }

  // Case B: Has Both $100 Bills AND Remainder between $0.01 and $99.99
  if (hundredsUSD >= 100 && remainderUSD >= 0.01) {
    const rawRemainderIQD = remainderUSD * iqdPerUsd;
    let roundedRemainderIQD = roundUpToStepIQD(rawRemainderIQD, roundingStep);

    let finalHundredsUSD = hundredsUSD;
    if (roundedRemainderIQD >= Math.round(100 * iqdPerUsd)) {
      finalHundredsUSD += 100;
      roundedRemainderIQD = 0;
    }

    const formattedUSD = `$${finalHundredsUSD.toLocaleString('en-US')}`;
    const formattedIQD = `${roundedRemainderIQD.toLocaleString('en-US')} IQD`;
    const formattedDisplay = roundedRemainderIQD > 0 ? `${formattedUSD} + ${formattedIQD}` : formattedUSD;

    return {
      hundredsUSD: finalHundredsUSD,
      remainderUSD: roundedRemainderIQD === 0 ? 0 : remainderUSD,
      remainderIQD: roundedRemainderIQD,
      totalUSD,
      totalIQD: rawIqd,
      isSplit: roundedRemainderIQD > 0,
      isOnlyUSD: roundedRemainderIQD === 0,
      isOnlyIQD: false,
      usdPortionFormatted: formattedUSD,
      iqdPortionFormatted: formattedIQD,
      formattedDisplay,
      exactUSDFormatted,
      primaryAmount: `${exactUSDFormatted} USD`,
      secondaryAmount: roundedRemainderIQD > 0 ? `(${formattedDisplay})` : '',
    };
  }

  // Case C: Total payout is under $100 (hundredsUSD === 0)
  const under100Iqd = roundUpToStepIQD(rawIqd, roundingStep);

  // If rounding pushed remainder to full $100 bill
  if (under100Iqd >= Math.round(100 * iqdPerUsd)) {
    const formattedUSD = '$100';
    return {
      hundredsUSD: 100,
      remainderUSD: 0,
      remainderIQD: 0,
      totalUSD,
      totalIQD: rawIqd,
      isSplit: false,
      isOnlyUSD: true,
      isOnlyIQD: false,
      usdPortionFormatted: formattedUSD,
      iqdPortionFormatted: '0 IQD',
      formattedDisplay: formattedUSD,
      exactUSDFormatted,
      primaryAmount: '$100.00 USD',
      secondaryAmount: '',
    };
  }

  const formattedIQD = `${under100Iqd.toLocaleString('en-US')} IQD`;

  return {
    hundredsUSD: 0,
    remainderUSD: totalUSD,
    remainderIQD: under100Iqd,
    totalUSD,
    totalIQD: rawIqd,
    isSplit: false,
    isOnlyUSD: false,
    isOnlyIQD: true,
    usdPortionFormatted: '$0',
    iqdPortionFormatted: formattedIQD,
    formattedDisplay: formattedIQD,
    exactUSDFormatted,
    primaryAmount: `${exactUSDFormatted} USD`,
    secondaryAmount: `(${formattedIQD})`,
  };
}

export function formatSplitCashDisplay(
  amountInIQD: number,
  targetCurrency: 'USD' | 'IQD' = 'USD',
  exchangeRate?: number | null,
  roundingStep: number = 250
): string {
  return formatSplitCashPayout(amountInIQD, targetCurrency, exchangeRate, roundingStep).formattedDisplay;
}
