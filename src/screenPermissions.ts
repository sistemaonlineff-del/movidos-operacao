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
  '/last-mile-varzea/notas-fiscais': 'Last Mile Várzea - Notas fiscais dos motoristas',
  '/last-mile-varzea/tickets': 'Last Mile Várzea - Tickets',
  '/last-mile-varzea/retidos-sem-movimentacao': 'Last Mile Várzea - Retidos e sem movimentação',
  '/last-mile-varzea/checklist-diario': 'Last Mile Várzea - Checklist diário',
  '/last-mile-varzea/salvados-e-avaria': 'Last Mile Várzea - Salvados e Avaria',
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
  const key = screenKey(path);
  return Object.prototype.hasOwnProperty.call(screenLabels, key) && overrides?.[key] === true;
}

export const accessVersion = 2;
export const ownerEmails = ['fabioaf9@gmail.com', 'talitapreviatti@gmail.com'] as const;
export const isAccessOwner = (email: string | null | undefined) => ownerEmails.some(owner => owner === email?.trim().toLowerCase());
export const reservedScreens = ['/financas', '/configuracoes'];
export type ScreenPermissions = { screen_access?: Record<string, boolean>; screen_access_version?: number };
export const hasScreenGrant = (permissions: ScreenPermissions | null | undefined, path: string) =>
  permissions?.screen_access_version === accessVersion && screenAllowed(permissions.screen_access, path) && !reservedScreens.includes(screenKey(path));

const registrationRead = ['cadastros_view'];
const registrationWrite = ['cadastros_view', 'cadastros_create', 'cadastros_edit', 'cadastros_delete'];
const finance = ['financeiro_view', 'financeiro_manage'];
export const screenCapabilities: Record<string, readonly string[]> = {
  '/': registrationRead,
  '/cadastros': registrationRead,
  '/cadastros/novo': registrationWrite,
  '/cadastros/pre-cadastros': registrationWrite,
  '/cadastros/mais-envios': registrationRead,
  '/cadastros/mais-envios/novo': registrationWrite,
  '/cadastros/last-mile': registrationRead,
  '/cadastros/last-mile/novo': registrationWrite,
  '/last-mile-varzea/importar-motoristas': ['cadastros_view', 'cadastros_create'],
  '/last-mile-varzea/fechamento-quinzenal': [...finance, 'cadastros_view'],
  '/last-mile-varzea/notas-fiscais': [...finance, 'cadastros_view'],
  '/last-mile-varzea/tickets': ['last_mile_tickets_access'],
  '/last-mile-varzea/retidos-sem-movimentacao': [],
  '/last-mile-varzea/checklist-diario': [],
  '/last-mile-varzea/salvados-e-avaria': [],
  '/financeiro/jt/indicadores': finance,
  '/financeiro/jt/expedicao': finance,
  '/financeiro/jt/monitoramento': finance,
  '/financeiro': [...finance, 'cadastros_view'],
  '/financeiro#reembolso': finance,
  '/financeiro/pagamento-total': [...finance, 'cadastros_view'],
  '/financeiro/pagamento-detalhes': [...finance, 'cadastros_view'],
  '/financeiro/extravios': finance,
  '/financeiro/cnab': [...finance, 'cadastros_view'],
  '/financeiro/jt/fechamento': [...finance, 'cadastros_view'],
  '/financeiro/jt/pagamento-total': [...finance, 'cadastros_view'],
  '/financeiro/jt/pagamento-detalhes': [...finance, 'cadastros_view'],
  '/financeiro/jt/extravios': finance,
  '/financeiro/mais-envios/pagamento-total': [...finance, 'cadastros_view'],
  '/financeiro/mais-envios/pagamento-detalhes': [...finance, 'cadastros_view'],
  '/financeiro/notas-fiscais': [...finance, 'cadastros_view'],
  '/financeiro/contestacoes': [...finance, 'cadastros_view'],
  '/funcionarios': ['funcionarios_view', 'funcionarios_manage'],
  '/leitor-etiquetas': ['label_reader_access'],
  '/rotas-compartilhadas': ['delivery_routes_manage'],
  '/rotas-entrega': ['delivery_routes_manage'],
  '/mensagens': [],
  '/documentos': [],
};
export const screenParents: Record<string, string> = {
  '/cadastros/novo': '/cadastros',
  '/cadastros/mais-envios/novo': '/cadastros/mais-envios',
  '/cadastros/last-mile/novo': '/cadastros/last-mile',
  '/last-mile-varzea/importar-motoristas': '/cadastros/last-mile',
};
export function setScreenGrant(current: Record<string, boolean>, path: string, allowed: boolean) {
  const next = { ...current, [path]: allowed };
  if (allowed && screenParents[path]) next[screenParents[path]] = true;
  if (!allowed) for (const [child, parent] of Object.entries(screenParents)) if (parent === path) next[child] = false;
  return next;
}
export function screenPermission(grants: Record<string, boolean> | undefined, permission: string, currentPath = '') {
  const path = screenKey(currentPath);
  return Object.entries(screenCapabilities).some(([screen, capabilities]) => {
    if (!screenAllowed(grants, screen) || !capabilities.includes(permission)) return false;
    if (permission.startsWith('financeiro_') && /^\/financeiro\/jt\/(indicadores|expedicao|monitoramento)$/.test(screen) && screen !== path) return false;
    if (!permission.startsWith('cadastros_')) return true;
    if (path.includes('/mais-envios')) return screen.includes('/mais-envios');
    if (path.startsWith('/cadastros/last-mile') || path.startsWith('/last-mile-varzea')) return screen.includes('/last-mile');
    if (path.startsWith('/cadastros')) return screen === '/cadastros' || screen === '/cadastros/novo' || screen === '/cadastros/pre-cadastros';
    return true;
  });
}

