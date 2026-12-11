import { sourceAlias } from '../shared/paths.mjs';
import { build } from 'vite';
import preact from '@preact/preset-vite';
import { chromium, devices, webkit } from 'playwright';
import { readFile, mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';

const output = await build({
  configFile: false,
  resolve: { alias: sourceAlias },
  plugins: [preact()],
  logLevel: 'error',
  build: {
    write: false,
    lib: { entry: 'scripts/mobile-probe.tsx', formats: ['iife'], name: 'MobileProbe' },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
const bundle = (Array.isArray(output) ? output[0] : output).output.find(
  item => item.type === 'chunk'
).code;
const styles = (
  await Promise.all(
    [
      'ui/Dropdown.css',
      'styles.css',
      'yummy.css',
      'mobile.css',
      'gallery.css',
      'media-center.css',
      'desktop.css',
      'interaction.css',
      'touch.css',
      'components/CardContextMenu.css',
    ].map(file => readFile(new URL(`../src/${file}`, import.meta.url), 'utf8'))
  )
).join('\n');
const anime = {
  anime_id: 10531,
  anime_url: 'mobile-long-title',
  title: 'Реинкарнация безработного: История о приключениях в другом мире 3',
  year: 2026,
  rating: { average: 9.2 },
  type: { name: 'ТВ-сериал', shortname: 'ТВ' },
  episodes: { aired: 24, count: 24 },
  genres: [{ id: 14, title: 'Детектив', alias: 'detektiv' }],
  description: 'Проверяем длинное описание на небольшом экране.',
  comments_count: 12345,
};

const poster = id =>
  Object.fromEntries(
    ['medium', 'big', 'huge'].map(size => [
      size,
      `https://static.yani.tv/posters/${id}/${size}.svg`,
    ])
  );

anime.poster = poster(anime.anime_id);
anime.random_screenshots = [
  {
    episode: '1',
    sizes: {
      small: 'https://static.yani.tv/frame-1-small.png',
      full: 'https://static.yani.tv/frame-1-full.png',
    },
  },
];
anime.viewing_order = [
  { anime_id: 10530, title: 'Первый сезон', year: 2021 },
  { anime_id: 10531, title: anime.title, year: 2026 },
  { anime_id: 10532, title: 'Следующая история с очень длинным названием', year: 2027 },
];

const list = Array.from({ length: 12 }, (_, index) => ({
  ...anime,
  anime_id: 10531 + index,
  poster: poster(10531 + index),
  title: index ? `Длинное название аниме для мобильного экрана ${index}` : anime.title,
}));

async function dragTouch(client, x, y, dx, dy) {
  const dispatch = (type, touchPoints) =>
    client.send('Input.dispatchTouchEvent', { type, touchPoints });
  const point = step => [{ x: x + dx * step, y: y + dy * step }];
  await dispatch('touchStart', point(0));
  for (let step = 1; step <= 8; step++) {
    await dispatch('touchMove', point(step / 8));
  }
  await dispatch('touchEnd', []);
}

function settleScroll(locator) {
  return locator.evaluate(
    element =>
      new Promise(resolve => {
        let x = element.scrollLeft;
        let y = element.scrollTop;
        let moved = performance.now();
        const check = now => {
          if (element.scrollLeft !== x || element.scrollTop !== y) {
            x = element.scrollLeft;
            y = element.scrollTop;
            moved = now;
          }
          if (now - moved >= 120) resolve();
          else requestAnimationFrame(check);
        };
        requestAnimationFrame(check);
      })
  );
}

await mkdir('test-results/mobile', { recursive: true });
for (const engine of [chromium, webkit]) {
  if (process.env.MOBILE_BROWSER && process.env.MOBILE_BROWSER !== engine.name()) continue;

  const browser = await engine.launch(
    engine === chromium && !process.env.CI ? { channel: 'chrome' } : {}
  );

  try {
    for (const viewport of [
      { width: 320, height: 568 },
      { width: 390, height: 844 },
      { width: 430, height: 932 },
      { width: 844, height: 390 },
      { width: 1280, height: 820 },
    ]) {
      if (process.env.MOBILE_WIDTH && Number(process.env.MOBILE_WIDTH) !== viewport.width) continue;

      const phone = viewport.width <= 1000;
      const platform = engine === chromium ? 'android' : 'ios';
      const context = await browser.newContext({
        // A fixed screen from the WebKit device preset survives a viewport rotation.
        userAgent: phone
          ? devices[platform === 'android' ? 'Pixel 7' : 'iPhone 13'].userAgent
          : undefined,
        viewport,
        isMobile: phone,
        hasTouch: phone,
        deviceScaleFactor: 1,
        reducedMotion: 'reduce',
      });
      const page = await context.newPage(),
        errors = [],
        paginationOffsets = [],
        paginationPending = new Map(),
        imageRequests = [];
      let releaseScreenshot;
      const screenshotGate = new Promise(resolve => {
        releaseScreenshot = resolve;
      });

      page.setDefaultTimeout(10000);
      // This fixture has no service worker server; exercise the UI without an
      // artificial registration-error toast obscuring the screenshot.
      await page.addInitScript(() => {
        delete Object.getPrototypeOf(navigator).serviceWorker;
      });
      page.on('pageerror', error => errors.push(error.message));
      if (process.env.MOBILE_DEBUG) {
        page.on('console', message => console.log('Browser:', message.text()));
        page.on('requestfailed', request =>
          console.log('Failed request:', request.url(), request.failure())
        );
        await page.addInitScript(() =>
          document.addEventListener(
            'error',
            event => {
              if (event.target instanceof HTMLImageElement)
                console.log(
                  'Image error:',
                  event.target.src,
                  event.target.currentSrc,
                  event.target.loading
                );
            },
            true
          )
        );
      }
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());

        if (url.protocol === 'blob:') return route.continue();
        if (url.hostname === 'api.yani.tv') {
          if (
            [390, 1280].includes(viewport.width) &&
            url.pathname === '/anime' &&
            url.searchParams.get('limit') === '24'
          ) {
            const offset = Number(url.searchParams.get('offset') || 0);

            paginationOffsets.push(offset);
            if (offset > 0) await new Promise(resolve => paginationPending.set(offset, resolve));

            return route.fulfill({
              json: {
                response:
                  offset >= 120
                    ? []
                    : Array.from({ length: 24 }, (_, index) => ({
                        ...anime,
                        anime_id: 20000 + offset + index,
                        poster: poster(20000 + offset + index),
                        title: `Каталог ${offset + index}`,
                      })),
              },
            });
          }

          const response =
            url.pathname === '/anime/genres'
              ? { genres: [{ value: 14, href: 'detektiv', title: 'Детектив' }] }
              : /\/anime\/\d+$/.test(url.pathname)
                ? anime
                : /\/anime\/\d+\//.test(url.pathname)
                  ? []
                  : list;

          return route.fulfill({ json: { response } });
        }
        if (url.hostname === 'static.yani.tv') {
          imageRequests.push(url.pathname);
          if (viewport.width === 390 && url.pathname === '/frame-1-full.png') await screenshotGate;

          return route.fulfill({
            contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="#3a5062"/><path d="M0 180 100 40 200 180 270 80 320 180" fill="#82978a"/></svg>',
          });
        }
        if (url.hostname !== 'mobile.test') return route.abort();

        const name = url.pathname.slice(1);

        if (name.endsWith('.woff2'))
          return route.fulfill({
            body: await readFile(new URL(`../public/${name}`, import.meta.url)),
            contentType: 'font/woff2',
          });
        if (name === 'icons/icon.svg')
          return route.fulfill({
            body: await readFile(new URL('../public/icons/icon.svg', import.meta.url)),
            contentType: 'image/svg+xml',
          });

        return route.fulfill({
          contentType: 'text/html',
          body: `<!doctype html><html lang="ru"${phone ? ` data-mobile="${platform}"` : ''}><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body><div id="app"></div></body></html>`,
        });
      });
      try {
        await page.goto('https://mobile.test/#/');
        await page.evaluate(
          entries =>
            localStorage.setItem(
              'yumiwatch:library:v1',
              JSON.stringify({
                favorites: [],
                history: entries.map((anime, index) => ({
                  anime,
                  episode: '1',
                  videoId: 1000 + index,
                  group: '',
                  position: 123,
                  duration: 1400,
                  updatedAt: Date.now() - index,
                  preview: 'https://static.yani.tv/mobile-preview.svg',
                })),
              })
            ),
          list.slice(0, 3)
        );
        await page.addStyleTag({ content: styles });
        await page.addScriptTag({ content: bundle });
        await page.getByRole('heading', { name: 'Каталог', exact: true }).waitFor();
        const feature = page.getByRole('region', { name: 'Выбранное аниме' });
        await feature.waitFor();
        if (viewport.width <= 760) {
          const card = await feature.boundingBox();
          const poster = await feature.locator('.gallery-feature-poster').boundingBox();
          const actions = await feature.locator('.gallery-feature-actions > *').all();
          assert.equal(actions.length, 3);
          const boxes = await Promise.all(actions.map(action => action.boundingBox()));
          for (const box of boxes) {
            assert.ok(
              box &&
                box.width >= 44 &&
                box.height >= 44 &&
                box.x >= card.x &&
                box.x + box.width <= card.x + card.width &&
                box.y >= poster.y + poster.height &&
                Math.abs(box.y - boxes[0].y) < 1,
              'Random anime actions must fit in one row beneath the poster'
            );
          }
        }

        const checkGeometry = async label => {
          const geometry = await page.evaluate(() => {
            const main = document.querySelector('.media-scroll');

            return {
              window: innerWidth,
              document: document.documentElement.scrollWidth,
              main: main?.clientWidth,
              scroll: main?.scrollWidth,
            };
          });

          assert.ok(
            geometry.document <= geometry.window + 1,
            `${label}: document overflows ${JSON.stringify(geometry)}`
          );
          assert.ok(
            !geometry.main || geometry.scroll <= geometry.main + 1,
            `${label}: content overflows ${JSON.stringify(geometry)}`
          );
        };

        const checkPagination = async () => {
          await page.waitForFunction(
            () =>
              document.querySelector('[data-total-items]')?.getAttribute('data-total-items') ===
              '24'
          );
          await page.locator('[data-total-items] .poster-artwork.is-loaded').first().waitFor();

          const requested = new Set(
            imageRequests.filter(path => /^\/posters\/200\d\d\//.test(path))
          );

          assert.ok(
            requested.size > 0 && requested.size < 24,
            `Offscreen posters were eagerly downloaded: ${requested.size}/24`
          );
          assert.ok(
            !imageRequests.some(path => path.endsWith('/huge.svg')),
            'Unused full-size posters are downloaded'
          );
          console.log(
            `${engine.name()} ${viewport.width}: visible catalog requested ${requested.size}/24 posters, no huge images`
          );

          const main = page.locator('.media-scroll');
          const initialRequest = paginationOffsets.lastIndexOf(0);
          assert.notEqual(initialRequest, -1, 'Catalog did not request its first page');

          for (const count of [48, 72, 96]) {
            await main.evaluate(element => {
              element.scrollTop = element.scrollHeight;
            });
            await page.locator('.catalog-loading-page').waitFor();
            // The user can reach the bottom of the temporary skeletons too.
            if (count !== 48)
              await main.evaluate(element => {
                element.scrollTop = element.scrollHeight;
              });

            const before = await main.evaluate(element => element.scrollTop);
            const offset = count - 24;

            assert.ok(paginationPending.has(offset), 'Expected next page request');
            paginationPending.get(offset)();
            paginationPending.delete(offset);
            await page.waitForFunction(
              count =>
                document.querySelector('[data-total-items]')?.getAttribute('data-total-items') ===
                String(count),
              count
            );
            await page.waitForTimeout(150);

            const after = await main.evaluate(element => ({
              top: element.scrollTop,
              remaining: element.scrollHeight - element.clientHeight - element.scrollTop,
            }));

            assert.ok(
              Math.abs(after.top - before) < 2,
              `Appending cards moves the viewport: ${before} -> ${after.top}`
            );
            assert.ok(
              after.remaining > 600,
              `Appending cards leaves scrolling pinned to the end: ${JSON.stringify(after)}`
            );
            assert.deepEqual(
              paginationOffsets.slice(initialRequest),
              Array.from({ length: count / 24 }, (_, index) => index * 24),
              'Page append triggers another request without scrolling'
            );
          }
        };

        await checkGeometry('home');

        const resume = page.getByRole('region', { name: 'Продолжить просмотр' });

        await resume.waitFor();

        const resumeGeometry = await resume.locator('.gallery-continue').evaluateAll(cards =>
          cards.map(card => ({
            card: card.getBoundingClientRect().width,
            image: card.querySelector('.continue-image').getBoundingClientRect().width,
            title: card.querySelector('h3').getBoundingClientRect().width,
          }))
        );

        for (const item of resumeGeometry) {
          assert.ok(Math.abs(item.card - item.image) < 1, 'Resume preview does not fill its card');
          assert.ok(item.title <= item.card + 1, 'Resume title overflows card');
        }
        await resume.scrollIntoViewIfNeeded();
        await resume.screenshot({
          path: `test-results/mobile/${engine.name()}-${viewport.width}-continue.png`,
        });
        await page.locator('.media-scroll').evaluate(element => {
          element.scrollTop = 0;
        });
        await page.screenshot({
          path: `test-results/mobile/${engine.name()}-${viewport.width}-home.png`,
        });
        if (phone) {
          const navigation = page.getByRole('navigation', { name: 'Основные разделы' });
          const touch = engine === chromium ? await context.newCDPSession(page) : undefined;
          const activeTab = name =>
            navigation
              .getByRole('link', { name, exact: true })
              .and(navigation.locator('[aria-current=page]'));
          const sendTouch = (target, type, x = 0, y = 0) =>
            target.evaluate(
              (element, { type, x, y }) => {
                const touch = {
                  target: element,
                  identifier: 1,
                  clientX: innerWidth / 2 + x,
                  clientY: innerHeight / 2 + y,
                };
                const touchEvent = new Event(type, { bubbles: true, cancelable: true });
                Object.defineProperties(touchEvent, {
                  touches: { value: type === 'touchend' ? [] : [touch] },
                  changedTouches: { value: [touch] },
                });
                return !element.dispatchEvent(touchEvent);
              },
              { type, x, y }
            );
          const swipe = async (target, x, y) => {
            await sendTouch(target, 'touchstart');
            await sendTouch(target, 'touchmove', x, y);
            return sendTouch(target, 'touchend', x, y);
          };

          await navigation.waitFor();
          assert.deepEqual(await navigation.getByRole('link').allTextContents(), [
            'Каталог',
            'Все аниме',
            'Поиск',
            'Расписание',
            'Настройки',
          ]);
          assert.equal(await navigation.getByRole('button').count(), 0);
          assert.equal(await page.locator('.navigation-sidebar, .media-nav').count(), 0);
          for (const control of await navigation.locator('a,button').all()) {
            const box = await control.boundingBox();
            const label = await control.locator('span').boundingBox();

            assert.ok(
              box && box.width >= 44 && box.height >= 44,
              'Navigation touch target below 44px'
            );
            assert.ok(
              label && label.x >= box.x - 1 && label.x + label.width <= box.x + box.width + 1,
              'Navigation label overflows its tab'
            );
          }
          const main = page.locator('.media-scroll');
          const card = resume.locator('[data-card-context-source]').first();
          await navigation.getByRole('link', { name: 'Все аниме', exact: true }).tap();
          await activeTab('Все аниме').waitFor();
          await navigation.getByRole('link', { name: 'Каталог', exact: true }).tap();
          await activeTab('Каталог').waitFor();
          if (touch) {
            const nav = await navigation.boundingBox();
            const x = nav.x + nav.width / 2;
            const y = nav.y + nav.height / 2;
            await dragTouch(touch, x, y, -100, 0);
            await activeTab('Все аниме').waitFor();
            await dragTouch(touch, x, y, 100, 0);
            await activeTab('Каталог').waitFor();

            const box = await main.boundingBox();
            await main.evaluate(element => {
              element.scrollTop = 0;
            });
            await dragTouch(touch, box.x + box.width / 2, box.y + box.height * 0.65, 0, -100);
            await page.waitForFunction(
              () => document.querySelector('.media-scroll').scrollTop > 20
            );
            assert.equal(await activeTab('Каталог').count(), 1, 'Touch scrolling switched tabs');
            await settleScroll(main);
            await main.evaluate(element => {
              element.scrollTop = 0;
            });

            if (viewport.width === 390) {
              const rail = resume.locator('.gallery-rail');
              await rail.scrollIntoViewIfNeeded();
              const railBox = await rail.boundingBox();
              await dragTouch(
                touch,
                railBox.x + railBox.width * 0.65,
                railBox.y + railBox.height / 2,
                -100,
                0
              );
              await page.waitForFunction(
                () => document.querySelector('.continue-watching .gallery-rail').scrollLeft > 20
              );
              assert.equal(await activeTab('Каталог').count(), 1, 'Rail swipe switched tabs');
              await settleScroll(rail);
              await rail.evaluate(element => {
                element.scrollLeft = 0;
              });
            }
          }
          assert.equal(await swipe(main, 5, -96), false, 'Vertical scrolling claimed as a swipe');
          if (viewport.width === 390)
            assert.equal(await swipe(card, -90, 0), false, 'Horizontal shelf lost its own gesture');
          const menu = page.getByRole('menu', { name: /^Действия с/ });
          if (touch) {
            await card.scrollIntoViewIfNeeded();
            await settleScroll(main);
            const box = await card.boundingBox();
            await touch.send('Input.dispatchTouchEvent', {
              type: 'touchStart',
              touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 3 }],
            });
            await menu.waitFor();
            await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            assert.equal(await activeTab('Каталог').count(), 1, 'Long press also opened the title');
          } else {
            await sendTouch(card, 'touchstart');
            await menu.waitFor();
            assert.equal(
              await sendTouch(card, 'touchend'),
              true,
              'Long press also opened the title'
            );
          }
          const menuBox = await menu.boundingBox();
          const menuInsets = await menu.evaluate(element => {
            const { top, right, bottom, left, maxHeight } = getComputedStyle(element);
            return { top, right, bottom, left, maxHeight };
          });
          assert.ok(
            menuBox && menuBox.y >= 0 && menuBox.y + menuBox.height <= viewport.height + 1,
            `Context menu is clipped: ${JSON.stringify({ menuBox, menuInsets })}`
          );
          await page.keyboard.press('Escape');
          await menu.waitFor({ state: 'hidden' });

          assert.equal(await swipe(main, -90, 2), true);
          await activeTab('Все аниме').waitFor();
          if (viewport.width === 390) await page.locator('[data-total-items="24"]').waitFor();
          assert.equal(await swipe(navigation, -90, 2), true);
          await activeTab('Поиск').waitFor();
          assert.equal(await page.locator('html').getAttribute('data-page-direction'), 'forward');
          assert.equal(await swipe(navigation, -90, 2), true);
          await activeTab('Расписание').waitFor();
          assert.equal(await swipe(navigation, -90, 2), true);
          await activeTab('Настройки').waitFor();
          assert.equal(await swipe(navigation, 90, 2), true);
          await activeTab('Расписание').waitFor();
          assert.equal(await swipe(navigation, 90, 2), true);
          await activeTab('Поиск').waitFor();
          assert.equal(await page.locator('html').getAttribute('data-page-direction'), 'back');
          await page.locator('#anime-search').fill('Маомао');
          await checkGeometry('search');
          await page.locator('.phone-header').getByRole('link', { name: 'Твой профиль' }).tap();
          await page.getByRole('link', { name: 'Настройки приложения', exact: true }).tap();
          await page.getByRole('heading', { name: 'Настройки', exact: true }).waitFor();
          await checkGeometry('settings');
          await navigation.getByRole('link', { name: 'Все аниме', exact: true }).tap();
          await activeTab('Все аниме').waitFor();
          await page.getByRole('button', { name: 'Фильтры', exact: true }).tap();

          const filters = page.getByRole('dialog');

          await filters.waitFor();

          const filterBox = await filters.boundingBox();

          assert.ok(
            filterBox &&
              filterBox.x >= 0 &&
              filterBox.y >= 0 &&
              filterBox.x + filterBox.width <= viewport.width + 1 &&
              filterBox.y + filterBox.height <= viewport.height + 1,
            'Filter sheet is clipped'
          );
          await page.screenshot({
            path: `test-results/mobile/${engine.name()}-${viewport.width}-filters.png`,
          });
          await filters.getByRole('button', { name: 'Рейтинг', exact: true }).click();
          const sort = filters.getByRole('combobox', { name: 'Порядок', exact: true });
          await sort.click();
          await filters.getByRole('option', { name: 'По году выхода', exact: true }).click();
          assert.equal(await sort.getAttribute('value'), 'year');
          await filters.getByRole('button', { name: 'Закрыть', exact: true }).click();
          if (viewport.width === 390) await checkPagination();
          await page.evaluate(() => {
            location.hash = '/anime/10531';
          });
          await page.getByRole('heading', { name: anime.title, exact: true }).waitFor();
          await checkGeometry('detail');

          const detail = page.locator('.overview-heading');
          const headingBox = await detail.locator('h1').boundingBox(),
            actionsBox = await detail.locator('.watch-title-actions').boundingBox();

          assert.ok(
            headingBox && actionsBox && actionsBox.y >= headingBox.y + headingBox.height,
            'Detail actions overlap title'
          );

          const actionBoxes = await detail
            .locator('.watch-title-actions .button:visible')
            .evaluateAll(buttons =>
              buttons.map(button => {
                const r = button.getBoundingClientRect();

                return { x: r.x, y: r.y, right: r.right, bottom: r.bottom };
              })
            );

          for (let i = 0; i < actionBoxes.length; i++)
            for (let j = i + 1; j < actionBoxes.length; j++) {
              const a = actionBoxes[i],
                b = actionBoxes[j];

              assert.ok(
                a.right <= b.x + 1 ||
                  b.right <= a.x + 1 ||
                  a.bottom <= b.y + 1 ||
                  b.bottom <= a.y + 1,
                'Detail action buttons overlap'
              );
            }

          const currentTitle = page.locator('.viewing-order [aria-current="page"]');

          assert.equal(
            await currentTitle.count(),
            1,
            'Current title is not marked in viewing order'
          );
          assert.equal(await currentTitle.getAttribute('data-app-href'), '#/anime/10531');
          assert.ok(
            await currentTitle.locator('.viewing-order-current').isVisible(),
            'Current title has no visible label'
          );
          await page.screenshot({
            path: `test-results/mobile/${engine.name()}-${viewport.width}-detail.png`,
          });
          await page.locator('.viewing-order').screenshot({
            path: `test-results/mobile/${engine.name()}-${viewport.width}-order.png`,
          });
          if (viewport.width === 390) {
            const thumbnail = page.getByRole('button', { name: 'Открыть скриншот 1', exact: true });

            await thumbnail.scrollIntoViewIfNeeded();
            await thumbnail.locator('.poster-artwork.is-loaded').waitFor();
            await thumbnail.click();

            const viewer = page.getByRole('dialog', { name: 'Скриншот 1 из 1' });

            await viewer.locator('.poster-placeholder.skeleton').waitFor();

            const box = await viewer.locator('.poster-placeholder').boundingBox();

            assert.ok(
              box && box.width > 100 && box.height > 100,
              'Screenshot skeleton has no visible area'
            );
            await viewer.screenshot({
              path: `test-results/mobile/${engine.name()}-${viewport.width}-screenshot-loading.png`,
            });
            releaseScreenshot();
            await viewer.locator('.poster-artwork.is-loaded').waitFor();
            await viewer.getByRole('button', { name: 'Закрыть', exact: true }).click();
          }
          await page.evaluate(() => {
            location.hash = '/probe-player';
          });
          await page.getByRole('button', { name: 'Настройки плеера' }).waitFor();
          assert.equal(await navigation.isVisible(), false, 'Navigation overlaps video');

          const toolbar = await page.locator('.video-toolbar').boundingBox();

          assert.ok(
            toolbar && toolbar.x >= 0 && toolbar.x + toolbar.width <= viewport.width + 1,
            'Player toolbar clipped'
          );
          for (const control of await page.locator('.video-toolbar button:visible').all()) {
            const box = await control.boundingBox();

            assert.ok(box && box.width >= 44 && box.height >= 44, 'Player touch target below 44px');
          }
          const skip = page.getByRole('button', { name: 'Пропустить опенинг' });
          const skipBox = await skip.boundingBox();
          assert.ok(skipBox && skipBox.height >= 44 && skipBox.y + skipBox.height < toolbar.y);
          await skip.tap();
          const countdown = page.getByRole('group', { name: 'Пропуск титров' });
          await countdown.waitFor();
          const countdownBox = await countdown.boundingBox();
          assert.ok(
            countdownBox &&
              countdownBox.x >= 0 &&
              countdownBox.y >= 0 &&
              countdownBox.x + countdownBox.width <= viewport.width + 1 &&
              countdownBox.y + countdownBox.height < toolbar.y
          );
          await countdown.getByRole('button', { name: 'Пропустить', exact: true }).tap();
          await page.getByRole('button', { name: 'Настройки плеера' }).tap();

          const settings = page.getByRole('dialog', { name: 'Настройки плеера' });

          await settings.waitFor();

          const settingsBox = await settings.boundingBox();

          assert.ok(
            settingsBox && settingsBox.y >= 0 && settingsBox.height >= 60,
            'Player settings inaccessible'
          );
          await page.screenshot({
            path: `test-results/mobile/${engine.name()}-${viewport.width}-player.png`,
          });
          await page.getByRole('button', { name: 'Закрыть настройки', exact: true }).tap();
          await page.getByRole('button', { name: 'Серии', exact: true }).tap();

          const sidebar = page.getByRole('dialog', { name: 'Серии' });

          await sidebar.waitFor();
          const episodeList = sidebar.locator('.sidebar-scroll');
          if (touch) {
            const box = await episodeList.boundingBox();
            await dragTouch(touch, box.x + box.width / 2, box.y + box.height * 0.7, 0, -100);
            await page.waitForFunction(
              () => document.querySelector('.sidebar-scroll').scrollTop > 0
            );
          } else {
            await episodeList.evaluate(element => {
              element.scrollTop = 300;
            });
          }
          assert.ok(
            (await sidebar.locator('.sidebar-scroll').evaluate(element => element.scrollTop)) > 0,
            'Episodes cannot scroll'
          );
          await page.getByRole('button', { name: 'Закрыть панель' }).tap();
          await page.setViewportSize({ width: viewport.height, height: viewport.width });

          await page.waitForFunction(
            height =>
              Math.abs(
                document.querySelector('.is-watching').getBoundingClientRect().height - height
              ) < 2,
            viewport.width
          );
        } else {
          assert.equal(
            await page.locator('.media-nav').isVisible(),
            true,
            'Desktop navigation lost'
          );
          assert.equal(await page.locator('.phone-nav').count(), 0, 'Phone navigation on desktop');
          await page.evaluate(() => {
            location.hash = '/catalog';
          });
          await checkPagination();
        }
        assert.deepEqual(errors, [], 'Browser errors');
        console.log(
          `${engine.name()} ${viewport.width}×${viewport.height}: layout, navigation and player OK`
        );
      } catch (error) {
        console.error('Image requests:', imageRequests);
        console.error(
          'Image viewport:',
          await page.evaluate(() => ({
            hash: location.hash,
            screen: document.documentElement.dataset.screen,
            viewport: [innerWidth, innerHeight, visualViewport?.width, visualViewport?.height],
            player: document.querySelector('.is-watching')?.getBoundingClientRect().toJSON(),
            transition: document.documentElement.dataset.pageTransition,
            scroll: document.querySelector('.media-scroll')?.scrollTop,
            loaded: [...document.querySelectorAll('[data-total-items] .is-loaded')].map(el => ({
              src: el.querySelector('img')?.getAttribute('src'),
              box: el.getBoundingClientRect().toJSON(),
            })),
          }))
        );
        console.error(
          'Image state:',
          await page.locator('[data-total-items] img').evaluateAll(images =>
            images.slice(0, 8).map(image => ({
              src: image.getAttribute('src'),
              loaded: image.complete,
              width: image.naturalWidth,
              loading: image.loading,
              box: image.getBoundingClientRect().toJSON(),
            }))
          )
        );
        await page.screenshot({
          path: `test-results/mobile/${engine.name()}-${viewport.width}-failure.png`,
        });
        console.error(
          await page.evaluate(() =>
            [...document.querySelectorAll('.media-scroll-content *')]
              .filter(element => {
                const r = element.getBoundingClientRect();

                return (
                  r.width > 0 &&
                  (r.right > innerWidth + 1 || r.left < -1) &&
                  !element.closest('.gallery-rail,.screenshot-rail')
                );
              })
              .slice(0, 15)
              .map(element => ({
                tag: element.tagName,
                class: element.className,
                width: element.getBoundingClientRect().width,
                right: element.getBoundingClientRect().right,
              }))
          )
        );
        console.error(
          await page.evaluate(() =>
            [
              ...document.querySelectorAll(
                '.overview-heading,.watch-title,.watch-title h1,.watch-title-actions,.detail-list-control,.anime-about-content,.anime-room'
              ),
            ].map(element => {
              const style = getComputedStyle(element),
                r = element.getBoundingClientRect();

              return {
                class: element.className,
                x: r.x,
                y: r.y,
                w: r.width,
                h: r.height,
                display: style.display,
                position: style.position,
                grid: style.gridTemplateColumns,
                scroll: element.scrollWidth,
              };
            })
          )
        );
        throw error;
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}
