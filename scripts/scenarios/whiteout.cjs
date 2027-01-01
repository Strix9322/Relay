// A stationary tab must pick up the new theme without a click or resize.
module.exports = async ({ js, until, shot, assert }) => {
  const marker = ".glide-mark[data-kind='tab']";
  await until(`document.querySelector("${marker}")?.offsetWidth`, 'active tab');
  const switchTo = theme => js(`applyTheme('${theme}')`);
  const paint = () => js(`document.querySelector("${marker}").style.getPropertyValue('--glide-color')`);
  await switchTo('relay');
  const dark = await paint();
  await switchTo('whiteout');
  assert.notEqual(await paint(), dark);
  await shot('whiteout');
  const failures = await js(`(() => {
    const ctx = document.createElement('canvas').getContext('2d');
    const luminance = (selector, property, pseudo) => {
      const node = document.querySelector(selector);
      const paint = color => {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
      };
      ctx.clearRect(0, 0, 1, 1);
      const layers = [];
      for (let parent = node; parent; parent = parent.parentElement) layers.unshift(getComputedStyle(parent).backgroundColor);
      layers.forEach(paint);
      if (property === 'color') paint(getComputedStyle(node, pseudo).color);
      const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, byte => {
        const c = byte / 255;
        return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
      });
      return .2126 * r + .7152 * g + .0722 * b;
    };
    const failures = [];
    const check = (name, foreground, background, minimum = 4.5) => {
      const ratio = (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05);
      if (ratio < minimum) failures.push(document.documentElement.dataset.theme + ' ' + name + ' ' + ratio.toFixed(2));
    };
    for (const option of document.querySelectorAll('#app-theme option')) {
      applyTheme(option.value);
      const composer = luminance('.composer', 'backgroundColor');
      check('tab', luminance('.tab-cell[data-active] .tab', 'color'), luminance("${marker}", 'backgroundColor'));
      check('prompt', luminance('#prompt', 'color'), composer);
      check('placeholder', luminance('#prompt', 'color', '::placeholder'), composer);
      check('microphone', luminance('#microphone', 'color'), composer, 3);
      check('status', luminance('.turn-stats', 'color'), luminance('.workspace', 'backgroundColor'));
      check('model', luminance('#model-picker', 'color'), composer);
      check('menu', luminance('#app-menu', 'color'), luminance('.titlebar', 'backgroundColor'), 3);
      check('folder', luminance('#workspace-picker', 'color'), luminance('.workspace', 'backgroundColor'));
    }
    return failures;
  })()`);
  assert.equal(failures.length, 0, failures.join(', '));
  await switchTo('relay');
  assert.equal(await paint(), dark);
};
