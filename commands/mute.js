'use strict';

const groupManagementService = require('../backend/services/groupManagementService');

module.exports = {
  name: 'mute',
  description: 'Restrict group messaging to administrators',
  async execute(context) {
    try {
      return await groupManagementService.mute(context);
    } catch (error) {
      return `❌ Mute failed: ${error?.message || 'Unknown error'}`;
    }
  }
};
