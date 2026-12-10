const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toBangkokDate(value: string | Date | number): Date | null {
  const ms =
    value instanceof Date
      ? value.getTime()
      : typeof value === 'number'
      ? value
      : Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + BANGKOK_OFFSET_MS);
}

/**
 * Formats a date string (YYYY-MM-DD, YYYY-MM-DDTHH:mm, ISO 8601), Date, or timestamp
 * into dd/mm/yyyy (Gregorian, Asia/Bangkok timezone).
 */
export function formatDateDDMMYYYY(value?: string | Date | number | null): string {
  if (value === undefined || value === null || value === '') return '';

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return '';

    const dateOnly = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnly) {
      return `${dateOnly[3]}/${dateOnly[2]}/${dateOnly[1]}`;
    }

    const localDt = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
    if (localDt) {
      return `${localDt[3]}/${localDt[2]}/${localDt[1]}`;
    }

    const alreadyDmy = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (alreadyDmy) {
      return `${pad2(Number(alreadyDmy[1]))}/${pad2(Number(alreadyDmy[2]))}/${alreadyDmy[3]}`;
    }
  }

  const shifted = toBangkokDate(value);
  if (!shifted) return typeof value === 'string' ? value : '';
  return `${pad2(shifted.getUTCDate())}/${pad2(shifted.getUTCMonth() + 1)}/${shifted.getUTCFullYear()}`;
}

/**
 * Formats time into 24-hour HH:mm (Asia/Bangkok timezone).
 */
export function formatTimeHHMM(value?: string | Date | number | null): string {
  if (value === undefined || value === null || value === '') return '';

  if (typeof value === 'string') {
    const trimmed = value.trim();
    const localDt = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
    if (localDt) {
      return `${localDt[4]}:${localDt[5]}`;
    }
  }

  const shifted = toBangkokDate(value);
  if (!shifted) return '';
  return `${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`;
}

/**
 * Formats a date & time into "dd/mm/yyyy HH:mm" (Asia/Bangkok timezone).
 */
export function formatDateTimeDDMMYYYY(value?: string | Date | number | null): string {
  const datePart = formatDateDDMMYYYY(value);
  if (!datePart) return '';
  const timePart = formatTimeHHMM(value);
  return timePart ? `${datePart} ${timePart}` : datePart;
}

/**
 * Formats campaign event schedule for UI cards and badges using dd/mm/yyyy.
 */
export function formatCampaignDateDisplay(
  camp: {
    eventDate?: string;
    startAt?: string;
    endAt?: string;
    eventStartAt?: string;
  },
  fallback = 'ตามกำหนดการ'
): string {
  const rawEventDate = camp.eventDate?.trim() || '';
  if (/\b\d{1,2}\/\d{1,2}\/\d{4}\b/.test(rawEventDate)) {
    return rawEventDate.replace(
      /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g,
      (_, d, m, y) => `${pad2(Number(d))}/${pad2(Number(m))}/${y}`
    );
  }

  const startIso = camp.startAt || camp.eventStartAt;
  if (startIso) {
    const startDate = formatDateDDMMYYYY(startIso);
    const startTime = formatTimeHHMM(startIso);
    if (startDate) {
      if (camp.endAt) {
        const endDate = formatDateDDMMYYYY(camp.endAt);
        const endTime = formatTimeHHMM(camp.endAt);
        if (endDate && endDate === startDate && startTime && endTime) {
          return `${startDate} · ${startTime} - ${endTime} น.`;
        }
        if (endDate) {
          return `${startDate}${startTime ? ` ${startTime}` : ''} – ${endDate}${
            endTime ? ` ${endTime}` : ''
          }`;
        }
      }
      return startTime ? `${startDate} · ${startTime} น.` : startDate;
    }
  }

  if (rawEventDate) {
    return rawEventDate.replace(
      /\b(\d{4})-(\d{2})-(\d{2})\b/g,
      (_, y, m, d) => `${d}/${m}/${y}`
    );
  }

  return fallback;
}

const thaiShortDateFormatter = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

/**
 * Short Thai date for public cards, e.g. "20 ธ.ค. 2569" (Asia/Bangkok,
 * Buddhist year). Easier for everyday readers than dd/mm/yyyy.
 */
export function formatThaiShortDate(value?: string | Date | number | null): string {
  if (value === undefined || value === null || value === '') return '';
  const ms =
    value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms)) return typeof value === 'string' ? value : '';
  return thaiShortDateFormatter.format(new Date(ms));
}

/** Short Thai date with time, e.g. "20 ธ.ค. 2569 09:00 น.". */
export function formatThaiShortDateTime(value?: string | Date | number | null): string {
  const datePart = formatThaiShortDate(value);
  if (!datePart) return '';
  const timePart = formatTimeHHMM(value);
  return timePart ? `${datePart} ${timePart} น.` : datePart;
}

/**
 * Event start-end range in short Thai:
 * same day "20 ธ.ค. 2569 เวลา 09:00-12:00 น.",
 * across days "20 ธ.ค. 2569 09:00 น. ถึง 21 ธ.ค. 2569 12:00 น.".
 */
export function formatThaiShortDateRange(
  start?: string | Date | number | null,
  end?: string | Date | number | null
): string {
  if (!start) return formatThaiShortDate(end);
  if (!end) return formatThaiShortDate(start);
  const startDay = toBangkokDayKey(start);
  const endDay = toBangkokDayKey(end);
  if (startDay && startDay === endDay) {
    const startTime = formatTimeHHMM(start);
    const endTime = formatTimeHHMM(end);
    const datePart = formatThaiShortDate(start);
    if (startTime && endTime) return `${datePart} เวลา ${startTime}-${endTime} น.`;
    return datePart;
  }
  return `${formatThaiShortDateTime(start)} ถึง ${formatThaiShortDateTime(end)}`;
}

/**
 * Returns YYYY-MM-DD in Asia/Bangkok for grouping messages/logs by day.
 */
export function toBangkokDayKey(value?: string | Date | number | null): string {
  if (!value) return '';
  const shifted = toBangkokDate(value);
  if (!shifted) return '';
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

/**
 * Converts a UTC ISO string into "YYYY-MM-DDTHH:mm" in Asia/Bangkok for HTML datetime-local inputs.
 */
export function toBangkokDateTimeLocalInput(iso?: string | null): string {
  if (!iso) return '';
  const shifted = toBangkokDate(iso);
  if (!shifted) return '';
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}T${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`;
}

/**
 * Converts a "YYYY-MM-DDTHH:mm" local Bangkok string into a UTC ISO string.
 */
export function fromBangkokDateTimeLocalInput(localStr?: string | null): string {
  if (!localStr) return '';
  const match = localStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) {
    const parsed = Date.parse(localStr);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : '';
  }
  const utcMs =
    Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6] || '0')
    ) - BANGKOK_OFFSET_MS;
  return new Date(utcMs).toISOString();
}

