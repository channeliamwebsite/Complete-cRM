import type { jsPDF } from 'jspdf';
import type { RegistrationCategory } from '../types/crm';

/**
 * SHEPOWER 2027 LANYARD BADGE DESIGN
 * ==================================
 * One vertical badge layout used for every badge the CRM produces (single
 * download, desk print, scanner reprint and bulk A4 sheets). Only the colour
 * theme changes, and it is chosen from the attendee's category, never per
 * attendee.
 *
 * Geometry is drawn on a 105 × 148 mm reference card (A6, the standard event
 * lanyard size) and scaled uniformly to the target size. All text stays inside
 * an 8 mm safe margin (reference units). With `bleedMm` the backgrounds run
 * into the bleed and crop marks are drawn outside it, for print-shop output.
 *
 * This module is pure (no store, no DOM) so it can be rendered and tested
 * outside the app.
 */

export const BADGE_NAVY = '#14233F';
export const BADGE_CREAM = '#FBF7EF';
const MUTED = '#4A5568';

export interface BadgeTheme {
  /** Theme name shown in the badge studio. */
  name: string;
  /** Primary colour: header, category banner, front wave. */
  banner: string;
  /** Text colour on the primary colour (the ShePower logo stays white). */
  onBanner: string;
  /** Accent colour: middle wave. */
  accent: string;
  /** Soft tint: back wave and QR frame. */
  tint: string;
  /** Contrast-safe version of the primary colour for small text on cream. */
  ink: string;
}

/** The three ShePower 2027 templates. Other categories derive a theme from their template colour. */
export const BADGE_THEMES_2027: Partial<Record<RegistrationCategory, BadgeTheme>> = {
  Delegate: { name: 'Ocean Blue', banner: '#0B6E99', onBanner: '#FFFFFF', accent: '#6FBCE0', tint: '#D3EAF5', ink: '#0B6E99' },
  Speaker: { name: 'Elegant Pink', banner: '#C8457A', onBanner: '#FFFFFF', accent: '#EE9DBE', tint: '#FADDE9', ink: '#B23A6B' },
  Media: { name: 'Warm Yellow', banner: '#EBA51E', onBanner: BADGE_NAVY, accent: '#F7CF6B', tint: '#FCEFC8', ink: '#8F5F00' },
};

function mix(hex: string, white: number): string {
  const [r, g, b] = rgb(hex);
  const m = (c: number) => Math.round(c + (255 - c) * white).toString(16).padStart(2, '0');
  return `#${m(r)}${m(g)}${m(b)}`;
}

export function getBadgeTheme(
  category: RegistrationCategory,
  fallback: { headerBg: string; textColor?: string }
): BadgeTheme {
  return (
    BADGE_THEMES_2027[category] || {
      name: 'Category colour',
      banner: fallback.headerBg,
      onBanner: fallback.textColor || '#FFFFFF',
      accent: mix(fallback.headerBg, 0.45),
      tint: mix(fallback.headerBg, 0.82),
      ink: fallback.headerBg,
    }
  );
}

export interface BadgeLogo {
  dataUrl: string;
  format: 'PNG' | 'JPEG';
  /** Natural pixel size, used only for the aspect ratio. */
  width: number;
  height: number;
}

export interface BadgeLogos {
  /** Official white ShePower logo (sits on the coloured header). */
  shepower?: BadgeLogo;
  /** Official Channeliam logo; when absent only a plain-text organiser credit is printed. */
  channeliam?: BadgeLogo;
}

export interface LanyardBadgeData {
  fullName: string;
  registrationNumber: string;
  categoryLabel: string;
  title: string;
  edition: string;
  dateText: string;
  locationText: string;
  /** PNG data URL of the ticket QR (the existing signed token, unchanged). */
  qrDataUrl?: string;
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function parseYmd(value: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '');
  return m ? [Number(m[1]), Number(m[2]) - 1, Number(m[3])] : null;
}