export type MenuEntry = { label: string; path?: string; children?: MenuEntry[] };
export const operationMenu: MenuEntry[] = [
  { label: 'Visão geral', path: '/' },
  { label: 'Drop off', children: [
    { label: 'Cadastros', path: '/cadastros' },
    { label: 'Pré-cadastros', path: '/cadastros/pre-cadastros' },
    { label: 'Mensagens prontas', path: '/mensagens' },
    { label: 'Documentos', path: '/documentos' },
    { label: 'Fechamentos', children: [
      { label: 'iMile', children: [
        { label: 'Importar base', path: '/financeiro' }, { label: 'Reembolso iMile', path: '/financeiro#reembolso' },
        { label: 'Pagamento Total', path: '/financeiro/pagamento-total' }, { label: 'Pagamento Detalhes', path: '/financeiro/pagamento-detalhes' },
        { label: 'Extravios', path: '/financeiro/extravios' }, { label: 'Gerar CNAB', path: '/financeiro/cnab' },
      ] },
      { label: 'J&T Express', children: [
        { label: 'Importar base mensal', path: '/financeiro/jt/fechamento' }, { label: 'Pagamento total', path: '/financeiro/jt/pagamento-total' },
        { label: 'Pagamento detalhes', path: '/financeiro/jt/pagamento-detalhes' }, { label: 'Extravios', path: '/financeiro/jt/extravios' },
      ] },
      { label: 'Notas Fiscais Drops', path: '/financeiro/notas-fiscais' }, { label: 'Contestações', path: '/financeiro/contestacoes' },
    ] },
  ] },
  { label: 'Mais Envios', children: [
    { label: 'Cadastros', path: '/cadastros/mais-envios' },
    { label: 'Fechamentos', children: [
      { label: 'Pagamento total', path: '/financeiro/mais-envios/pagamento-total' },
      { label: 'Pagamento detalhes', path: '/financeiro/mais-envios/pagamento-detalhes' },
    ] },
  ] },
  { label: 'Last Mile Várzea', children: [
    { label: 'Motoristas', path: '/cadastros/last-mile' }, { label: 'Tickets', path: '/last-mile-varzea/tickets' },
    { label: 'Checklist diário', path: '/last-mile-varzea/checklist-diario' },
    { label: 'Salvados e Avaria', path: '/last-mile-varzea/salvados-e-avaria' },
    { label: 'Retidos e sem movimentação', path: '/last-mile-varzea/retidos-sem-movimentacao' },
    { label: 'Indicadores SLA', path: '/financeiro/jt/indicadores' },
    { label: 'Monitoramento de entregas', path: '/financeiro/jt/monitoramento' }, { label: 'Fim de expedição', path: '/financeiro/jt/expedicao' },
    { label: 'Leitor de etiquetas', path: '/leitor-etiquetas' },
    { label: 'Importar roteiro', path: '/rotas-compartilhadas' }, { label: 'Rotas de entrega', path: '/rotas-entrega' },
    { label: 'Fechamentos', children: [
      { label: 'Fechamento quinzenal', path: '/last-mile-varzea/fechamento-quinzenal' },
      { label: 'Notas fiscais dos motoristas', path: '/last-mile-varzea/notas-fiscais' },
    ] },
  ] },
  { label: 'Financeiro', path: '/financas' }, { label: 'Funcionários', path: '/funcionarios' }, { label: 'Configurações', path: '/configuracoes' },
];
