// Shots of the screen atlas and of the remaining guide pages. Same contract as shots.mjs: one function per image.
import { DASHBOARD, card, data, go, openSchedules, openSheet, program, rest, save, scrollTo, slot, wait, week, withNewProgram, withProgram, ws } from './lib.mjs';
import { setIntegrationOptions } from './seed.mjs';

const SALON = 'Chauffage du salon';
const SHUTTER = 'Volet du salon';
const INTEGRATION = '/config/integrations/integration/weekly_planner';
const CONFIGURE_THERMOSTAT = 'Régler la température cible du thermostat';

const button = (page, name) => page.getByRole('button', { name }).first();
const press = async (page, name, ms = 1500) => { await button(page, name).click(); await wait(ms); };
const force = async (locator, ms = 800) => { await locator.evaluate((e) => e.click()); await wait(ms); };

async function unfold(page, name) {
  const part = button(page, name);
  if ((await part.getAttribute('aria-expanded')) !== 'true') { await part.click(); await wait(1500); }
  return part;
}

const blur = (page) => page.evaluate(() => {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  element?.blur();
});

async function openSettings(page, name = SALON) {
  await openSchedules(page, name);
  await unfold(page, /^Réglages/);
}

// The form of a new setting, with its name and action, advanced options closed.
async function newSetting(page, name, title, action) {
  await openSettings(page, name);
  if (!(await page.getByRole('textbox', { name: 'Nom' }).count())) await press(page, 'Nouveau réglage');
  await page.getByRole('textbox', { name: 'Nom' }).fill(title);
  const list = page.getByRole('combobox', { name: 'Action', exact: true });
  await list.selectOption(action); await wait(1000);
}

// Entity pickers of Home Assistant have no stable name: open the last field of the settings form, then search.
async function pickEntity(page, search, choice) {
  const field = page.getByRole('region', { name: /^Réglages/ }).getByRole('listitem').last();
  await field.evaluate((e) => e.scrollIntoView({ block: 'center' })); await wait(500);
  const box = await field.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); await wait(1500);
  await page.keyboard.type(search); await wait(1500);
  await page.getByText(choice).last().click(); await wait(1500);
}

// A house without any program nor setting, put back afterwards (program ids change).
async function withEmptyHouse(page, run) {
  await go(page, '/profile', 500);
  const { programs, labels } = await data(page);
  for (const { id } of programs) await ws(page, { type: 'weekly_planner/program/delete', program_id: id });
  for (const { id } of labels) await ws(page, { type: 'weekly_planner/label/delete', label_id: id });
  try {
    await run(labels);
  } finally {
    await go(page, '/profile', 500);
    for (const { id } of (await data(page)).programs) await ws(page, { type: 'weekly_planner/program/delete', program_id: id });
    for (const { id, name, color, action } of labels) await ws(page, { type: 'weekly_planner/label/save', label: { id, name, color, action } });
    for (const { id, revision, created_at, ...value } of programs) await save(page, value);
  }
}

const emptySalon = () => ({ name: SALON, priority: 10, enabled: true, reapply: true, conditions: [],
  profiles: [{ id: 'ebase', name: 'Maison', days: week('e', []) }],
  entities: [{ entity_id: 'climate.thermostat_du_salon', default_label: null, label_overrides: {},
    allowed_services: ['climate.set_temperature'], restrict_services: true }] });

async function fillNewProgram(page, name) {
  await page.getByRole('textbox', { name: 'Nom' }).fill(name);
  await page.getByText('Choisir un appareil').first().click(); await wait(2000);
  await page.keyboard.type('thermostat du salon', { delay: 60 }); await wait(2000);
  await page.getByText('Thermostat du salon', { exact: true }).last().click(); await wait(3000);
  await page.getByRole('checkbox', { name: CONFIGURE_THERMOSTAT }).evaluate((e) => e.click()); await wait(1000);
}

async function newProgramPage(page) {
  await go(page, '/weekly-planner', 6000);
  await press(page, 'Nouveau programme', 2000);
}

