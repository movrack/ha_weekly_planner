// One function per image of manifest.json: reach the screen on the demo data, then call snap() once.
import { card, go, openSchedules, openSheet, program, scrollTo, slot, wait, week, withNewProgram, withProgram, ws } from './lib.mjs';

const SALON = 'Chauffage du salon';
const bar = (page) => page.getByRole('button', { name: /Modifier la journée, Chauffage du salon/ }).first();
const salonCard = async (page, extra = {}) => card(page, { program: (await program(page, SALON)).id, ...extra });

async function editBar(page) {
  await salonCard(page);
  const box = await bar(page).boundingBox();
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height / 2);
  await page.mouse.down(); await wait(900); await page.mouse.up(); await wait(1200);
  const start = await page.getByRole('slider', { name: 'Limite 17 h' }).boundingBox();
  const end = await page.getByRole('slider', { name: 'Limite 22 h' }).boundingBox();
  await page.mouse.click((start.x + start.width / 2 + end.x + end.width / 2) / 2, start.y + start.height / 2);
  await wait(1200);
}

// Three schedules placed around the current time: finished, running, to come (needs a run between 2 h and 22 h).
function aroundNow() {
  const [hour, minute] = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Brussels' })
    .format(new Date()).split(':').map(Number);
  const now = hour * 60 + minute;
  const quarter = (m) => Math.round(m / 15) * 15;
  const at = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const from = quarter(Math.max(now - 60, 60));
  const to = quarter(Math.min(now + 60, 1380));
  const between = (id, a, b) => slot(id, at(quarter(a)), at(quarter(b)), 'confort');
  return [between('p', from * 0.3, from * 0.65), between('n', from, to),
    between('f', to + (1440 - to) * 0.3, to + (1440 - to) * 0.7)];
}

