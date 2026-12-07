// One function per image of manifest.json: reach the screen on the demo data, then call snap() once.
import { randomUUID } from 'node:crypto';
import { DASHBOARD, card, data, go, login, openPage, openSchedules, openSheet, program, rest, save, scrollTo, slot, wait, week, withNewProgram, withProgram, ws } from './lib.mjs';
import { setIntegrationOptions } from './seed.mjs';

const SALON = 'Chauffage du salon';
const VACATION = 'switch.weekly_planner_vacation';
const bar = (page) => page.getByRole('button', { name: /Modifier la journée, Chauffage du salon/ }).first();
const salonCard = async (page, extra = {}) => card(page, { program: (await program(page, SALON)).id, ...extra });

// The stand-in IHP for one thermostat (haconf/custom_components) and the global anticipation, removed afterwards.
async function withIhp(page, run) {
  const flow = await rest('/api/config/config_entries/flow', { handler: 'intelligent_heating_pilot' });
  const { result } = await rest(`/api/config/config_entries/flow/${flow.flow_id}`,
    { name: 'IHP Bureau', vtherm_entity_id: 'climate.thermostat_du_bureau' });
  try {
    await go(page, '/profile', 500);
    await wait(2000);
    await ws(page, { type: 'weekly_planner/anticipation', config: { enabled: true, max_lead_minutes: 60 } });
    await run();
  } finally {
    await ws(page, { type: 'weekly_planner/anticipation', config: { enabled: false, max_lead_minutes: 60 } });
    await rest(`/api/config/config_entries/entry/${result.entry_id}`, undefined, 'DELETE');
  }
}