/** "18–19 February 2027", "28 February – 2 March 2027" or "18 February 2027". */
export function formatBadgeDates(start: string, end?: string): string {
  const s = parseYmd(start);
  if (!s) return '';
  const e = end ? parseYmd(end) : null;
  if (!e || (e[0] === s[0] && e[1] === s[1] && e[2] === s[2])) return `${s[2]} ${MONTHS[s[1]]} ${s[0]}`;
  if (e[0] === s[0] && e[1] === s[1]) return `${s[2]}–${e[2]} ${MONTHS[s[1]]} ${s[0]}`;
  if (e[0] === s[0]) return `${s[2]} ${MONTHS[s[1]]} – ${e[2]} ${MONTHS[e[1]]} ${s[0]}`;
  return `${s[2]} ${MONTHS[s[1]]} ${s[0]} – ${e[2]} ${MONTHS[e[1]]} ${e[0]}`;
}

/** "5th Annual Edition" → "5th Edition". */
export function formatBadgeEdition(edition: string | undefined, fallback = '5th Edition'): string {
  const clean = (edition || '').replace(/\s*annual\s*/i, ' ').replace(/\s+/g, ' ').trim();
  return clean || fallback;
}

function rgb(hex: string): [number, number, number] {
  const c = hex.replace('#', '');
  if (c.length !== 6) return [20, 35, 63];
  return [parseInt(c.slice(0, 2), 16) || 0, parseInt(c.slice(2, 4), 16) || 0, parseInt(c.slice(4, 6), 16) || 0];
}

const fill = (doc: jsPDF, hex: string) => doc.setFillColor(...rgb(hex));
const stroke = (doc: jsPDF, hex: string) => doc.setDrawColor(...rgb(hex));
const ink = (doc: jsPDF, hex: string) => doc.setTextColor(...rgb(hex));

/** Largest font size (pt) ≤ start at which `text` fits in `maxLines` lines of `maxW` mm. */
function fitFont(doc: jsPDF, text: string, maxW: number, start: number, min: number, maxLines = 1): number {
  for (let size = start; size > min; size -= 0.5) {
    doc.setFontSize(size);
    if ((doc.splitTextToSize(text, maxW) as string[]).length <= maxLines) return size;
  }
  doc.setFontSize(min);
  return min;
}

