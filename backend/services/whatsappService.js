'use strict';

// Compatibility facade for the legacy single-account API routes.
// All WhatsApp transport work is delegated to the Baileys multi-account service.
const multiAccountService = require('./multiAccountService');
const multiAccountWhatsAppService = require('./multiAccountWhatsAppService');

class WhatsAppService {
  getOwnerNumber() {
    return String(process.env.OWNER_NUMBER || '').replace(/\D/g, '');
  }

  getPhoneNumber() {
    return String(process.env.WHATSAPP_PHONE || process.env.OWNER_NUMBER || '').replace(/\D/g, '');
  }

  normalizeNumber(value) {
    return String(value || '').replace(/\D/g, '');
  }

  get isReady() {
    return multiAccountWhatsAppService.isConnected(this.getPhoneNumber());
  }

  get isConnecting() {
    return multiAccountWhatsAppService.connecting.has(this.getPhoneNumber());
  }

  init() {
    return { success: true, message: 'Baileys WhatsApp service initialized.' };
  }

  async connect() {
    const phone = this.getPhoneNumber();
    if (!phone) {
      throw new Error('OWNER_NUMBER or WHATSAPP_PHONE is required.');
    }
    if (!multiAccountService.getAccount(phone)) {
      throw new Error('This number is not registered in the multi-account dashboard. Register it before connecting.');
    }
    return multiAccountWhatsAppService.startAccount(phone);
  }

  getPairingCode() {
    return multiAccountWhatsAppService.getPairingCode(this.getPhoneNumber());
  }

  getStatus() {
    return multiAccountWhatsAppService.getStatus(this.getPhoneNumber());
  }

  async disconnect() {
    const phone = this.getPhoneNumber();
    if (!phone) return { success: true, message: 'No configured WhatsApp account.' };
    return multiAccountWhatsAppService.disconnectAccount(phone);
  }
}

module.exports = new WhatsAppService();
