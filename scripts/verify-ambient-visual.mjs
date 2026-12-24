// Local visual QA using an installed Chrome. No browser packages are required.
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const output = process.argv[2]
  ? path.resolve(process.argv[2])
  : await mkdtemp(path.join(tmpdir(), 'aegis-ambient-qa-'));
const chrome = process.env.CHROME_PATH || path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe');
const profile = await mkdtemp(path.join(tmpdir(), 'aegis-ambient-chrome-'));
await mkdir(output, { recursive: true, mode: 0o700 });
const child = spawn(chrome, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-background-networking', 'about:blank'
], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });

let socket;
try {
  const endpoint = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Chrome DevTools did not start')), 15000);
    child.stderr.on('data', (chunk) => {
      const match = String(chunk).match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) { clearTimeout(timeout); resolve(match[1]); }
    });
    child.once('error', reject);
    child.once('exit', (code) => { if (code) reject(new Error(`Chrome exited ${code}`)); });
  });
  socket = new WebSocket(endpoint);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let id = 0;
  const pending = new Map();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id || !pending.has(message.id)) return;
    const { resolve, reject, timer } = pending.get(message.id);
    clearTimeout(timer);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
  });
  function send(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      const requestId = ++id;
      const timer = setTimeout(() => { pending.delete(requestId); reject(new Error(`Timed out: ${method}`)); }, 20000);
      pending.set(requestId, { resolve, reject, timer });
      socket.send(JSON.stringify({ id: requestId, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const page = (method, params) => send(method, params, sessionId);
  await page('Page.enable');
  await page('Runtime.enable');
  await page('Performance.enable');
  const evaluate = async (expression) => {
    const result = await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function navigate(url) {
    const result = await page('Page.navigate', { url });
    if (result.errorText) throw new Error(result.errorText);
    for (let i = 0; i < 60; i += 1) {
      await sleep(300);
      try {
        if (await evaluate('document.readyState === "complete" && !!document.body && location.href !== "about:blank"')) break;
      } catch { /* Navigation can replace the execution context. */ }
    }
    await sleep(800);
  }
  async function viewport(width, height, mobile = false) {
    await page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  }
  async function screenshot(name) {
    const { data } = await page('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    await writeFile(path.join(output, `${name}.png`), Buffer.from(data, 'base64'), { mode: 0o600 });
  }
  await viewport(1440, 900);
  await navigate('http://127.0.0.1:4173/');
  const landing = await evaluate('({title:document.title, heading:document.querySelector("h1")?.innerText, canvas:!!document.querySelector(".aegis-light-field canvas"), width:document.documentElement.scrollWidth, viewport:innerWidth})');
  await screenshot('desktop-top');
  const before = await send('SystemInfo.getProcessInfo');
  const start = Date.now();
  const frames = await evaluate('new Promise(resolve=>{let n=0,start=performance.now();function tick(t){n++;if(t-start>=3000)resolve({frames:n,seconds:(t-start)/1000});else requestAnimationFrame(tick)}requestAnimationFrame(tick)})');
  const after = await send('SystemInfo.getProcessInfo');
  const duration = (Date.now() - start) / 1000;
  const oldCpu = new Map(before.processInfo.map((p) => [p.id, p.cpuTime]));
  const cpuSeconds = after.processInfo.reduce((sum, p) => sum + Math.max(0, p.cpuTime - (oldCpu.get(p.id) ?? p.cpuTime)), 0);
  const gpu = await send('SystemInfo.getInfo');
  await evaluate('window.scrollTo({top:(document.documentElement.scrollHeight-innerHeight)/2,behavior:"instant"})');
  await sleep(700);
  await screenshot('desktop-middle');
  await evaluate('window.scrollTo({top:document.documentElement.scrollHeight,behavior:"instant"})');
  await sleep(700);
  await screenshot('desktop-bottom');
  await evaluate('document.querySelector(' + JSON.stringify('a[href="/login"]') + ')?.click()');
  await sleep(1000);
  const navigation = await evaluate('({path:location.pathname,heading:document.querySelector("h1")?.innerText,loginField:!!document.querySelector(".aegis-light-field--login")})');
  await screenshot('login-desktop');
  await viewport(390, 844, true);
  await navigate('http://127.0.0.1:4173/');
  const mobile = await evaluate('({width:document.documentElement.scrollWidth,viewport:innerWidth,canvas:!!document.querySelector(".aegis-light-field canvas")})');
  await screenshot('mobile-top');
  await page('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await sleep(700);
  await screenshot('mobile-reduced-motion');
  await page('Emulation.setEmulatedMedia', { features: [] });
  await viewport(1440, 900);
  let reference;
  try {
    await navigate('https://undertone.framer.website/');
    reference = await evaluate('({title:document.title,url:location.href})');
    await screenshot('reference-desktop');
  } catch (error) {
    reference = { unavailable: error.message };
  }
  console.log(JSON.stringify({ landing, navigation, mobile, frames, browserCpuCorePercent: Math.round(cpuSeconds / duration * 100), gpuRenderer: gpu.gpu.devices.map((d) => d.deviceString), reference, output }, null, 2));
  await send('Browser.close').catch(() => {});
} finally {
  socket?.close();
  child.kill();
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