async function barEditor(page) {
  await card(page, { program: (await program(page, SALON)).id });
  const bar = button(page, /Modifier la journée, Chauffage du salon/);
  const whole = await bar.boundingBox();
  await page.mouse.move(whole.x + whole.width * 0.55, whole.y + whole.height / 2);
  await page.mouse.down(); await wait(900); await page.mouse.up(); await wait(1200);
  const start = await page.getByRole('slider', { name: 'Limite 17 h' }).boundingBox();
  const end = await page.getByRole('slider', { name: 'Limite 22 h' }).boundingBox();
  return { whole, start, end };
}

const tomorrow = () => (new Date(Date.now() + 86400000).getDay() + 6) % 7;
const SHORT_DAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

// Extra modes of the living room, removed afterwards.
async function withModes(page, names, run) {
  await withProgram(page, SALON, (p) => {
    const [home] = p.profiles;
    p.profiles = [home, ...names.map((name, i) => ({ ...structuredClone(home), id: `mode${i}`, name, holiday: undefined,
      days: home.days.map((day, d) => day.map((s) => ({ ...s, id: `m${i}${d}${s.id}` }))) }))];
  }, async () => {
    await openSchedules(page, SALON);
    await unfold(page, /^Mode :/);
    await run();
  });
}

async function showMode(page, label) {
  const list = page.getByRole('combobox', { name: 'Mode', exact: true });
  const option = (await list.locator('option').allTextContents()).find((text) => text.startsWith(label));
  await list.selectOption({ label: option }); await wait(2000);
  return unfold(page, new RegExp(`^Mode : ${label}`));
}

async function integrationForm(page, step) {
  await go(page, INTEGRATION, 5000);
  await press(page, /Configurer/, 2500);
  await page.getByText(step).last().click(); await wait(3000);
}

async function cardEditor(page, config) {
  await card(page, config);
  await go(page, `/${DASHBOARD}/v?edit=1`, 6000);
  await page.getByRole('button', { name: /^(Modifier la carte|Edit card)$/ }).first().click({ force: true }); await wait(4000);
}

const chooseView = async (page, list, label) => {
  await page.getByRole('combobox', { name: list }).selectOption({ label }); await wait(2000);
};

