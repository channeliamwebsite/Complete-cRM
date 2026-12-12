import type { BadgeTemplateRecord, RegistrationCategory } from '../types/crm';

/**
 * Single source of truth for registration categories and their badge colours.
 * Badge templates stored in the database are seeded from here; the badge
 * studio can override colours per workspace, but this table is the default.
 *
 * Keep in sync with functions/src/shared.ts (CATEGORIES).
 */
export interface CategoryConfig {
  category: RegistrationCategory;
  label: string;
  colorName: string;
  /** Header band colour */
  primary: string;
  /** Footer / accent colour */
  accent: string;
  /** Text colour that is legible on `primary` / `accent` */
  onColor: string;
  contactCategory: import('../types/crm').ContactCategory;
}

export const CATEGORY_CONFIG: CategoryConfig[] = [
  { category: 'Delegate', label: 'DELEGATE', colorName: 'Blue', primary: '#1D4ED8', accent: '#1E40AF', onColor: '#FFFFFF', contactCategory: 'Entrepreneurs' },
  { category: 'Media', label: 'MEDIA', colorName: 'Red', primary: '#DC2626', accent: '#B91C1C', onColor: '#FFFFFF', contactCategory: 'Media' },
  { category: 'Student', label: 'STUDENT', colorName: 'Green', primary: '#16A34A', accent: '#15803D', onColor: '#FFFFFF', contactCategory: 'Students' },
  { category: 'Speaker', label: 'SPEAKER', colorName: 'Purple', primary: '#7E22CE', accent: '#6B21A8', onColor: '#FFFFFF', contactCategory: 'Speakers' },
  { category: 'VIP', label: 'VIP', colorName: 'Gold', primary: '#CA8A04', accent: '#A16207', onColor: '#1F1300', contactCategory: 'VIPs' },
  { category: 'Sponsor', label: 'SPONSOR', colorName: 'Orange', primary: '#EA580C', accent: '#C2410C', onColor: '#FFFFFF', contactCategory: 'Sponsors' },
  { category: 'Organiser', label: 'ORGANISER', colorName: 'Dark Navy', primary: '#0F2544', accent: '#0A1A30', onColor: '#FFFFFF', contactCategory: 'Partners' },
  { category: 'Volunteer', label: 'VOLUNTEER', colorName: 'Teal', primary: '#0D9488', accent: '#0F766E', onColor: '#FFFFFF', contactCategory: 'Partners' },
  // Legacy category kept so existing records stay valid; not offered for new registrations.
  { category: 'Partner', label: 'PARTNER', colorName: 'Indigo', primary: '#4F46E5', accent: '#4338CA', onColor: '#FFFFFF', contactCategory: 'Partners' },
];

/** Categories offered on registration forms (brief order). */
export const REGISTRATION_CATEGORIES: RegistrationCategory[] = [
  'Delegate',
  'Media',
  'Student',
  'Speaker',
  'VIP',
  'Sponsor',
  'Organiser',
  'Volunteer',
];

export const ALL_CATEGORIES: RegistrationCategory[] = CATEGORY_CONFIG.map((c) => c.category);

export function getCategoryConfig(category: RegistrationCategory): CategoryConfig {
  return CATEGORY_CONFIG.find((c) => c.category === category) || CATEGORY_CONFIG[0];
}

export function isRegistrationCategory(value: string): value is RegistrationCategory {
  return ALL_CATEGORIES.includes(value as RegistrationCategory);
}

export function buildDefaultBadgeTemplates(now: string): BadgeTemplateRecord[] {
  return CATEGORY_CONFIG.map((c) => ({
    id: `bt_${c.category.toLowerCase()}`,
    category: c.category,
    headerBg: c.primary,
    accentColor: c.accent,
    textColor: c.onColor,
    labelText: c.label,
    showCompany: c.category !== 'Volunteer',
    showDesignation: true,
    showEventLogo: true,
    showLanyardHole: true,
    paperSize: 'A6',
    updatedAt: now,
  }));
}
