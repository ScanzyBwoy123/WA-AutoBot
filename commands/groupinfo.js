'use strict';

const groupManagementService = require('../backend/services/groupManagementService');

module.exports = {
  name: 'groupinfo',
  description: 'Show WhatsApp group information and membership counts',
  async execute(context) {
    try {
      return await groupManagementService.groupInfo(context);
    } catch (error) {
      return `❌ Group info failed: ${error?.message || 'Unknown error'}`;
    }
  }
};
