'use strict';

module.exports = {
  name: 'antidelete',
  category: 'Automation',
  description: 'Toggle anti-delete message handling',

  async execute(args = [], context = {}) {
    const action = String(args[0] || 'status').toLowerCase();
    const phone = String(context.phone || '').replace(/\D/g, '');
    const accountService = context.multiAccountService || context.accountService;

    if (!phone || !accountService) {
      return '❌ Anti-Delete account service is unavailable.';
    }

    if (action === 'status') {
      const enabled = accountService.getAntiDelete(phone);
      return enabled === null
        ? '❌ WhatsApp account was not found.'
        : `🛡️ *ANTI-DELETE STATUS*\n\nAnti-Delete: ${enabled ? 'ON ✅' : 'OFF 🛑'}`;
    }

    const enabled = ['on', 'enable', 'enabled', 'start'].includes(action)
      ? true
      : ['off', 'disable', 'disabled', 'stop'].includes(action)
        ? false
        : null;

    if (enabled === null) return '⚠️ Usage: .antidelete on|off|status';

    const saved = accountService.setAntiDelete(phone, enabled);
    if (!saved) return '❌ Anti-Delete setting could not be saved.';

    if (!enabled && typeof context.service?.clearAntiDeleteCache === 'function') {
      context.service.clearAntiDeleteCache(phone);
    }

    return enabled
      ? '✅ *Anti-Delete enabled.* Deleted-message recovery is active.'
      : '🛑 *Anti-Delete disabled.* Message caching and deleted-message recovery are stopped.';
  }
};
