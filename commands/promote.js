'use strict';

const groupManagementService = require('../backend/services/groupManagementService');

module.exports = {
  name: 'promote',
  description: 'Promote a group member to administrator',
  async execute(context, args = []) {
    try {
      return await groupManagementService.promote(context, args);
    } catch (error) {
      return `❌ Promote failed: ${error?.message || 'Unknown error'}`;
    }
  }
};
