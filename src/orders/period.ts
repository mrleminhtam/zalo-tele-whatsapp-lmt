import { normalize } from './parser.js';

/** Ngày dạng số yyyymmdd để so sánh. */
export type DayNum = number;

export interface Period {
  /** Mã ngắn dùng trong callback_data: td yd wk pw mo pm yr py all r<from>-<to> */
  code: string;
  label: string;
  /** Biên (bao gồm), null = không giới hạn */
  from: DayNum | null;
  to: DayNum | null;
}

export const dayNum = (y: number, m: number, d: number): DayNum => y * 10000 + m * 100 + d;
export const dayNumOfLocal = (d: Date): DayNum => dayNum(d.getFullYear(), d.getMonth() + 1, d.getDate());
export const dayNumOfUtc = (d: Date): DayNum => dayNum(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());

function fmtDay(n: DayNum): string {
  const y = Math.floor(n / 10000);
  const m = Math.floor((n % 10000) / 100);
  const d = n % 100;
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}
export function isoDay(n: DayNum): string {
  return fmtDay(n).split('/').reverse().join('-');
}

function validDay(y: number, m: number, d: number): boolean {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}
function lastDayOfMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
function addDays(d: Date, n: number): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() + n);
  return x;
}

function range(code: string, label: string, from: DayNum, to: DayNum): Period {
  return { code, label, from, to };
}
function custom(from: DayNum, to: DayNum): Period {
  const label = from === to ? fmtDay(from) : `${fmtDay(from)} – ${fmtDay(to)}`;
  return range(`r${from}-${to}`, label, from, to);
}

/** Giải mã `code` (từ nút bấm) thành khoảng thời gian. */
export function periodFromCode(code: string, now: Date = new Date()): Period | null {
  const y = now.getFullYear();
  const mo = now.getMonth() + 1;
  switch (code) {
    case 'td': return range('td', `Hôm nay (${fmtDay(dayNumOfLocal(now))})`, dayNumOfLocal(now), dayNumOfLocal(now));
    case 'yd': {
      const d = dayNumOfLocal(addDays(now, -1));
      return range('yd', `Hôm qua (${fmtDay(d)})`, d, d);
    }
    case 'wk':
    case 'pw': {
      const dow = (now.getDay() + 6) % 7; // Thứ 2 = 0
      const mon = addDays(now, -dow - (code === 'pw' ? 7 : 0));
      const sun = addDays(mon, 6);
      const label = `${code === 'wk' ? 'Tuần này' : 'Tuần trước'} (${fmtDay(dayNumOfLocal(mon))} – ${fmtDay(dayNumOfLocal(sun))})`;
      return range(code, label, dayNumOfLocal(mon), dayNumOfLocal(sun));
    }
    case 'mo':
    case 'pm': {
      let yy = y, mm = mo;
      if (code === 'pm') { mm -= 1; if (mm === 0) { mm = 12; yy -= 1; } }
      return range(code, `${code === 'mo' ? 'Tháng này' : 'Tháng trước'} (${String(mm).padStart(2, '0')}/${yy})`,
        dayNum(yy, mm, 1), dayNum(yy, mm, lastDayOfMonth(yy, mm)));
    }
    case 'yr':
    case 'py': {
      const yy = code === 'yr' ? y : y - 1;
      return range(code, `${code === 'yr' ? 'Năm nay' : 'Năm trước'} (${yy})`, dayNum(yy, 1, 1), dayNum(yy, 12, 31));
    }
    case 'all': return { code: 'all', label: 'Tất cả', from: null, to: null };
  }
  const m = code.match(/^r(\d{8})-(\d{8})$/);
  if (m) return custom(Number(m[1]), Number(m[2]));
  return null;
}

const WORDS: Record<string, string> = {
  '': 'td', homnay: 'td', nay: 'td', ngay: 'td', today: 'td',
  homqua: 'yd', qua: 'yd', yesterday: 'yd',
  tuan: 'wk', tuannay: 'wk', week: 'wk',
  tuantruoc: 'pw', tuanqua: 'pw',
  thang: 'mo', thangnay: 'mo', month: 'mo',
  thangtruoc: 'pm', thangqua: 'pm',
  nam: 'yr', namnay: 'yr', year: 'yr',
  namtruoc: 'py', namqua: 'py',
  all: 'all', tatca: 'all', het: 'all',
};

/**
 * Đọc tham số sau /order:
 *   (trống) | homnay | homqua | tuan | tuantruoc | thang | thangtruoc | nam | namtruoc | all
 *   12.11 | 12.11.2026 | 01.11-12.11 | 01.11.2026-30.11.2026
 *   thang 10 | thang 10.2026 | 10.2026 | nam 2025
 * Trả về null nếu không hiểu.
 */
export function parsePeriodArgs(args: string, now: Date = new Date()): Period | null {
  const s = normalize(args).replace(/\s+/g, '').replace(/\//g, '.').replace(/(?:->|→|–|—|den)/g, '-');
  if (s in WORDS) return periodFromCode(WORDS[s], now);

  const y = now.getFullYear();
  const yearOf = (raw: string | undefined) => (raw ? (raw.length <= 2 ? 2000 + Number(raw) : Number(raw)) : y);

  let m = s.match(/^(?:thang)?(\d{1,2})\.(\d{4})$/) ?? s.match(/^thang(\d{1,2})$/);
  if (m) {
    const mm = Number(m[1]);
    const yy = m[2] ? Number(m[2]) : y;
    if (mm < 1 || mm > 12) return null;
    const p = custom(dayNum(yy, mm, 1), dayNum(yy, mm, lastDayOfMonth(yy, mm)));
    return { ...p, label: `Tháng ${String(mm).padStart(2, '0')}/${yy}` };
  }
  m = s.match(/^nam(\d{4})$/);
  if (m) {
    const yy = Number(m[1]);
    return { ...custom(dayNum(yy, 1, 1), dayNum(yy, 12, 31)), label: `Năm ${yy}` };
  }

  const day = '(\\d{1,2})\\.(\\d{1,2})(?:\\.(\\d{2,4}))?';
  const toNum = (d: string, mo: string, yr: string | undefined): DayNum | null => {
    const yy = yearOf(yr);
    return validDay(yy, Number(mo), Number(d)) ? dayNum(yy, Number(mo), Number(d)) : null;
  };
  m = s.match(new RegExp(`^${day}-${day}$`));
  if (m) {
    const a = toNum(m[1], m[2], m[3]);
    const b = toNum(m[4], m[5], m[6]);
    if (a === null || b === null || a > b) return null;
    return custom(a, b);
  }
  m = s.match(new RegExp(`^${day}$`));
  if (m) {
    const a = toNum(m[1], m[2], m[3]);
    return a === null ? null : custom(a, a);
  }
  return null;
}
