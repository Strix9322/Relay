// Settings → Providers: a variable for an agent (only its name comes back), an extra model ID, and a model hidden from the picker.
module.exports = async ({ js, until, assert, shot }) => {
  const detail = `document.getElementById('provider-detail')`;
  await js(`openSettings('providers')`);
  await until(`${detail}.querySelector('.provider-models')`, 'the models of the first provider', 30000);
  const id = await js(`providerSelection`);
  const fill = (label, value) => js(`${detail}.querySelector('[aria-label="${label}"]').value = '${value}'`);
  const submit = (label) => js(`${detail}.querySelector('[aria-label="${label}"]').closest('form').requestSubmit()`);

  await fill('Variable name', 'RELAY_SCENARIO_VALUE');
  await fill('Variable value', 'do-not-show-this');
  await submit('Variable name');
  await until(`${detail}.textContent.includes('RELAY_SCENARIO_VALUE')`, 'the saved variable', 30000);
  assert.equal(await js(`window.relayAgents.statuses().then((list) => JSON.stringify(list).includes('do-not-show-this'))`), false, 'the value stays in the main process');

  if (await js(`Boolean(agentStatuses.find((agent) => agent.id === '${id}')?.available)`)) {
    await fill('Model ID to add', 'relay-scenario-model');
    await submit('Model ID to add');
    await until(`${detail}.querySelector('[aria-label="Remove relay-scenario-model"]')`, 'the added model', 30000);
    await js(`${detail}.querySelector('.provider-model:has([aria-label="Remove relay-scenario-model"]) .switch').click()`);
    assert.equal(await js(`isModelHidden('${id}', 'relay-scenario-model')`), true, 'the switch hides the model');
    await js(`${detail}.querySelector('.provider-models').scrollIntoView()`);
  }
  await shot('providers-detail');
};
