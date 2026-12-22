/**
 * Static Chinese cultural almanac content for the ink-wash UI.
 * Purely decorative, deterministic by date, no external resources or network.
 */

const CHINESE_DIGITS = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;

export function chineseNumber(value: number): string {
  const text = String(Math.trunc(Math.abs(value)));
  return [...text].map((digit) => CHINESE_DIGITS[Number(digit)] ?? digit).join('');
}

function chineseOrdinal(value: number): string {
  if (value <= 10) {
    return value === 10 ? '十' : (CHINESE_DIGITS[value] ?? String(value));
  }
  if (value < 20) {
    return `十${CHINESE_DIGITS[value - 10] ?? ''}`;
  }
  const tens = Math.floor(value / 10);
  const ones = value % 10;
  return `${CHINESE_DIGITS[tens] ?? ''}十${ones === 0 ? '' : (CHINESE_DIGITS[ones] ?? '')}`;
}

export function chineseDate(date: Date): string {
  const year = chineseNumber(date.getFullYear());
  const month = chineseOrdinal(date.getMonth() + 1);
  const day = chineseOrdinal(date.getDate());
  return `${year}年${month}月${day}日`;
}

const SEASON_LABELS = [
  '孟春',
  '仲春',
  '季春',
  '孟夏',
  '仲夏',
  '季夏',
  '孟秋',
  '仲秋',
  '季秋',
  '孟冬',
  '仲冬',
  '季冬',
] as const;

const MONTH_ALIASES = [
  '正月',
  '杏月',
  '桃月',
  '槐月',
  '榴月',
  '荷月',
  '兰月',
  '桂月',
  '菊月',
  '露月',
  '葭月',
  '腊月',
] as const;

const MONTH_SOLAR_TERMS: readonly (readonly [string, string])[] = [
  ['小寒', '大寒'],
  ['立春', '雨水'],
  ['惊蛰', '春分'],
  ['清明', '谷雨'],
  ['立夏', '小满'],
  ['芒种', '夏至'],
  ['小暑', '大暑'],
  ['立秋', '处暑'],
  ['白露', '秋分'],
  ['寒露', '霜降'],
  ['立冬', '小雪'],
  ['大雪', '冬至'],
];

const VERSES: readonly { line: string; source: string }[] = [
  { line: '莫听穿林打叶声，何妨吟啸且徐行。', source: '苏轼《定风波》' },
  { line: '行到水穷处，坐看云起时。', source: '王维《终南别业》' },
  { line: '采菊东篱下，悠然见南山。', source: '陶渊明《饮酒》' },
  { line: '清风徐来，水波不兴。', source: '苏轼《赤壁赋》' },
  { line: '人间有味是清欢。', source: '苏轼《浣溪沙》' },
  { line: '落花无言，人淡如菊。', source: '司空图《二十四诗品》' },
  { line: '山中何事？松花酿酒，春水煎茶。', source: '张可久《人月圆》' },
  { line: '此心安处是吾乡。', source: '苏轼《定风波》' },
  { line: '岁月不居，时节如流。', source: '孔融《论盛孝章书》' },
  { line: '人生天地间，忽如远行客。', source: '《古诗十九首》' },
  { line: '小舟从此逝，江海寄余生。', source: '苏轼《临江仙》' },
  { line: '纸上得来终觉浅，绝知此事要躬行。', source: '陆游《冬夜读书示子聿》' },
];

export type Almanac = {
  season: string;
  monthAlias: string;
  solarTerm: string;
  verse: string;
  verseSource: string;
};

export function dayOfYear(date: Date): number {
  const start = Date.UTC(date.getFullYear(), 0, 1);
  const current = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.floor((current - start) / 86_400_000) + 1;
}

export function almanacFor(date: Date): Almanac {
  const monthIndex = date.getMonth();
  const terms = MONTH_SOLAR_TERMS[monthIndex] ?? ['四时', '安住'];
  const [first, second] = terms;
  // Approximate which half of the month a solar term falls in.
  const term = date.getDate() <= 15 ? (first ?? '四时') : (second ?? '安住');
  const verse = VERSES[(dayOfYear(date) - 1) % VERSES.length] ?? VERSES[0]!;
  return {
    season: SEASON_LABELS[monthIndex] ?? '四季',
    monthAlias: MONTH_ALIASES[monthIndex] ?? '岁时',
    solarTerm: term,
    verse: verse.line,
    verseSource: verse.source,
  };
}
