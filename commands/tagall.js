'use strict';

const groupManagementService = require('../backend/services/groupManagementService');

module.exports = {
  name: 'tagall',
  description: 'Mention all other members of the current group',
  async execute(context, args = []) {
    try {
      return await groupManagementService.tagAll(context, args);
    } catch (error) {
      return `❌ Tag all failed: ${error?.message || 'Unknown error'}`;
    }
  }
};
