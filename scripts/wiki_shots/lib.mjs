// Helpers shared by the seed and the shots. Talks only to the throwaway instance.
export const BASE = process.env.WIKI_SHOTS_URL;
const TOKEN = process.env.WIKI_SHOTS_TOKEN;
export const DASHBOARD = 'maison-demo';

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function openPage(browser, { width, height, scale = 1 }, token = TOKEN) {
  const context = await browser.newContext({
    viewport: { width, height }, colorScheme: 'dark', deviceScaleFactor: scale,
    locale: 'fr-FR', timezoneId: 'Europe/Brussels', reducedMotion: 'reduce',
  });
  await context.addInitScript(([token, base]) => {
    localStorage.setItem('hassTokens', JSON.stringify({ access_token: token, token_type: 'Bearer', expires_in: 1e9,
      hassUrl: base, clientId: base + '/', expires: Date.now() + 1e12, refresh_token: '' }));
    localStorage.setItem('selectedLanguage', '"fr"');
  }, [token, BASE]);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  return { context, page };
}

export async function go(page, url, ms = 4000) {
  await page.goto(BASE + url);
  await page.waitForFunction(() => document.querySelector('home-assistant')?.hass?.connected);
  await wait(ms);
}

export const ws = (page, message) => page.evaluate((m) => document.querySelector('home-assistant').hass.callWS(m)
  // A refused command rejects with a plain object, which would only print « Object ».
  .catch((error) => { throw new Error(`${m.type}: ${JSON.stringify(error)}`); }), message);

export async function rest(path, body, method = body ? 'POST' : 'GET') {
  const response = await fetch(BASE + path, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
  return response.json();
}

// Access token of another user of the throwaway instance.
export async function login(username, password) {
  const client = `${BASE}/`;
  const post = async (path, body, form = false) => {
    const response = await fetch(BASE + path, { method: 'POST',
      headers: { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' },
      body: form ? new URLSearchParams(body).toString() : JSON.stringify(body) });
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    return response.json();
  };
  const flow = await post('/auth/login_flow', { client_id: client, handler: ['homeassistant', null], redirect_uri: client });
  const { result } = await post(`/auth/login_flow/${flow.flow_id}`, { client_id: client, username, password });
  return (await post('/auth/token', { grant_type: 'authorization_code', code: result, client_id: client }, true)).access_token;
}

export const data = (page) => ws(page, { type: 'weekly_planner/get' });

export async function program(page, name) {
  const found = (await data(page)).programs.find((p) => p.name === name);
  if (!found) throw new Error(`demo program not found: ${name}`);
  return found;
}

export const save = async (page, value) => (await ws(page, { type: 'weekly_planner/program/save', program: value })).program;

// Show one card configuration on the single-view demo dashboard.
export async function card(page, config, ms = 5000) {
  await go(page, '/profile', 500);
  await ws(page, { type: 'lovelace/config/save', url_path: DASHBOARD, config: { views: [{ title: 'Maison', path: 'v',
    type: 'sections', max_columns: 1, sections: [{ type: 'grid', cards: [{ type: 'custom:weekly-planner-card', ...config }] }] }] } });
  await go(page, `/${DASHBOARD}/v`, ms);
}

export async function openSchedules(page, name) {
  await card(page, { program: (await program(page, name)).id });
  await page.getByRole('button', { name: /Modifier les horaires/ }).first().click();
  await wait(2500);
}

export async function openSheet(page, name) {
  await go(page, '/weekly-planner', 5000);
  await page.getByText(name, { exact: true }).first().click();
  await wait(2500);
}

export const scrollTo = async (locator, block = 'start') => {
  await locator.evaluate((e, b) => e.scrollIntoView({ block: b }), block);
  await wait(800);
};

// Change a demo program for one shot, then put it back.
export async function withProgram(page, name, change, run) {
  const original = await program(page, name);
  const changed = structuredClone(original);
  change(changed);
  await save(page, changed);
  try {
    await run(changed);
  } finally {
    const current = await program(page, name);
    await save(page, { ...original, revision: current.revision });
  }
}

export async function withNewProgram(page, value, run) {
  const made = await save(page, value);
  try {
    await run(made);
  } finally {
    await ws(page, { type: 'weekly_planner/program/delete', program_id: made.id });
  }
}

export const slot = (id, start, end, label) =>
  ({ id, start: start.sun ? start : { time: start }, end: end ? { time: end } : null, label, conditions: [] });
export const week = (prefix, slots) =>
  Array.from({ length: 7 }, (_, day) => slots.map((s) => ({ ...s, id: prefix + day + s.id })));
