// The Jira connection screen: shown on first run, and again from "Jira settings".
import { $ } from './dom.js';
import { put } from './api.js';

// While it is up, a class on the page hides the dashboard, so a refresh cannot draw over it.
function show(settings) {
  document.body.classList.add('setting-up');
  $('setup').hidden = false;
  $('setup-url').value = settings.url;
  $('setup-token').value = '';
  $('setup-cancel').hidden = !settings.configured;
  $('setup-error').textContent = settings.unreadable ? 'The saved token cannot be read on this computer. Enter it again.' : '';
  $('setup-intro').textContent = settings.configured
    ? `Connected as ${settings.user}. Enter the token again to change anything.`
    : 'Enter your Jira details once. The token is stored encrypted on this computer.';
  (settings.url ? $('setup-token') : $('setup-url')).focus();
}

function close() {
  document.body.classList.remove('setting-up');
  $('setup').hidden = true;
}

export function initSetup(settings) {
  $('settings').hidden = !settings.configured;
  $('settings').onclick = () => show(settings);
  $('setup-cancel').onclick = close;
  $('setup').onsubmit = async (event) => {
    event.preventDefault();
    $('setup-error').textContent = '';
    $('setup-connect').disabled = true;
    $('setup-connect').textContent = 'Connecting…';
    try {
      const { user } = await put('/api/settings', { url: $('setup-url').value, token: $('setup-token').value });
      $('setup-token').value = '';
      $('setup-connect').textContent = `Connected as ${user}`;
      setTimeout(() => location.reload(), 1200);
    } catch (e) {
      $('setup-error').textContent = e.message;
      $('setup-connect').disabled = false;
      $('setup-connect').textContent = 'Connect';
    }
  };
  if (!settings.configured) show(settings);
}
