/**
 * Owner 2026-12-18: "atur semua routing ya setiap klik harus routing".
 * Klik tingkat halaman (menu, tab, filter, kalkulator) mengubah URL;
 * deep-link/refresh/back memulihkan posisi yang sama.
 */
import { parseWorkspaceRoute, routeForMenu } from '../routing/routes';
import * as fs from 'fs';

let pass = 0; let fail = 0;
const check = (name: string, cond: boolean, extra = '') => {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name} ${extra}`); }
};
const rt = (menu: string, pid: string | null, sub?: string) => {
  const url = routeForMenu(menu, pid, undefined, sub);
  const [path, qs] = url.split('?');
  return { url, route: parseWorkspaceRoute(path, qs ? `?${qs}` : '') };
};

// Menu utama (sudah ada) tetap round-trip
check('menu ezrab-ai', rt('ezrab-ai', null).url === '/app/ezrab-ai');
check('menu ded-ai proyek', rt('ded-ai', 'p1').route.menu === 'ded-ai');

// Tab pengaturan
let r = rt('pengaturan', null, 'security');
check('pengaturan global URL', r.url === '/app/settings/security', r.url);
check('pengaturan global parse sub', r.route.menu === 'pengaturan' && r.route.sub === 'security');
r = rt('pengaturan', 'p1', 'users');
check('pengaturan proyek parse sub', r.route.sub === 'users' && r.route.projectId === 'p1', r.url);

// Tab keuangan + alias menu
r = rt('keuangan-proyek', null, 'invoices');
check('keuangan tab URL', r.url === '/app/finance?tab=invoices', r.url);
check('keuangan tab parse', r.route.sub === 'invoices');
check('alias termin -> tab terms', rt('termin', 'p1').route.sub === 'terms');
check('tab keuangan tak valid dibuang', parseWorkspaceRoute('/app/finance', '?tab=xxx').sub === undefined);

// Tab laporan
r = rt('laporan', null, 'ahsp');
check('laporan tab parse', r.route.menu === 'laporan' && r.route.sub === 'ahsp', r.url);
check('reports/boq sub boq', parseWorkspaceRoute('/app/reports/boq').sub === 'boq');
check('reports/ahsp sub ahsp', parseWorkspaceRoute('/app/reports/ahsp').sub === 'ahsp');

// Filter status proyek
r = rt('proyek', null, 'draft');
check('filter proyek URL', r.url === '/app/projects?status=draft', r.url);
check('filter proyek parse', r.route.menu === 'proyek' && r.route.sub === 'draft');
check('status tak valid dibuang', parseWorkspaceRoute('/app/projects', '?status=xxx').sub === undefined);

// Kalkulator QTO
r = rt('qto-vc', null, 'SLOOF');
check('kalkulator URL', r.url === '/app/volume-calculation?calc=SLOOF', r.url);
check('kalkulator parse', r.route.menu === 'qto-vc' && r.route.sub === 'SLOOF');
r = rt('qto-vc', 'p1', 'KOLOM');
check('kalkulator proyek parse', r.route.sub === 'KOLOM' && r.route.projectId === 'p1', r.url);

// Tanpa sub: hasil parse lama tidak berubah (tanpa kunci sub)
check('tanpa sub tak ada kunci sub', !('sub' in parseWorkspaceRoute('/app/dashboard')));

// Penjaga sumber: klik tab/filter/kalkulator benar-benar menavigasi
const read = (p: string) => fs.readFileSync(p, 'utf8');
const ws = read('src/components/dashboard/WorkspaceView.tsx');
check('sidebar filter routing', ws.includes("setActiveMenu('proyek', null, FILTER_TO_SLUG[filter])"));
check('tab proyek routing', ws.includes('FILTER_TO_SLUG[f]'));
check('tab pengaturan routing', ws.includes("setActiveMenu('pengaturan', currentProjectId, tab)"));
check('tab keuangan routing', ws.includes("setActiveMenu('keuangan-proyek', currentProjectId, tab)"));
check('tab laporan routing', ws.includes("setActiveMenu('laporan', currentProjectId, tab)"));
check('kalkulator routing', ws.includes("setActiveMenu('qto-vc', currentProjectId, calcId)"));
check('sub dari URL dipulihkan', ws.includes('route.sub') && ws.includes('SLUG_TO_FILTER[route.sub]'));
check('settings onTabChange', read('src/components/settings/UnifiedSettingsView.tsx').includes('onTabChange?.(activeTab)'));
check('finance onTabChange', read('src/components/finance/ProjectFinanceView.tsx').includes('onTabChange?.(activeSubTab)'));
check('laporan onTabChange', read('src/components/reports/LaporanView.tsx').includes('onTabChange?.(activeTab)'));
check('resource tab routing', read('src/components/resources/ResourceLibraryView.tsx').includes("onNavigateToTab?.('database-material')"));
check('sidebar tidak navigasi ganda', !read('src/components/layout/Sidebar.tsx').includes("onSelectProjectFilter(sub.filter);\n                    onSelectMenu('proyek', null);"));

console.log(`\n${pass} PASS / ${fail} FAIL`);
if (fail) process.exit(1);
