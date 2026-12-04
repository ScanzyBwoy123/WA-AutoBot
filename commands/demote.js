'use strict';

const groupManagementService = require('../backend/services/groupManagementService');

module.exports = {
  name: 'demote',
  description: 'Remove administrator privileges from a group member',
  async execute(context, args = []) {
    try {
      return await groupManagementService.demote(context, args);
    } catch (error) {
      return `❌ Demote failed: ${error?.message || 'Unknown error'}`;
    }
  }
};
