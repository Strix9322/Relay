// The app starts with a composer ready to type in, settings that open and providers that can be checked.
module.exports = async ({ js, until, assert, shot }) => {
  assert.equal(await js(`Boolean(document.getElementById('prompt'))`), true);
  await js(`document.getElementById('sidebar-settings').click()`);
  await until(`document.querySelector('dialog[open] .settings-section')`, 'settings');
  await js(`document.querySelector('.settings-nav button[data-section="providers"]').click()`);
  await until(`/Checked /.test(document.querySelector('.settings-section[data-section="providers"]').textContent)`, 'the providers', 20000);
  // A missing import in the main process shows up here as the reason a provider is unavailable.
  assert.doesNotMatch(await js(`document.querySelector('.settings-section[data-section="providers"]').textContent`), /is not defined|is not a function|Cannot read prop/);
  await shot('start-settings');
};
