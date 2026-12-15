/**
 * Single source of truth for Memora Recap subscription plans and limits (server-side).
 * Edit prices or quotas here and keep js/plans.js in sync.
 */

export const PLANS = {
  essencial: {
    id: 'essencial',
    name: 'Essencial',
    priceMonthlyBrl: 0,
    priceLabel: 'Grátis',
    maxRecaps: 3,
    maxPhotosPerRecap: 6,
    uploadRateLimitPer10Min: 40,
  },
  pro: {
    id: 'pro',
    name: 'Memora Pro',
    priceMonthlyBrl: 14.9,
    priceLabel: 'R$ 14,90/mês',
    maxRecaps: 10,
    maxPhotosPerRecap: 20,
    uploadRateLimitPer10Min: 100,
  },
  unlimited: {
    id: 'unlimited',
    name: 'Memora Unlimited',
    priceMonthlyBrl: 29.9,
    priceLabel: 'R$ 29,90/mês',
    maxRecaps: null, // unlimited
    maxPhotosPerRecap: null, // unlimited (hard technical cap applied separately)
    uploadRateLimitPer10Min: 240,
  },
};

export const HARD_MAX_PHOTOS_UNLIMITED = 150;

export function isValidPlanId(planId) {
  return typeof planId === 'string' && Object.prototype.hasOwnProperty.call(PLANS, planId);
}

export function resolveUserPlan(planId, role = 'user') {
  if (role === 'admin') {
    return PLANS.unlimited;
  }
  return PLANS[planId] || PLANS.essencial;
}
