/**
 * Frontend plan catalog (single source of truth for Pricing UI & studio limit checks).
 * Kept in sync with api/_lib/plans.js.
 */

export const PLAN_LIST = [
  {
    id: 'essencial',
    name: 'Essencial',
    badge: 'Grátis',
    price: 'R$ 0',
    period: '/mês',
    description: 'Ideal para testar e criar suas primeiras retrospectivas.',
    maxRecaps: 3,
    maxPhotosPerRecap: 6,
    featured: false,
    cta: 'Começar grátis',
    features: [
      'Até 3 Recaps salvos na conta',
      'Até 6 fotos por Recap',
      'Leitura automática de data e mapa (GPS)',
      'Trilha sonora recomendada e link YouTube/Spotify',
      'Compartilhamento por link e download em PNG',
    ],
  },
  {
    id: 'pro',
    name: 'Memora Pro',
    badge: 'Mais escolhido',
    price: 'R$ 14,90',
    period: '/mês',
    description: 'Para guardar todos os momentos do ano sem apertar na escolha das fotos.',
    maxRecaps: 10,
    maxPhotosPerRecap: 20,
    featured: true,
    cta: 'Escolher Memora Pro',
    features: [
      'Até 10 Recaps salvos na conta',
      'Até 20 fotos por Recap',
      'Tudo do plano Essencial incluso',
      'Fundo desfocado personalizado e frase final',
      'Links compartilháveis com controle de revogação',
    ],
  },
  {
    id: 'unlimited',
    name: 'Memora Unlimited',
    badge: 'Sem limites',
    price: 'R$ 29,90',
    period: '/mês',
    description: 'Liberdade total para criar quantos Recaps e subir quantas fotos quiser.',
    maxRecaps: null,
    maxPhotosPerRecap: null,
    featured: false,
    cta: 'Escolher Unlimited',
    features: [
      'Recaps ilimitados na sua conta',
      'Fotos ilimitadas por Recap',
      'Tudo do plano Memora Pro incluso',
      'Ideal para viagens longas, eventos e coleções',
      'Prioridade em novos temas e recursos',
    ],
  },
];

export const PLANS_BY_ID = Object.fromEntries(PLAN_LIST.map((p) => [p.id, p]));

export function getEffectivePlan(user) {
  if (!user) return PLANS_BY_ID.essencial;
  if (user.role === 'admin') return PLANS_BY_ID.unlimited;
  return PLANS_BY_ID[user.plan] || PLANS_BY_ID.essencial;
}
