'use strict';

const groupWarningService = require('../backend/services/groupWarningService');

module.exports = {
  name: 'resetwarn',
  description: 'Clear a group member warning history',
  async execute(context, args = []) {
    try {
      return await groupWarningService.resetwarn(context, args);
    } catch (error) {
      return `❌ Warning reset failed: ${error?.message || 'Unknown error'}`;
    }
  }
};
