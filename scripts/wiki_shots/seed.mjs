// Fictional demo house: areas, mode selector, settings, programs and the demo dashboard.
import { DASHBOARD, data, go, rest, save, slot, wait, week, ws } from './lib.mjs';

const call = (service, values = {}) => ({ kind: 'service', service, data: values });

export async function setIntegrationOptions(extra = {}) {
  const entry = (await rest('/api/config/config_entries/entry')).find((e) => e.domain === 'weekly_planner');
  const flow = (await rest('/api/config/config_entries/options/flow', { handler: entry.entry_id })).flow_id;
  const path = `/api/config/config_entries/options/flow/${flow}`;
  const form = await rest(path, { next_step_id: 'settings' });
  const values = {};
  let section = null;
  for (const field of form.data_schema) {
    if (field.type === 'expandable') section = field.name;
    else if (field.default !== undefined) values[field.name] = field.default;
  }
  values[section] = { mode_selector: 'input_select.mode_maison', holiday_entity: 'input_boolean.jour_ferie', holiday_invert: false };
  Object.assign(values, extra);
  let result = await rest(path, values);
  if (result.step_id === 'default_mode') result = await rest(path, { default_mode: 'Maison' });
  if (result.type !== 'create_entry') throw new Error(`options flow: ${JSON.stringify(result)}`);
}

async function setAreas(page) {
  // Onboarding already creates a few areas in the user language.
  const known = await ws(page, { type: 'config/area_registry/list' });
  for (const [area, entities] of [
    ['Salon', ['climate.thermostat_du_salon', 'cover.volet_du_salon']],
    ['Bureau', ['climate.thermostat_du_bureau']],
    ['Cuisine', ['cover.volet_de_la_cuisine']],
    ['Chambre', ['cover.volet_de_la_chambre']],
    ['Jardin', ['switch.electrovanne_du_jardin']],
  ]) {
    const { area_id } = known.find((a) => a.name === area)
      ?? await ws(page, { type: 'config/area_registry/create', name: area });
    for (const entity_id of entities) await ws(page, { type: 'config/entity_registry/update', entity_id, area_id });
  }
}

export async function seed(page) {
  await go(page, '/profile', 3000);
  // The port written in YAML is a trial configuration: confirm it, else Home Assistant asks and later reverts it.
  await ws(page, { type: 'http/config/promote' });
  await page.waitForFunction(() => {
    const states = document.querySelector('home-assistant').hass.states;
    return states['climate.thermostat_du_salon'] && states['switch.electrovanne_du_jardin'];
  }, null, { timeout: 60000 });
  await setIntegrationOptions();
  await wait(5000);
  await go(page, '/profile', 3000);
  await setAreas(page);
  const labels = [
    ['confort', 'Confort', '#ff9800', call('climate.set_temperature', { temperature: 20 })],
    ['eco', 'Éco', '#8bc34a', call('climate.set_temperature', { temperature: 17 })],
    ['ouvert', 'Ouvert', '#03a9f4', call('cover.open_cover')],
    ['ferme', 'Fermé', '#3f51b5', call('cover.close_cover')],
    ['arrosage', 'Arrosage', '#009688', call('switch.turn_on')],
    ['arret', 'Arrêt', '#607d8b', call('switch.turn_off')],
  ];
  for (const [id, name, color, action] of labels) {
    await ws(page, { type: 'weekly_planner/label/save', label: { id, name, color, action } });
  }
  const make = (name, entity_id, default_label, services, profiles, extra = {}) => ({
    name, priority: 10, enabled: true, reapply: true, conditions: [], profiles,
    entities: [{ entity_id, default_label, label_overrides: {}, allowed_services: services, restrict_services: true }],
    ...extra,
  });
  const home = (prefix, slots) => ({ id: `${prefix}base`, name: 'Maison', days: week(prefix, slots) });
  const heating = ['climate.set_temperature'];
  const cover = ['cover.open_cover', 'cover.close_cover'];
  const away = { id: 'habsent', name: 'Absent', days: week('x', []) };
  const programs = [
    make('Chauffage du salon', 'climate.thermostat_du_salon', 'eco', heating,
      [home('h', [slot('a', '06:30', '08:30', 'confort'), slot('b', '17:00', '22:00', 'confort')]), away]),
    make('Chauffage du bureau', 'climate.thermostat_du_bureau', 'eco', heating, [home('o', [slot('a', '08:00', '12:00', 'confort')])]),
    make('Volet du salon', 'cover.volet_du_salon', null, cover,
      [home('v', [slot('a', '07:30', null, 'ouvert'), slot('b', { sun: 'sunset', offset: 0 }, null, 'ferme')])]),
    make('Volet de la cuisine', 'cover.volet_de_la_cuisine', null, cover,
      [home('c', [slot('a', '08:00', null, 'ouvert'), slot('b', '20:00', null, 'ferme')])]),
    make('Volet de la chambre', 'cover.volet_de_la_chambre', null, cover,
      [home('m', [slot('a', '09:00', null, 'ouvert'), slot('b', '19:00', null, 'ferme')])]),
    make('Arrosage du jardin', 'switch.electrovanne_du_jardin', 'arret', ['switch.turn_on', 'switch.turn_off'],
      [home('a', [slot('a', '06:00', '06:20', 'arrosage')])],
      { conditions: [{ condition: 'numeric_state', entity_id: 'sensor.pluviometre_24h', below: 2 }] }),
  ];
  for (const value of programs) await save(page, value);
  await ws(page, { type: 'lovelace/dashboards/create', url_path: DASHBOARD, title: 'Maison', mode: 'storage',
    show_in_sidebar: false, require_admin: false });
  // Repair notices of the throwaway instance (HTTP port in YAML…) would show as a badge in the sidebar.
  for (const issue of (await ws(page, { type: 'repairs/list_issues' })).issues) {
    await ws(page, { type: 'repairs/ignore_issue', domain: issue.domain, issue_id: issue.issue_id, ignore: true });
  }
  const names = (await data(page)).programs.map((p) => p.name);
  console.log(`Demo data ready: ${names.length} programs`);
}
