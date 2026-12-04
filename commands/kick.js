'use strict';

const groupManagementService = require('../backend/services/groupManagementService');

module.exports = {
  name: 'kick',
  description: 'Remove a non-admin group member after explicit confirmation',
  async execute(context, args = []) {
    try {
      return await groupManagementService.kick(context, args);
    } catch (error) {
      return `❌ Kick failed: ${error?.message || 'Unknown error'}`;
    }
  }
};