export default {
  's05-week-expanded': async ({ page, snap }) => {
    await card(page, { program: (await program(page, SALON)).id, week_collapsed: false });
    await snap();
  },

  's06-schedules': async ({ page, snap }) => { await openSchedules(page, SALON); await snap(); },

  's07-one-day': async ({ page, snap }) => {
    await card(page, { program: (await program(page, SALON)).id });
    await press(page, /^Semaine/);
    await press(page, /Lun/, 2500);
    await snap();
  },

  's10-one-shot': async ({ page, snap }) => {
    await openSchedules(page, SHUTTER);
    await press(page, /^Ouvert · /);
    await scrollTo(page.getByText('Jours', { exact: true }).first(), 'center');
    await scrollTo(page.getByRole('heading', { name: 'Début' }).first(), 'center');
    await snap();
  },

  's11-new-label': async ({ page, snap }) => {
    await newSetting(page, SALON, 'Nuit', { label: CONFIGURE_THERMOSTAT });
    await page.getByRole('spinbutton', { name: 'Température cible' }).fill('15'); await wait(500);
    await scrollTo(button(page, /^Réglages/));
    await snap();
  },

  's48-setting-editor': async ({ page, snap }) => {
    await newSetting(page, SALON, 'Nuit', { label: CONFIGURE_THERMOSTAT });
    await press(page, 'Options avancées');
    await scrollTo(button(page, 'Options avancées'), 'center');
    await snap();
  },

  's12-edit-shared-label': async ({ page, snap }) => {
    await openSettings(page);
    await force(page.getByRole('radio', { name: 'Confort' }), 1000);
    await press(page, 'Modifier le réglage', 2000);
    await snap();
  },

  's13-device-value': async ({ page, snap }) => {
    const parts = [await program(page, SALON), await program(page, 'Chauffage du bureau')];
    await withNewProgram(page, { name: 'Chauffage de la maison', priority: 5, enabled: true, reapply: true, conditions: [],
      entities: parts.map((p) => p.entities[0]), profiles: [{ id: 'hbase', name: 'Maison', days: parts[0].profiles[0].days
        .map((day, d) => day.map((s) => ({ ...s, id: `h${d}${s.id}` }))) }] }, async () => {
      await openSettings(page, 'Chauffage de la maison');
      await force(page.getByRole('radio', { name: 'Confort' }), 1000);
      await press(page, 'Modifier le réglage', 2000);
      await press(page, 'Options avancées');
      const own = await unfold(page, /^Valeur pour cet appareil · Thermostat du bureau/);
      await page.getByRole('spinbutton', { name: 'Température cible' }).last().fill('19'); await wait(500);
      await blur(page);
      await scrollTo(own);
      await snap();
    });
  },

  's40-action-target': async ({ page, snap }) => {
    await withNewProgram(page, { name: 'Position favorite', priority: 90, enabled: true, reapply: true, conditions: [],
      entities: [{ entity_id: 'input_button.position_salon', default_label: null }],
      profiles: [{ id: 'fbase', name: 'Maison', days: week('f', []) }] }, async () => {
      await newSetting(page, 'Position favorite', 'Position favorite', { index: 1 });
      await press(page, 'Options avancées');
      await chooseView(page, 'Appliquer l’action à', 'Une autre entité');
      await pickEntity(page, 'Favori', 'Favori cuisine');
      const list = page.getByRole('combobox', { name: 'Action', exact: true });
      await list.selectOption({ index: 1 }); await wait(1500);
      await scrollTo(list, 'center');
      await snap();
    });
  },

  's41-action-source': async ({ page, snap }) => {
    await newSetting(page, SALON, 'Comme au bureau', { label: CONFIGURE_THERMOSTAT });
    await press(page, 'Options avancées');
    await chooseView(page, 'Température cible', 'Valeur d’une entité');
    await pickEntity(page, 'thermostat du bureau', 'Thermostat du bureau');
    await page.getByRole('combobox', { name: 'Valeur à lire' }).selectOption('temperature'); await wait(1500);
    await scrollTo(page.getByRole('combobox', { name: 'Température cible' }), 'center');
    await snap();
  },

  'reglages-remplacer-supprimer': async ({ page, snap }) => {
    await openSettings(page);
    await force(page.getByRole('radio', { name: 'Confort' }), 1000);
    await press(page, 'Supprimer ce réglage', 2000);
    await force(page.getByRole('radio', { name: 'Éco' }).last(), 1000);
    await snap();
  },

  's17-expanded-dialog': async ({ page, snap }) => {
    await openSchedules(page, SALON);
    await press(page, /Agrandir/, 2000);
    await snap();
  },

  'guide-graphique-sources': async ({ page, snap }) => {
    await withProgram(page, SALON, (p) => {
      p.entities[0].chart_sources = [{ entity_id: 'sensor.temperature_du_salon', kind: 'numeric' },
        { entity_id: 'binary_sensor.fenetre_du_salon', kind: 'states' }];
    }, async () => {
      await openSchedules(page, SALON);
      await press(page, /Agrandir/, 1500);
      await page.getByText('Options du graphique').first().click(); await wait(2500);
      await page.mouse.move(1430, 5); await wait(500);
      await snap();
    });
  },

  's20-copy-conflict': async ({ page, snap }) => {
    const next = tomorrow();
    await withProgram(page, SALON, (p) => { p.profiles[0].days[next] = [slot('other', '18:00', '23:00', 'eco')]; }, async () => {
      const { start, end } = await barEditor(page);
      await page.mouse.click((start.x + start.width / 2 + end.x + end.width / 2) / 2, start.y + start.height / 2); await wait(1200);
      await press(page, /^Copier sur d’autres jours/, 1000);
      await page.getByRole('checkbox', { name: SHORT_DAYS[next], exact: true }).check(); await wait(800);
      await press(page, /^Copier$/, 2000);
      await snap();
    });
  },

  's21-bar-undo': async ({ page, snap }) => {
    await withProgram(page, SALON, () => {}, async () => {
      const { whole, end } = await barEditor(page);
      const x = end.x + end.width / 2;
      const y = end.y + end.height / 2;
      await page.mouse.move(x, y); await page.mouse.down();
      await page.mouse.move(x + whole.width / 24, y, { steps: 8 }); await page.mouse.up(); await wait(1500);
      await snap();
      await wait(9000);
    });
  },

  's29-season-management': async ({ page, snap }) => {
    await withModes(page, ['Absent'], async () => {
      const part = await showMode(page, 'Absent');
      await unfold(page, 'Options avancées');
      await scrollTo(part);
      await snap();
    });
  },

  's36-modes-manual': async ({ page, snap }) => { await withModes(page, ['Absent'], snap); },

  's46-mode-select': async ({ page, snap }) => {
    await withModes(page, ['Absent'], async () => {
      await showMode(page, 'Absent');
      await unfold(page, 'Options avancées');
      await page.getByRole('combobox', { name: /Mêmes horaires que/ }).selectOption({ label: 'Maison' }); await wait(1500);
      await press(page, 'Suivre Maison', 3000);
      const part = await unfold(page, /^Mode : Absent/);
      await unfold(page, 'Options avancées');
      await scrollTo(part);
      await snap();
    });
  },

  's30-season-name-draft': async ({ page, snap }) => {
    await withModes(page, ['Absent', 'Été'], async () => { await showMode(page, 'Été'); await snap(); });
  },

  's22-card-filter-settings': async ({ page, snap }) => {
    await cardEditor(page, {});
    await chooseView(page, 'Affichage de plusieurs programmes', 'Liste compacte');
    await blur(page);
    await snap();
  },

  's23-card-one-settings': async ({ page, snap }) => {
    await cardEditor(page, { program: (await program(page, SALON)).id });
    await chooseView(page, 'Affichage d’un programme', 'Cadran 24 heures');
    await blur(page);
    await snap();
  },

  's24-program-selector': async ({ page, snap }) => {
    await cardEditor(page, {});
    const heading = page.getByText(/Programmes à afficher/).first();
    await heading.click(); await wait(1500);
    await scrollTo(heading);
    await snap();
  },

  's39-card-filter': async ({ page, snap }) => {
    await cardEditor(page, {});
    await scrollTo(page.getByText('Afficher les horaires', { exact: true }).first());
    await snap();
  },

  's25-new-program': async ({ page, snap }) => { await newProgramPage(page); await snap(); },

  's25-validation': async ({ page, snap }) => {
    await newProgramPage(page);
    await press(page, 'Créer le programme');
    await snap();
  },

  's35-create-actions': async ({ page, snap }) => {
    await newProgramPage(page);
    await fillNewProgram(page, 'Chauffage de la chambre');
    await blur(page);
    await scrollTo(page.getByRole('heading', { name: 'Appareils' }));
    await snap();
  },

  's26-program-general-history': async ({ page, snap }) => {
    await openSheet(page, SALON);
    const name = page.getByRole('textbox', { name: 'Nom' });
    for (const value of ['Chauffage du salon et du couloir', 'Chauffage du séjour']) {
      await name.fill(value); await name.press('Tab'); await wait(800);
    }
    await page.getByRole('group', { name: 'Historique du brouillon' }).getByRole('button', { name: 'Annuler' }).click(); await wait(800);
    await blur(page);
    await page.mouse.wheel(0, -2000); await wait(800);
    await snap();
  },

  's38-program-area': async ({ page, snap }) => {
    await openSheet(page, SALON);
    const area = page.getByRole('combobox', { name: 'Pièce (facultative)' });
    await area.selectOption({ label: 'Salon' }); await wait(4000);
    await blur(page);
    await scrollTo(area, 'center');
    await snap();
  },

  's28-device-actions': async ({ page, snap }) => {
    await openSheet(page, SALON);
    await page.getByRole('tab', { name: 'Appareils' }).click(); await wait(1000);
    await press(page, /^Actions proposées/);
    await scrollTo(page.getByRole('tablist'));
    await snap();
  },

  'guide-jour-ferie': async ({ page, snap }) => {
    await withProgram(page, SALON, () => {}, async () => {
      await openSchedules(page, SALON);
      const part = page.getByRole('button', { name: /Jour férié/ }).last();
      await part.click(); await wait(1200);
      await force(page.getByRole('switch', { name: /Horaires à part/ })
        .or(page.getByRole('checkbox', { name: /Horaires à part/ })).first(), 2500);
      await scrollTo(part, 'center');
      await snap();
    });
  },

  's33-integration-options': async ({ page, snap }) => { await integrationForm(page, 'Réglages'); await snap(); },

  's47-advanced-options': async ({ page, snap }) => {
    await openSchedules(page, SHUTTER);
    await press(page, /^Ouvert · 7 h 30/);
    await press(page, 'Options avancées', 800);
    await press(page, 'Lever du soleil', 800);
    await force(page.getByRole('checkbox', { name: /Pas avant/ }));
    const earliest = page.getByLabel(/Au plus tôt/).first();
    await earliest.fill('07:00'); await earliest.press('Tab');
    await force(page.getByRole('checkbox', { name: /Délai aléatoire/ }));
    const delay = page.getByLabel(/Délai maximum/).first();
    await delay.fill('30'); await delay.press('Tab'); await wait(800);
    await scrollTo(page.getByRole('heading', { name: 'Début' }).first());
    await snap();
  },

  's37-modes-external': async ({ page, snap }) => {
    await integrationForm(page, 'Réglages');
    await unfold(page, /Mode et jour férié/);
    await scrollTo(page.getByText('Sélecteur de mode (facultatif)').first(), 'center');
    await snap();
  },

  'guide-renvoyer-etat': async ({ page, snap }) => {
    await go(page, '/profile', 500);
    const { id } = await program(page, 'Volet de la cuisine');
    await ws(page, { type: 'weekly_planner/program/pause', program_id: id, days: 1 });
    try {
      await integrationForm(page, /Renvoyer l.état/);
      await snap();
    } finally {
      await ws(page, { type: 'weekly_planner/program/set_enabled', program_id: id, enabled: true });
    }
  },

  'desinstall-supprimer': async ({ page, snap }) => {
    await go(page, INTEGRATION, 6000);
    const remove = page.getByText('Supprimer', { exact: true });
    const menus = page.getByRole('button', { name: /^Menu$|Plus d.options|Overflow/ });
    for (let i = await menus.count() - 1; i >= 0 && !(await remove.isVisible().catch(() => false)); i -= 1) {
      await page.keyboard.press('Escape'); await wait(300);
      await menus.nth(i).click(); await wait(1200);
    }
    await remove.first().waitFor({ state: 'visible' });
    await snap();
  },

  'config-trouver-program-id': async ({ page, snap }) => {
    await go(page, '/config/developer-tools/state', 6000);
    const { id } = await program(page, SHUTTER);
    const found = await page.waitForFunction((wanted) => Object.values(document.querySelector('home-assistant').hass.states)
      .find((s) => s.attributes.program_id === wanted)?.entity_id, id);
    await page.getByRole('textbox', { name: 'Filtrer les entités' }).first().fill(await found.jsonValue()); await wait(3000);
    await snap();
  },

  'install-choisir-carte': async ({ page, snap }) => {
    await card(page, {});
    await go(page, `/${DASHBOARD}/v?edit=1`, 6000);
    await page.getByRole('button', { name: /Ajouter une carte/ }).first().click({ force: true }); await wait(3000);
    await page.getByRole('tab', { name: 'Par carte' }).click(); await wait(1500);
    // The search field of Home Assistant has no accessible name here: click under the tabs, then type.
    const tabs = await page.getByRole('tab', { name: 'Par carte' }).boundingBox();
    await page.mouse.click(tabs.x, tabs.y + tabs.height + 30); await wait(500);
    await page.keyboard.type('weekly', { delay: 80 }); await wait(2500);
    await snap();
  },

  'recette-anticipation-points': async ({ page, snap }) => {
    const soon = new Date(Date.now() + 52 * 60000);
    const [hour, minute] = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Brussels' })
      .format(soon).split(':').map(Number);
    const first = Math.min(Math.ceil((hour * 60 + minute) / 5) * 5, 1140);
    const clock = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const days = (prefix) => week(prefix, [slot('x', clock(first), clock(first + 90), 'confort'), slot('y', '21:30', '23:00', 'confort')]);
    await withProgram(page, SALON, (p) => { p.profiles[0].days = days('s'); }, async () => {
      await withProgram(page, 'Chauffage du bureau', (p) => { p.profiles[0].days = days('o'); }, async () => {
        const entries = [];
        try {
          for (const room of ['bureau', 'salon']) {
            const flow = await rest('/api/config/config_entries/flow', { handler: 'intelligent_heating_pilot' });
            const { result } = await rest(`/api/config/config_entries/flow/${flow.flow_id}`,
              { name: `IHP ${room}`, vtherm_entity_id: `climate.thermostat_du_${room}` });
            entries.push(result.entry_id);
          }
          await wait(2000);
          await ws(page, { type: 'weekly_planner/anticipation', config: { enabled: true, max_lead_minutes: 60 } });
          await wait(4000);
          await card(page, { schedule_view: 'compare', filter: { types: ['climate'] } });
          await snap();
        } finally {
          await ws(page, { type: 'weekly_planner/anticipation', config: { enabled: false, max_lead_minutes: 60 } });
          for (const id of entries) await rest(`/api/config/config_entries/entry/${id}`, undefined, 'DELETE');
        }
      });
    });
  },

  // From here on the house is emptied: these stay at the end of manifest.json.
  's01-empty': async ({ page, snap }) => {
    await withEmptyHouse(page, async () => { await card(page, {}); await snap(); });
  },

  'prog-carte-ajouter-horaire': async ({ page, snap }) => {
    await withEmptyHouse(page, async () => {
      const made = await save(page, emptySalon());
      await card(page, { program: made.id });
      await snap();
    });
  },

  'prog-reglage-nouveau': async ({ page, snap }) => {
    await withEmptyHouse(page, async () => {
      await save(page, emptySalon());
      await newSetting(page, SALON, 'Confort', { label: CONFIGURE_THERMOSTAT });
      await page.getByRole('spinbutton', { name: 'Température cible' }).fill('20'); await wait(500);
      await blur(page);
      await snap();
    });
  },

  'prog-panneau-liste': async ({ page, snap }) => {
    await withEmptyHouse(page, async (labels) => {
      for (const { id, name, color, action } of labels) await ws(page, { type: 'weekly_planner/label/save', label: { id, name, color, action } });
      await page.setViewportSize({ width: 360, height: 1250 });
      await newProgramPage(page);
      await fillNewProgram(page, SALON);
      await page.setViewportSize({ width: 1440, height: 900 }); await wait(2000);
      await press(page, 'Créer le programme', 1500);
      await snap();
    });
  },

  'install-ajouter-integration': async ({ page, snap }) => {
    // Removes the integration and adds it again: the demo data does not survive, so this shot comes last.
    const entry = (await rest('/api/config/config_entries/entry')).find((e) => e.domain === 'weekly_planner');
    await rest(`/api/config/config_entries/entry/${entry.entry_id}`, undefined, 'DELETE');
    await wait(3000);
    try {
      await go(page, '/config/integrations/dashboard/add?domain=weekly_planner', 6000);
      const ok = page.getByRole('button', { name: 'OK', exact: true });
      if (await ok.count()) { await ok.first().click(); await wait(3000); }
      await snap();
    } finally {
      const flow = await rest('/api/config/config_entries/flow', { handler: 'weekly_planner' });
      if (flow.type === 'form') await rest(`/api/config/config_entries/flow/${flow.flow_id}`, {});
      await wait(5000);
      await setIntegrationOptions();
    }
  },
};
