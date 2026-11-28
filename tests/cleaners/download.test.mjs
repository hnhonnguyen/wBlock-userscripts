// MWEB exposes the progressive 360p format only as an encrypted
// signatureCipher. This checks the toolbar falls back to the VR player response
// for a direct URL, names the file safely, and hides the pill when no
// progressive source exists.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webkit, devices } from 'playwright';

const script = readFileSync(new URL('../../packages/tube-cleaner/dist/tube-cleaner.user.js', import.meta.url), 'utf8');
const fixture = readFileSync(new URL('./fixture.html', import.meta.url), 'utf8');
const media = Buffer.from('fake-mp4-bytes');
const directFormat = {
  itag: 18,
  url: 'https://media.example.test/video.mp4',
  mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"',
  qualityLabel: '360p'
};
const browser = await webkit.launch();
try {
  const context = await browser.newContext(devices['iPhone 13']);
  await context.addInitScript(script);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let apiResponse = { videoDetails: { videoId: 'TESTVID1234', title: 'Test / Video: 360' }, streamingData: { formats: [] } };
  let mediaStatus = 200;
  const playerRequests = [];
  await page.route('https://media.example.test/video.mp4', route => route.fulfill({
    status: mediaStatus,
    headers: {
      'access-control-allow-origin': '*',
      'content-length': String(media.length),
      'content-type': 'video/mp4'
    },
    body: media
  }));
  await page.route('https://www.youtube.com/**', route => {
    if (route.request().url().includes('/youtubei/v1/player')) {
      playerRequests.push({
        body: route.request().postDataJSON(),
        headers: route.request().headers()
      });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(apiResponse) });
    }
    return route.fulfill({ status: 200, contentType: 'text/html', body: fixture });
  });

  async function installMock() {
    await page.evaluate(() => {
      const player = document.getElementById('movie_player');
      player.getVideoData = () => ({ video_id: 'TESTVID1234' });
      window.__download = { saved: null };
      window.__downloadResponse = {
        videoDetails: { videoId: 'TESTVID1234', title: 'Test / Video: 360' },
        streamingData: { formats: [] }
      };
      player.getPlayerResponse = () => window.__downloadResponse;
      window.ytcfg = {
        get: key => ({
          INNERTUBE_API_KEY: 'test-key',
          VISITOR_DATA: 'visitor-data'
        })[key]
      };
      const createObjectURL = URL.createObjectURL.bind(URL);
      URL.createObjectURL = blob => {
        if (blob.type === 'video/mp4') {
          window.__download.saved = { size: blob.size, type: blob.type, name: '', href: '' };
        }
        return createObjectURL(blob);
      };
      const anchorClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (!this.download) return anchorClick.call(this);
        if (window.__download.saved) {
          window.__download.saved.name = this.download;
          window.__download.saved.href = this.href;
        }
      };
    });
  }
  async function hidden() {
    return page.evaluate(() => {
      const button = document.querySelector('.wblock-tc-download-button');
      return !button || button.style.display === 'none';
    });
  }

  await page.goto('https://www.youtube.com/watch?v=TESTVID1234', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.wblock-tc-native');
  await installMock();
  await page.waitForTimeout(2400);
  assert.equal(await hidden(), true, 'no progressive source keeps the pill hidden');

  apiResponse = {
    videoDetails: { videoId: 'TESTVID1234', title: 'Test / Video: 360' },
    streamingData: { formats: [directFormat] }
  };
  await page.reload();
  await page.waitForSelector('.wblock-tc-native');
  await installMock();
  await page.waitForSelector('.wblock-tc-download-button', { state: 'visible', timeout: 5000 });
  assert.equal(await page.locator('.wblock-tc-download-button').textContent(), '\u2193360');

  const request = playerRequests[playerRequests.length - 1];
  assert.equal(request.body.context.client.clientName, 'ANDROID_VR');
  assert.equal(request.body.videoId, 'TESTVID1234');
  assert.equal(request.headers['x-youtube-client-name'], '28');
  console.log('PASS: the download pill falls back to a direct VR player response');

  await page.evaluate(() => document.querySelector('.wblock-tc-download-button').click());
  await page.waitForFunction(() => document.querySelector('.wblock-tc-download-button')?.textContent === 'Save', null, { timeout: 5000 });
  assert.equal(await page.evaluate(() => window.__download.saved), null);
  await page.evaluate(() => document.querySelector('.wblock-tc-download-button').click());
  await page.waitForFunction(() => window.__download.saved && window.__download.saved.name, null, { timeout: 5000 });
  const saved = await page.evaluate(() => window.__download.saved);
  assert.equal(saved.name, 'Test Video 360 (360p).mp4');
  assert.equal(saved.size, media.length);
  assert.equal(saved.type, 'video/mp4');
  assert.match(saved.href, /^blob:/);
  assert.equal(await page.locator('.wblock-tc-download-button').textContent(), '\u2713');
  console.log('PASS: the 360p pill saves the progressive MP4 with a safe filename');

  await page.waitForTimeout(3000);
  mediaStatus = 403;
  await page.evaluate(() => document.querySelector('.wblock-tc-download-button').click());
  await page.waitForFunction(() => document.querySelector('.wblock-tc-download-button')?.textContent === '!', null, { timeout: 5000 });
  const notice = await page.locator('.wblock-tc-download-notice').textContent();
  assert.match(notice, /Download failed: HTTP 403/);
  console.log('PASS: a failed fetch shows the error and keeps the toolbar visible');

  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