async function editSlot(page) {
  await openSchedules(page, SALON);
  await page.getByRole('button', { name: /^Confort · 17 h/ }).first().click(); await wait(1500);
}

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
  's01-overview': async ({ page, snap }) => { await card(page, {}); await snap(); },

  's02-one-program': async ({ page, snap }) => { await salonCard(page); await snap(); },

  'carte-indice-appui-long': async ({ page, snap }) => {
    await salonCard(page);
    await bar(page).click({ position: { x: 90, y: 15 } }); await wait(900);
    await snap();
  },

  's03-radial': async ({ page, snap }) => { await salonCard(page, { schedule_view: 'radial' }); await snap(); },

  's03-radial-12h': async ({ page, snap }) => { await salonCard(page, { schedule_view: 'radial_12h' }); await snap(); },

  's50-times': async ({ page, snap }) => {
    await withProgram(page, SALON, (p) => { p.profiles[0].days = week('t', aroundNow()); }, async () => {
      await salonCard(page, { schedule_view: 'times' });
      await snap();
    });
  },

  's04-compact-list': async ({ page, snap }) => {
    await card(page, { schedule_view: 'list', filter: { programs: [SALON, 'Volet du salon', 'Arrosage du jardin'] } });
    await page.getByRole('button', { name: /^Chauffage du salon,/ }).first().click(); await wait(1500);
    await snap();
  },

  's52-compare': async ({ page, snap }) => {
    await card(page, { schedule_view: 'compare', filter: { types: ['cover'] } });
    await page.getByRole('radio', { name: 'Mercredi' }).click(); await wait(1500);
    await snap();
  },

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

  's44-pause-dialog': async ({ page, snap }) => {
    await openSchedules(page, 'Volet du salon');
    await page.getByRole('checkbox', { name: 'Programme en marche' }).evaluate((e) => e.click()); await wait(2000);
    await page.getByRole('button', { name: 'Pour une durée' }).click(); await wait(1000);
    await snap();
  },

  's09-solar-slot': async ({ page, snap }) => {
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

  's18-bar-edit': async ({ page, snap }) => { await editBar(page); await snap(); },

  's19-copy-days': async ({ page, snap }) => {
    await editBar(page);
    await page.getByRole('button', { name: /^Copier sur d’autres jours/ }).click(); await wait(1200);
    for (const day of ['Mar', 'Mer']) await page.getByRole('checkbox', { name: day, exact: true }).check();
    await wait(1000);
    await snap();
  },

  's45-device-tabs': async ({ page, snap }) => {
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


  's01-vacation': async ({ page, snap }) => {
    await rest('/api/services/switch/turn_on', { entity_id: VACATION });
    try {
      await card(page, {});
      await snap();
    } finally {
      await rest('/api/services/switch/turn_off', { entity_id: VACATION });
    }
  },

  's02-paused': async ({ page, snap }) => {
    const { id } = await program(page, SALON);
    await ws(page, { type: 'weekly_planner/program/pause', program_id: id, days: 1 });
    try {
      await salonCard(page);
      await snap();
    } finally {
      await ws(page, { type: 'weekly_planner/program/set_enabled', program_id: id, enabled: true });
    }
  },

  's06-read-only': async ({ page, snap }) => {
    // A user without administrator rights, while only administrators may edit.
    const password = randomUUID();
    await go(page, '/profile', 500);
    const { user } = await ws(page, { type: 'config/auth/create', name: 'Invité', group_ids: ['system-users'] });
    try {
      await ws(page, { type: 'config/auth_provider/homeassistant/create', user_id: user.id, username: 'invite', password });
      await setIntegrationOptions({ admin_only: true });
      await wait(5000);
      const guest = await openPage(page.context().browser(), { width: 360, height: 780 }, await login('invite', password));
      try {
        const { id } = await program(page, SALON);
        await card(page, { program: id });
        await go(guest.page, `/${DASHBOARD}/v`, 5000);
        await guest.page.getByRole('button', { name: /Modifier les horaires|Voir les horaires/ }).first().click();
        await wait(2500);
        await guest.page.screenshot({ path: snap.path });
      } finally {
        await guest.context.close();
      }
    } finally {
      await setIntegrationOptions({ admin_only: false });
      await ws(page, { type: 'config/auth/delete', user_id: user.id });
      await wait(5000);
    }
  },

  's08-slot-form': async ({ page, snap }) => {
    await editSlot(page);
    await scrollTo(page.getByRole('heading', { name: 'Confort · 17 h–22 h' }).first());
    await snap();
  },

  's08-slot-form-suite': async ({ page, snap }) => {
    await editSlot(page);
    await scrollTo(page.getByRole('heading', { name: 'Durée' }).first());
    await snap();
  },

  'prog-premier-horaire': async ({ page, snap }) => {
    // The state of the tutorial: one setting only (Confort) and no schedule yet.
    const others = ['Chauffage du bureau', SALON];
    const originals = [];
    for (const name of others) originals.push(await program(page, name));
    const { labels } = await data(page);
    const eco = labels.find((l) => l.id === 'eco');
    try {
      for (const original of originals) {
        const changed = structuredClone(original);
        changed.entities[0].default_label = null;
        changed.profiles = [{ ...changed.profiles[0], days: week('z', []) }];
        await save(page, changed);
      }
      await ws(page, { type: 'weekly_planner/label/delete', label_id: 'eco' });
      await openSchedules(page, SALON);
      const part = page.getByRole('button', { name: /^Horaires/ }).first();
      if ((await part.getAttribute('aria-expanded')) !== 'true') { await part.click(); await wait(1200); }
      await page.getByRole('region', { name: /^Horaires/ }).getByRole('button', { name: 'Ajouter un horaire' }).click(); await wait(1500);
      const start = page.getByRole('textbox', { name: 'Début' });
      await start.fill('06:30'); await start.press('Tab');
      await page.getByRole('button', { name: 'Jusqu’à une heure' }).click(); await wait(800);
      const end = page.getByRole('textbox', { name: 'Fin' });
      await end.fill('08:30'); await end.press('Tab'); await wait(800);
      await scrollTo(page.getByRole('heading', { name: 'Début' }).first());
      await snap();
    } finally {
      await ws(page, { type: 'weekly_planner/label/save', label: { id: eco.id, name: eco.name, color: eco.color, action: eco.action } });
      for (const original of originals) {
        const current = await program(page, original.name);
        await save(page, { ...original, revision: current.revision });
      }
    }
  },

  's14-rest-of-time': async ({ page, snap }) => {
    await openSchedules(page, SALON);
    await page.getByRole('button', { name: /^Le reste du temps/ }).click(); await wait(1500);
    await snap();
  },

  's15-chart': async ({ page, snap }) => {
    await salonCard(page);
    const chart = page.getByRole('button', { name: /^Graphique du jour/ }).first();
    await chart.click(); await wait(5000);
    await scrollTo(chart);
    await snap();
  },

  's43-chart-empty': async ({ page, snap }) => {
    // Nothing planned tomorrow, and tomorrow has no history yet.
    const tomorrow = (new Date(Date.now() + 86400000).getDay() + 6) % 7;
    await withProgram(page, SALON, (p) => { p.entities[0].default_label = null; p.profiles[0].days[tomorrow] = []; }, async () => {
      await salonCard(page);
      const chart = page.getByRole('button', { name: /^Graphique du jour/ }).first();
      await chart.click(); await wait(3000);
      await page.getByRole('button', { name: /^Période suivante/ }).first().click(); await wait(4000);
      await scrollTo(chart);
      await snap();
    });
  },

  's32-confirmation': async ({ page, snap }) => {
    await withProgram(page, SALON, (p) => {
      const copy = structuredClone(p.profiles[0]);
      p.profiles.push({ ...copy, id: 'gone', name: 'Été', holiday: undefined,
        days: copy.days.map((day, d) => day.map((s) => ({ ...s, id: `g${d}${s.id}` }))) });
    }, async () => {
      await openSchedules(page, SALON);
      await page.getByRole('button', { name: /Supprimer ses horaires/ }).first().click(); await wait(1500);
      await snap();
      await page.getByRole('button', { name: 'Non, garder' }).click(); await wait(800);
    });
  },


  'recette-anticipation-horaire': async ({ page, snap }) => {
    // A schedule of the office starting in 30 minutes: the stand-in IHP answers 45 minutes ahead, so heating has begun.
    await withIhp(page, async () => {
      const [hour, minute] = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Brussels' })
        .format(new Date()).split(':').map(Number);
      const clock = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      const from = Math.min(hour * 60 + minute + 30, 1320);
      await withProgram(page, 'Chauffage du bureau',
        (p) => {
          // Today only: the form of a schedule shared by several days does not show today's block.
          const today = (new Date().getDay() + 6) % 7;
          p.profiles[0].days = week('a', [slot('s', clock(from), clock(from + 90), 'confort')]).map((d, i) => (i === today ? d : []));
        }, async () => {
          await wait(8000);
          await openSchedules(page, 'Chauffage du bureau');
          await page.getByRole('button', { name: /^Confort · / }).first().click(); await wait(3000);
          await scrollTo(page.getByText('Anticipation aujourd’hui').first(), 'center');
          await snap();
        });
    });
  },

  'recette-anticipation-reglage': async ({ page, snap }) => {
    await withIhp(page, async () => {
      await go(page, '/weekly-planner', 5000);
      const preview = page.getByRole('radio', { name: 'Aperçu' });
      await preview.evaluate((e) => e.click()); await wait(2000);
      const block = page.getByRole('button', { name: /Anticipation du chauffage/ }).first();
      if ((await block.getAttribute('aria-expanded')) !== 'true') { await block.click(); await wait(1500); }
      await scrollTo(block);
      await snap();
      await preview.evaluate(() => localStorage.clear());
    });
  },

  'recette-anticipation-programme': async ({ page, snap }) => {
    await withIhp(page, async () => {
      await withProgram(page, 'Chauffage du bureau', (p) => { p.anticipation = { mode: 'fixed', minutes: 30 }; }, async () => {
        await openSheet(page, 'Chauffage du bureau');
        await scrollTo(page.getByText('Anticipation du chauffage').first(), 'center');
        await snap();
      });
    });
  },


  's16-ha-history': async ({ page, snap }) => {
    const day = (back) => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
    await go(page, `/history?entity_id=climate.thermostat_du_salon&start_date=${day(1)}T05:00:00Z&end_date=${day(1)}T22:00:00Z`, 8000);
    await snap();
  },

  's31-active-season-ha': async ({ page, snap }) => {
    await go(page, `/${DASHBOARD}/v`, 4000);
    await page.evaluate(() => document.querySelector('home-assistant').dispatchEvent(new CustomEvent('hass-more-info',
      { bubbles: true, composed: true, detail: { entityId: 'input_select.mode_maison' } })));
    await wait(5000);
    await snap();
  },

  's34-single-instance': async ({ page, snap }) => {
    // Home Assistant refuses a second configuration of the integration.
    await go(page, '/config/integrations/dashboard/add?domain=weekly_planner', 6000);
    const confirm = page.getByRole('button', { name: /^(OK|Valider|Ajouter)$/ });
    if (await confirm.count()) { await confirm.first().click(); await wait(3000); }
    await snap();
  },

  's27-program-conditions': async ({ page, snap }) => {
    const conditions = [{ condition: 'state', entity_id: 'binary_sensor.fenetre_du_salon', state: 'off' },
      { condition: 'numeric_state', entity_id: 'sensor.temperature_exterieure', below: 18 }];
    await withProgram(page, SALON, (p) => { p.conditions = conditions; }, async () => {
      await openSheet(page, SALON);
      await scrollTo(page.getByRole('heading', { name: 'Conditions du programme' }), 'center');
      await snap();
    });
  },

  'carte-graphique-zoom': async ({ page, snap }) => {
    // This morning, from 6 h to 10 h, with a temperature curve and the window of the room (run after 10 h).
    // Not yesterday: Home Assistant answers nothing for days older than its start, even with injected history.
    await withProgram(page, SALON, (p) => {
      p.entities[0].chart_sources = [{ entity_id: 'sensor.temperature_du_salon', kind: 'numeric' },
        { entity_id: 'binary_sensor.fenetre_du_salon', kind: 'states' }];
    }, async () => {
      await salonCard(page);
      const chart = page.getByRole('button', { name: /^Graphique du jour/ }).first();
      await chart.click(); await wait(3000);
      await page.evaluate(() => {
        const find = (root) => { for (const e of root.querySelectorAll('*')) {
          if (typeof e._setZoom === 'function') return e;
          const inner = e.shadowRoot && find(e.shadowRoot);
          if (inner) return inner;
        } return null; };
        find(document)._setZoom({ from: 360, to: 600 }); // minutes from midnight
      });
      await wait(6000);
      await page.evaluate(() => document.activeElement?.blur());
      await scrollTo(chart, 'center');
      await snap();
    });
  },
};