export default {
  'accueil-carte-ensemble': async ({ page, snap }) => { await card(page, {}); await snap(); },

  'guide-carte-ligne': async ({ page, snap }) => { await salonCard(page); await snap(); },

  'carte-indice-appui-long': async ({ page, snap }) => {
    await salonCard(page);
    await bar(page).click({ position: { x: 90, y: 15 } }); await wait(900);
    await snap();
  },

  'carte-cadran-24h': async ({ page, snap }) => { await salonCard(page, { schedule_view: 'radial' }); await snap(); },

  'carte-double-cadran': async ({ page, snap }) => { await salonCard(page, { schedule_view: 'radial_12h' }); await snap(); },

  'carte-horaires-du-jour': async ({ page, snap }) => {
    await withProgram(page, SALON, (p) => { p.profiles[0].days = week('t', aroundNow()); }, async () => {
      await salonCard(page, { schedule_view: 'times' });
      await snap();
    });
  },

  'carte-liste-compacte': async ({ page, snap }) => {
    await card(page, { schedule_view: 'list', filter: { programs: [SALON, 'Volet du salon', 'Arrosage du jardin'] } });
    await page.getByRole('button', { name: /^Chauffage du salon,/ }).first().click(); await wait(1500);
    await snap();
  },

  'carte-comparateur': async ({ page, snap }) => {
    await card(page, { schedule_view: 'compare', filter: { types: ['cover'] } });
    await page.getByRole('radio', { name: 'Mercredi' }).click(); await wait(1500);
    await snap();
  },

  'carte-fenetre-accordeon': async ({ page, snap }) => { await openSchedules(page, SALON); await snap(); },

  'guide-reglages': async ({ page, snap }) => {
    await openSchedules(page, SALON);
    await page.getByRole('button', { name: /^Réglages/ }).first().click(); await wait(1500);
    await snap();
  },

  'guide-mode-panneau': async ({ page, snap }) => {
    await openSchedules(page, SALON);
    await page.getByRole('button', { name: /^Mode/ }).first().click(); await wait(1200);
    await page.getByRole('combobox', { name: 'Mode', exact: true }).selectOption({ label: 'Absent' }); await wait(1500);
    const part = page.getByRole('button', { name: /^Mode : Absent/ }).first();
    if ((await part.getAttribute('aria-expanded')) !== 'true') { await part.click(); await wait(1500); }
    await snap();
  },

  'guide-pause': async ({ page, snap }) => {
    await openSchedules(page, 'Volet du salon');
    await page.getByRole('checkbox', { name: 'Programme en marche' }).evaluate((e) => e.click()); await wait(2000);
    await page.getByRole('button', { name: 'Pour une durée' }).click(); await wait(1000);
    await snap();
  },

  'guide-soleil-debut': async ({ page, snap }) => {
    await openSchedules(page, 'Volet du salon');
    await page.getByRole('button', { name: /^Fermé · Coucher/ }).first().click(); await wait(1500);
    const advanced = page.getByRole('button', { name: 'Options avancées' }).first();
    if ((await advanced.getAttribute('aria-expanded')) !== 'true') { await advanced.click(); await wait(1200); }
    await page.getByRole('checkbox', { name: /Pas avant|Limiter/ }).first().check(); await wait(1000);
    const latest = page.getByLabel(/Au plus tard/).first();
    await latest.fill('21:30'); await latest.press('Tab'); await wait(4000);
    await scrollTo(page.getByRole('heading', { name: 'Début' }).first());
    await snap();
  },

  'guide-barre-edition': async ({ page, snap }) => { await editBar(page); await snap(); },

  'guide-copier-jours': async ({ page, snap }) => {
    await editBar(page);
    await page.getByRole('button', { name: /^Copier sur d’autres jours/ }).click(); await wait(1200);
    for (const day of ['Mar', 'Mer']) await page.getByRole('checkbox', { name: day, exact: true }).check();
    await wait(1000);
    await snap();
  },

  'guide-appareils-onglets': async ({ page, snap }) => {
    const parts = [await program(page, 'Volet du salon'), await program(page, 'Volet de la cuisine')];
    await withNewProgram(page, { name: 'Volets du rez-de-chaussée', priority: 5, enabled: true, reapply: true, conditions: [],
      entities: parts.map((p) => p.entities[0]),
      profiles: [{ id: 'rbase', name: 'Maison', days: week('r', [slot('a', '07:30', null, 'ouvert'), slot('b', '19:30', null, 'ferme')]) }] },
    async (made) => { await card(page, { program: made.id }); await snap(); });
  },

  'recette-chauffage-semaine': async ({ page, snap }) => {
    const labels = [['semaine', 'Semaine', '#ff9800', 19], ['weekend', 'Week-end', '#e91e63', 20], ['nuit', 'Nuit', '#3f51b5', 16]];
    for (const [id, name, color, temperature] of labels) {
      await ws(page, { type: 'weekly_planner/label/save', label: { id, name, color, action: { kind: 'service', service: 'climate.set_temperature', data: { temperature } } } });
    }
    try {
      await withProgram(page, SALON, (p) => {
        p.entities[0].default_label = 'nuit';
        p.profiles[0].days = Array.from({ length: 7 }, (_, d) => (d < 5
          ? [slot(`wa${d}`, '06:30', '08:30', 'semaine'), slot(`wb${d}`, '17:00', '22:30', 'semaine')]
          : [slot(`we${d}`, '08:00', '22:30', 'weekend')]));
      }, async () => { await salonCard(page, { week_collapsed: false }); await snap(); });
    } finally {
      for (const [id] of labels) await ws(page, { type: 'weekly_planner/label/delete', label_id: id });
    }
  },

  'recette-arrosage-condition': async ({ page, snap }) => {
    await openSheet(page, 'Arrosage du jardin');
    await scrollTo(page.getByRole('heading', { name: 'Conditions du programme' }), 'center');
    await snap();
  },

  'reglages-fiche-general': async ({ page, snap }) => {
    const salon = await program(page, SALON);
    await withNewProgram(page, { name: 'Salon la nuit', priority: 20, enabled: true, reapply: true, conditions: [], entities: salon.entities,
      profiles: [{ id: 'nbase', name: 'Maison', days: week('n', [slot('a', '23:00', '23:30', 'eco')]) }] },
    async () => { await openSheet(page, SALON); await snap(); });
  },

  'config-options-integration': async ({ page, snap }) => {
    await go(page, '/config/integrations/integration/weekly_planner', 5000);
    await page.getByRole('button', { name: /Configurer/ }).first().click(); await wait(2500);
    await page.getByText('Réglages', { exact: true }).last().click(); await wait(3000);
    await snap();
  },
};
