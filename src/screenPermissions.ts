export const screenLabels: Record<string, string> = {
  '/': 'Visão geral',
  '/cadastros': 'Drop off - Lista',
  '/cadastros/novo': 'Drop off - Novo cadastro / edição',
  '/cadastros/pre-cadastros': 'Drop off - Pré-cadastros',
  '/cadastros/mais-envios': 'Mais Envios - Lista',
  '/cadastros/mais-envios/novo': 'Mais Envios - Novo cadastro / edição',
  '/cadastros/last-mile': 'Last Mile Várzea - Motoristas',
  '/cadastros/last-mile/novo': 'Last Mile Várzea - Novo motorista / edição',
  '/last-mile-varzea/importar-motoristas': 'Last Mile Várzea - Importar motoristas',
  '/last-mile-varzea/fechamento-quinzenal': 'Last Mile Várzea - Fechamento quinzenal',
  '/last-mile-varzea/tickets': 'Last Mile Várzea - Tickets',
  '/financeiro/jt/indicadores': 'Last Mile Várzea - Indicadores SLA',
  '/financeiro/jt/expedicao': 'Last Mile Várzea - Fim de expedição',
  '/financeiro/jt/monitoramento': 'Last Mile Várzea - Monitoramento',
  '/financeiro': 'Fechamento iMile - Importar base',
  '/financeiro#reembolso': 'Fechamento iMile - Reembolso',
  '/financeiro/pagamento-total': 'Fechamento iMile - Pagamento total',
  '/financeiro/pagamento-detalhes': 'Fechamento iMile - Pagamento detalhes',
  '/financeiro/extravios': 'Fechamento iMile - Extravios',
  '/financeiro/cnab': 'Fechamento iMile - Gerar CNAB',
  '/financeiro/jt/fechamento': 'Fechamento J&T - Importar base mensal',
  '/financeiro/jt/pagamento-total': 'Fechamento J&T - Pagamento total',
  '/financeiro/jt/pagamento-detalhes': 'Fechamento J&T - Pagamento detalhes',
  '/financeiro/jt/extravios': 'Fechamento J&T - Extravios',
  '/financeiro/mais-envios/pagamento-total': 'Fechamento Mais Envios - Pagamento total / CNAB',
  '/financeiro/mais-envios/pagamento-detalhes': 'Fechamento Mais Envios - Pagamento detalhes',
  '/financeiro/notas-fiscais': 'Notas fiscais Drops',
  '/financeiro/contestacoes': 'Contestações',
  '/financas': 'Financeiro privado (mantém a restrição atual)',
  '/funcionarios': 'Funcionários',
  '/configuracoes': 'Configurações',
  '/leitor-etiquetas': 'Leitor de etiquetas',
  '/rotas-compartilhadas': 'Importar roteiro',
  '/rotas-entrega': 'Rotas de entrega',
  '/mensagens': 'Mensagens prontas',
  '/documentos': 'Documentos',
};

export function screenKey(path: string) {
  const normalized = (path === '/financeiro#reembolso' ? path : path.split(/[?#]/)[0]).replace(/\/+$/, '') || '/';
  if (normalized === '/extravios') return '/financeiro/extravios';
  if (normalized === '/financeiro/jt/tickets') return '/last-mile-varzea/tickets';
  if (normalized === '/bipar') return '/leitor-etiquetas';
  if (normalized.startsWith('/financas/')) return '/financas';
  if (normalized.startsWith('/financeiro/mais-envios')) return normalized.startsWith('/financeiro/mais-envios/pagamento-detalhes') ? '/financeiro/mais-envios/pagamento-detalhes' : '/financeiro/mais-envios/pagamento-total';
  return normalized;
}

export function screenAllowed(overrides: Record<string, boolean> | null | undefined, path: string) {
  return overrides?.[screenKey(path)] !== false;
}
