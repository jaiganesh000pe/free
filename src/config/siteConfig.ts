import { getCardFallbackColor } from '../lib/cardImages';

export interface SiteStripCardItem {
  id: string;
  slotIndex: number;
  fallbackColor: string;
}

const POSTER_SLOT_INDEX = 63;
const STRIP_CARD_COUNT = 5;

export const SITE_CONFIG = {
  BRAND_NAME: 'Web IFC',
  TAGLINE: 'Start with any budget. We build fresh digital products even on low budgets.',
  WHATSAPP_NUMBER: '919876543210', // Replace with Web IFC WhatsApp number (country code + digits, no + or spaces)
  WHATSAPP_WEBHOOK_URL: '', // Optional webhook/API endpoint; leave blank to use submit.php + wa.me handoff
  FALLBACK_EMAIL: 'hello@webifc.example', // Replace with Web IFC receiving email
  SUBMIT_ENDPOINT: 'submit.php',
  POSTER_CARD_ID: 'poster-01',
  POSTER_SLOT_INDEX,
  POSTER_FALLBACK_COLOR: getCardFallbackColor(POSTER_SLOT_INDEX),
  CARD_ITEMS: Array.from({ length: STRIP_CARD_COUNT }, (_, idx): SiteStripCardItem => {
    const slotIndex = POSTER_SLOT_INDEX + 1 + idx;
    return {
      id: `strip-0${idx + 1}`,
      slotIndex,
      fallbackColor: getCardFallbackColor(slotIndex),
    };
  }),
} as const;
