const fs = require('node:fs');
const path = require('node:path');
let project = process.cwd();
while (!fs.existsSync(path.join(project, 'settings.gradle.kts'))) {
  const parent = path.dirname(project);
  if (parent === project) throw new Error('Could not find the TokenFoundry KMP root directory.');
  project = parent;
}
config.hostname = '127.0.0.1';
config.listenAddress = '127.0.0.1';
config.captureTimeout = 30000;
config.port = 9876;
// Use the same pinned Chromium installation as the rendered UI tests.
// This also avoids platform-specific system-Chrome discovery in Karma.
const { chromium } = require(path.join(project, '../node_modules/playwright-core'));
function FoundryChromium(baseLauncherDecorator, captureTimeoutLauncherDecorator) {
  baseLauncherDecorator(this);
  captureTimeoutLauncherDecorator(this);
  this.name = 'FoundryChromium';
  let browser;
  this.on('start', url => {
    chromium.launch().then(async launched => {
      browser = launched;
      const page = await browser.newPage();
      await page.goto(url);
    }).catch(error => this._done(error.message));
  });
  this.on('kill', done => {
    Promise.resolve(browser?.close()).then(() => { this._done(); done(); }, () => { this._done(); done(); });
  });
}
FoundryChromium.$inject = ['baseLauncherDecorator', 'captureTimeoutLauncherDecorator'];
config.plugins.push({ 'launcher:FoundryChromium': ['type', FoundryChromium] });
config.browsers = ['FoundryChromium'];
