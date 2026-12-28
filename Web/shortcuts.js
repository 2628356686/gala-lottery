(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LotteryShortcuts = factory();
})(globalThis, function () {
  'use strict';
  const actions = Object.freeze({
    draw: ['开始 / 停止抽奖', 'Space'],
    fullscreen: ['切换全屏', 'KeyF'],
    fullscreenAlt: ['切换全屏（备用）', 'F11'],
    present: ['切换大屏模式', 'KeyP'],
    sound: ['播放 / 暂停音效', 'KeyM']
  });
  Object.values(actions).forEach(Object.freeze);
  const ids = Object.keys(actions);
  const supported = /^(Shift\+)?(Key[A-Z]|Digit[0-9]|Space|F[2489]|F11)$/;
  const defaults = () => ({ enabled: true, bindings: Object.fromEntries(
    ids.map(id => [id, { enabled: true, key: actions[id][1] }])
  ) });

  function validate(value) {
    if (value === undefined) return defaults();
    if (!value || typeof value.enabled !== 'boolean' || !value.bindings) throw new Error('快捷键设置格式不正确。');
    const bindings = {}, used = new Map();
    for (const id of ids) {
      const item = value.bindings[id];
      if (!item || typeof item.enabled !== 'boolean' || typeof item.key !== 'string' || !supported.test(item.key)) throw new Error('“' + actions[id][0] + '”的快捷键无效。');
      if (item.enabled && used.has(item.key)) throw new Error('“' + actions[id][0] + '”与“' + actions[used.get(item.key)][0] + '”不能使用同一个快捷键。');
      if (item.enabled) used.set(item.key, id);
      bindings[id] = { enabled: item.enabled, key: item.key };
    }
    return { enabled: value.enabled, bindings };
  }

  function fromEvent(event) {
    if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return '';
    const key = (event.shiftKey ? 'Shift+' : '') + event.code;
    return supported.test(key) ? key : '';
  }
  function active(config, id) {
    const item = config.bindings[id];
    return config.enabled && item.enabled ? item.key : '';
  }
  function match(config, event) {
    const key = fromEvent(event);
    return key ? ids.find(id => active(config, id) === key) : undefined;
  }
  function label(key) { return key.replace(/(?:Key|Digit)([A-Z0-9])$/, '$1').replace(/Space$/, '空格'); }
  function ariaLabel(key) { return label(key).replace(/空格$/, 'Space'); }
  return { actions, ids, defaults, validate, fromEvent, active, match, label, ariaLabel };
});
