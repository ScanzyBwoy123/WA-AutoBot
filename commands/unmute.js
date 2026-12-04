'use strict';

const groupManagementService = require('../backend/services/groupManagementService');

module.exports = {
  name: 'unmute',
  description: 'Allow all group members to send messages',
  async execute(context) {
    try {
      return await groupManagementService.unmute(context);
    } catch (error) {
      return `❌ Unmute failed: ${error?.message || 'Unknown error'}`;
    }
  }
};
