'use strict';

const groupManagementService = require('../backend/services/groupManagementService');

module.exports = {
  name: 'hidetag',
  description: 'Notify all other group members without listing mentions',
  async execute(context, args = []) {
    try {
      return await groupManagementService.hideTag(context, args);
    } catch (error) {
      return `❌ Hide tag failed: ${error?.message || 'Unknown error'}`;
    }
  }
};