function truncate(doc: jsPDF, text: string, maxW: number): string {
  if (doc.getTextWidth(text) <= maxW) return text;
  let t = text;
  while (t.length > 1 && doc.getTextWidth(`${t}…`) > maxW) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/** Spaced capitals, centred. jsPDF's charSpace is not counted by getTextWidth, so centre by hand. */
function spacedCentered(doc: jsPDF, text: string, cx: number, y: number, spacing: number) {
  doc.setCharSpace(spacing);
  const width = doc.getTextWidth(text) + spacing * (text.length - 1);
  doc.text(text, cx - width / 2, y);
  doc.setCharSpace(0);
}

function drawLogo(
  doc: jsPDF,
  logo: BadgeLogo,
  x: number,
  y: number,
  maxW: number,
  maxH: number,
  align: 'left' | 'right' | 'center'
) {
  const ratio = logo.width / logo.height || 1;
  let w = maxW;
  let h = w / ratio;
  if (h > maxH) {
    h = maxH;
    w = h * ratio;
  }
  const left = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;
  doc.addImage(logo.dataUrl, logo.format, left, y + (maxH - h) / 2, w, h, `logo-${logo.dataUrl.length}`, 'FAST');
}

/**
 * Draws one badge whose trim box is (x, y, w, h) in mm.
 * Layout (reference mm on 105 × 148): coloured header with lanyard slot and
 * logos 0–28 · edition, title, date, venue · category banner · serif name ·
 * registration ID · QR · layered waves from 129 to the bottom edge.
 * `bleedMm` > 0: colours extend that far past the trim and the card is not
 * clipped to rounded corners (the die cutter rounds them); the caller adds crop marks.
 */
export function drawLanyardBadge(
  doc: jsPDF,
  data: LanyardBadgeData,
  theme: BadgeTheme,
  logos: BadgeLogos,
  x: number,
  y: number,
  w: number,
  h: number,
  opts: { bleedMm?: number } = {}
): void {
  // CRM text can carry tabs, newlines or doubled spaces (e.g. pasted event names); jsPDF measures
  // those differently from how it draws them, which breaks centring and fitting. Collapse them.
  const clean = (v: string) => (v || '').replace(/\s+/g, ' ').trim();
  data = {
    ...data,
    fullName: clean(data.fullName),
    registrationNumber: clean(data.registrationNumber),
    categoryLabel: clean(data.categoryLabel),
    title: clean(data.title),
    edition: clean(data.edition),
    dateText: clean(data.dateText),
    locationText: clean(data.locationText),
  };
  const b = opts.bleedMm || 0;
  const s = Math.min(w / 105, h / 148);
  const ox = x + (w - 105 * s) / 2;
  const oy = y + (h - 148 * s) / 2;
  const cx = x + w / 2;
  const X = (v: number) => ox + v * s;
  const Y = (v: number) => oy + v * s;
  const pt = (v: number) => v * s;
  const sx = w / 105;
  /** Bottom-anchored y for the waves, so they always meet the bottom edge. */
  const YB = (v: number) => y + h - (148 - v) * s;
  const headerH = (oy - y) + 28 * s;
  const radius = 4 * s;
  const L = x - b;
  const R = x + w + b;

  if (b === 0) {
    doc.saveGraphicsState();
    doc.roundedRect(x, y, w, h, radius, radius, null);
    doc.clip();
    doc.discardPath();
  }

  // Cream card and coloured header.
  fill(doc, BADGE_CREAM);
  doc.rect(L, y - b, R - L, h + 2 * b, 'F');
  fill(doc, theme.banner);
  doc.rect(L, y - b, R - L, headerH + b, 'F');

  // Layered waves (back → front), each running into the bottom edge / bleed.
  const wave = (color: string, y0: number, c1: [number, number], c2: [number, number], y1: number) => {
    fill(doc, color);
    doc.moveTo(L, YB(y0));
    doc.curveTo(x + c1[0] * sx, YB(c1[1]), x + c2[0] * sx, YB(c2[1]), R, YB(y1));
    doc.lineTo(R, y + h + b);
    doc.lineTo(L, y + h + b);
    doc.close();
    doc.fill();
  };
  wave(theme.tint, 131, [32, 123], [68, 139], 129);
  wave(theme.accent, 137, [36, 129], [72, 145], 134);
  wave(theme.banner, 142.5, [40, 136], [70, 150], 139.5);

  if (b === 0) doc.restoreGraphicsState();

  // Lanyard slot.
  fill(doc, BADGE_CREAM);
  doc.roundedRect(cx - 9 * s, Y(4.5), 18 * s, 4 * s, 2 * s, 2 * s, 'F');

  // Header logos: ShePower (left) | divider | Channeliam (right).
  const logoMidY = Y(18.5);
  if (logos.shepower) {
    drawLogo(doc, logos.shepower, X(8), logoMidY - pt(6.5), pt(45), pt(13), 'left');
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(pt(15));
    ink(doc, '#FFFFFF');
    doc.text('SHE POWER', X(8), logoMidY + pt(2));
  }
  stroke(doc, theme.onBanner === '#FFFFFF' ? '#FFFFFF' : BADGE_NAVY);
  doc.setLineWidth(0.3 * s);
  doc.line(X(58), logoMidY - pt(6), X(58), logoMidY + pt(6));
  if (logos.channeliam) {
    drawLogo(doc, logos.channeliam, X(77.5), logoMidY - pt(5), pt(34), pt(10), 'center');
  } else {
    // Official Channeliam logo not supplied: plain-text organiser credit only (no redrawn logo).
    ink(doc, theme.onBanner);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(pt(5.5));
    spacedCentered(doc, 'ORGANISED BY', X(77.5), logoMidY - pt(2.2), pt(0.4));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(pt(11));
    doc.text('Channeliam', X(77.5), logoMidY + pt(3.2), { align: 'center' });
  }

  // Event block.
  const safeW = pt(89);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(pt(7.5));
  ink(doc, theme.ink);
  const edition = /^the\s/i.test(data.edition) ? data.edition : `The ${data.edition}`;
  spacedCentered(doc, edition.toUpperCase(), cx, Y(35.5), pt(0.8));

  ink(doc, BADGE_NAVY);
  doc.setFont('times', 'bold');
  fitFont(doc, data.title, safeW, pt(20), pt(13));
  doc.text(data.title, cx, Y(43.5), { align: 'center' });

  doc.setFont('helvetica', 'normal');
  ink(doc, MUTED);
  doc.setFontSize(pt(7.5));
  if (data.dateText) doc.text(truncate(doc, data.dateText, safeW), cx, Y(49), { align: 'center' });
  if (data.locationText) {
    fitFont(doc, data.locationText, safeW, pt(7.5), pt(6));
    doc.text(truncate(doc, data.locationText, safeW), cx, Y(53), { align: 'center' });
  }

  // Category banner.
  fill(doc, theme.banner);
  doc.roundedRect(X(8), Y(56.5), safeW, pt(10), pt(1.8), pt(1.8), 'F');
  doc.setFont('helvetica', 'bold');
  ink(doc, theme.onBanner);
  const label = data.categoryLabel.toUpperCase();
  doc.setCharSpace(0);
  fitFont(doc, label, pt(80), pt(17), pt(11));
  spacedCentered(doc, label, cx, Y(63.6), pt(1.4));

  // Attendee name: serif, up to two lines, auto-fitted to the safe width.
  ink(doc, BADGE_NAVY);
  doc.setFont('times', 'bold');
  // One line up to 22 pt; longer names wrap to two lines of at most 16 pt so they clear the registration ID.
  let nameSize = fitFont(doc, data.fullName, safeW, pt(22), pt(16), 1);
  if ((doc.splitTextToSize(data.fullName, safeW) as string[]).length > 1) {
    nameSize = fitFont(doc, data.fullName, safeW, pt(16), pt(11), 2);
  }
  const nameLines = (doc.splitTextToSize(data.fullName, safeW) as string[]).slice(0, 2);
  const lineH = nameSize * 0.3528 * 1.08;
  const firstBaseline = nameLines.length === 1 ? Y(76.5) : Y(73.3);
  nameLines.forEach((line, i) => doc.text(truncate(doc, line, safeW), cx, firstBaseline + i * lineH, { align: 'center' }));

  // Registration ID.
  doc.setFont('courier', 'bold');
  doc.setFontSize(pt(10));
  ink(doc, BADGE_NAVY);
  doc.text(data.registrationNumber, cx, Y(86.5), { align: 'center' });

  // QR (existing signed token, unchanged) in a white frame that keeps the quiet zone clear.
  const qrSize = 34 * s;
  const pad = 2 * s;
  const qrX = cx - qrSize / 2;
  const qrY = Y(89) + pad;
  fill(doc, '#FFFFFF');
  stroke(doc, theme.tint);
  doc.setLineWidth(0.6 * s);
  doc.roundedRect(qrX - pad, qrY - pad, qrSize + 2 * pad, qrSize + 2 * pad, 2 * s, 2 * s, 'FD');
  if (data.qrDataUrl) {
    doc.addImage(data.qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize, undefined, 'FAST'); // lossless
  } else {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(pt(7));
    ink(doc, MUTED);
    doc.text('Ticket QR not issued', cx, qrY + qrSize / 2, { align: 'center' });
  }

  // Cut guide for desk printing.
  if (b === 0) {
    stroke(doc, '#D6CCB8');
    doc.setLineWidth(0.2);
    doc.roundedRect(x, y, w, h, radius, radius, 'S');
  }
}

/** Crop marks for a trim box, drawn outside a `bleed` mm bleed, `length` mm long. */
export function drawCropMarks(doc: jsPDF, x: number, y: number, w: number, h: number, bleed: number, length = 4) {
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.15);
  const gap = bleed + 0.5;
  for (const [px, dx] of [[x, -1], [x + w, 1]] as const) {
    for (const [py, dy] of [[y, -1], [y + h, 1]] as const) {
      doc.line(px + dx * gap, py, px + dx * (gap + length), py);
      doc.line(px, py + dy * gap, px, py + dy * (gap + length));
    }
  }
}
